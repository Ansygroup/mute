//! Swarm Rebuild inside Mute's core (original Rust, std only).
//!
//! Adapted from Muse's own local Swarm Rebuild slice
//! (accel-2026-12-26/15-swarm-evolve): one mother kernel runs many
//! worker teams over work units whose dependencies come from Mute's
//! core graph (architecture/projects/tasks) or from real local files.
//!   * true parallelism: worker threads, dynamic teams (cap 10)
//!     activated by ready-queue width, shared ready queue;
//!   * content-hash cache shared across runs: identical bodies and
//!     warm reruns hit instead of rebuilding;
//!   * immediate cancellation: stop token checked inside the work loop;
//!   * fallen worker: its unit is never completed by it, is requeued
//!     and retried by another worker; dependents unlock only on Done;
//!   * live events (start/done/cache/retry/abort) with team, worker
//!     and node position, so the UI draws real cursors from real work.
//! Before mode is the honest baseline: same units/deps, sequential,
//! no cache. Work itself is a declared deterministic hash burn
//! proportional to body size — it measures the swarm machinery, not
//! semantic rebuilding, and says so in every summary.

use crate::engine::graph::Graph;
use crate::engine::local_free::json_escape;
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

#[derive(Clone, Debug)]
pub struct Unit {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub body: String,
    pub deps: Vec<String>,
    pub x: i64,
    pub y: i64,
}

/// Work units from the core graph: a node depends on the sources of
/// its incoming edges (task after project after state; model after
/// kernel after UI after you). Blocked edges (channels) carry no work.
pub fn units_from_graph(g: &Graph) -> Vec<Unit> {
    let ids: BTreeSet<&str> = g.nodes.iter().map(|n| n.id.as_str()).collect();
    g.nodes
        .iter()
        .map(|n| {
            let deps: Vec<String> = g
                .edges
                .iter()
                .filter(|e| e.to == n.id && e.relation != "blocked" && ids.contains(e.from.as_str()))
                .map(|e| e.from.clone())
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            Unit {
                id: n.id.clone(),
                label: n.label.clone(),
                kind: n.kind.to_string(),
                body: format!("{}|{}|{}", n.label, n.kind, n.sub),
                deps,
                x: n.x,
                y: n.y,
            }
        })
        .collect()
}

#[derive(Clone, Debug)]
pub struct Event {
    pub seq: usize,
    pub kind: &'static str, // start|done|cache|retry|abort
    pub unit: String,
    pub label: String,
    pub team: usize,
    pub worker: usize,
    pub x: i64,
    pub y: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Summary {
    pub mode: String,
    pub units: usize,
    pub done: usize,
    pub blocked: usize,
    pub aborted: usize,
    pub attempts: usize,
    pub cache_hits: usize,
    pub cache_misses: usize,
    pub teams_used: usize,
    pub max_concurrent: usize,
    pub elapsed_ms: f64,
    pub order: Vec<String>,
    pub result_hash: String,
    pub cancelled: bool,
}

impl Summary {
    pub fn to_json(&self) -> String {
        let order = self
            .order
            .iter()
            .map(|o| format!("\"{}\"", json_escape(o)))
            .collect::<Vec<_>>()
            .join(",");
        format!(
            "{{\"mode\":\"{}\",\"units\":{},\"done\":{},\"blocked\":{},\"aborted\":{},\"attempts\":{},\"cache_hits\":{},\"cache_misses\":{},\"teams_used\":{},\"max_concurrent\":{},\"elapsed_ms\":{:.3},\"result_hash\":\"{}\",\"cancelled\":{},\"work\":\"declared deterministic hash burn proportional to body size; measures swarm machinery, not semantic rebuild\",\"order\":[{}]}}",
            self.mode, self.units, self.done, self.blocked, self.aborted, self.attempts,
            self.cache_hits, self.cache_misses, self.teams_used, self.max_concurrent,
            self.elapsed_ms, self.result_hash, self.cancelled, order
        )
    }
}

pub fn event_json(e: &Event) -> String {
    format!(
        "{{\"seq\":{},\"kind\":\"{}\",\"unit\":\"{}\",\"label\":\"{}\",\"team\":{},\"worker\":{},\"x\":{},\"y\":{}}}",
        e.seq, e.kind, json_escape(&e.unit), json_escape(&e.label), e.team, e.worker, e.x, e.y
    )
}

/// FNV-1a 64 content hash (cache key + result fingerprint).
fn content_hash(body: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in body.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Declared work: deterministic mixing proportional to body size,
/// checking the stop token inside the loop (immediate cancellation).
fn work(body: &str, burn: usize, stop: &AtomicBool) -> Option<u64> {
    let mut acc = content_hash(body);
    let iters = body.len().max(8) * burn.max(1);
    for i in 0..iters {
        if i % 64 == 0 && stop.load(Ordering::SeqCst) {
            return None;
        }
        acc ^= acc << 13;
        acc ^= acc >> 7;
        acc ^= acc << 17;
        acc = acc.wrapping_mul(0x9e3779b97f4a7c15);
    }
    Some(acc)
}

fn result_hash(done: &BTreeMap<String, u64>) -> String {
    let mut acc: u64 = 0xcbf29ce484222325;
    for (id, v) in done {
        for b in id.bytes().chain(v.to_le_bytes()) {
            acc ^= b as u64;
            acc = acc.wrapping_mul(0x100000001b3);
        }
    }
    format!("{acc:016x}")
}

pub type Cache = Arc<Mutex<HashMap<u64, u64>>>; // content hash -> result
pub type EventSink = Arc<Mutex<Vec<Event>>>;

fn push_event(sink: &EventSink, kind: &'static str, u: &Unit, team: usize, worker: usize) {
    let mut ev = sink.lock().unwrap();
    let seq = ev.len() + 1;
    ev.push(Event {
        seq,
        kind,
        unit: u.id.clone(),
        label: u.label.clone(),
        team,
        worker,
        x: u.x,
        y: u.y,
    });
}

/// Before baseline: sequential waves, no cache, same units/deps.
pub fn run_before(units: &[Unit], burn: usize, stop: &AtomicBool, sink: &EventSink) -> Summary {
    let started = Instant::now();
    let by_id: BTreeMap<&str, &Unit> = units.iter().map(|u| (u.id.as_str(), u)).collect();
    let mut done: BTreeMap<String, u64> = BTreeMap::new();
    let mut order = Vec::new();
    let mut aborted = 0usize;
    loop {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let ready: Vec<String> = units
            .iter()
            .filter(|u| !done.contains_key(&u.id) && u.deps.iter().all(|d| done.contains_key(d)))
            .map(|u| u.id.clone())
            .collect();
        if ready.is_empty() {
            break;
        }
        for id in ready {
            let u = by_id[id.as_str()];
            push_event(sink, "start", u, 1, 1);
            match work(&u.body, burn, stop) {
                Some(v) => {
                    done.insert(id.clone(), v);
                    order.push(id);
                    push_event(sink, "done", u, 1, 1);
                }
                None => {
                    aborted += 1;
                    push_event(sink, "abort", u, 1, 1);
                }
            }
        }
    }
    Summary {
        mode: "before-sequential".into(),
        units: units.len(),
        done: done.len(),
        blocked: units.len() - done.len() - aborted,
        aborted,
        attempts: done.len() + aborted,
        teams_used: 1,
        max_concurrent: 1,
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
        result_hash: result_hash(&done),
        order,
        cancelled: stop.load(Ordering::SeqCst),
        ..Default::default()
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum St {
    Pending,
    Running,
    Done,
    Aborted,
}

struct Shared {
    units: BTreeMap<String, Unit>,
    dependents: BTreeMap<String, Vec<String>>,
    state: Mutex<State>,
    cond: Condvar,
    cache: Cache,
    sink: EventSink,
    burn: usize,
    fail_first: Option<String>,
    max_teams: usize,
    workers_per_team: usize,
    running_now: AtomicUsize,
    max_concurrent: AtomicUsize,
    teams_used: AtomicUsize,
    next_worker: AtomicUsize,
}

struct State {
    status: BTreeMap<String, St>,
    remaining: BTreeMap<String, usize>,
    ready: VecDeque<String>,
    running: usize,
    finished: bool,
    done: BTreeMap<String, u64>,
    order: Vec<String>,
    attempts: BTreeMap<String, usize>,
    cache_hits: usize,
    cache_misses: usize,
    active_teams: usize,
}

impl Shared {
    fn worker(self: Arc<Self>, wid: usize, team: usize, stop: Arc<AtomicBool>) {
        loop {
            let task = {
                let mut st = self.state.lock().unwrap();
                loop {
                    if stop.load(Ordering::SeqCst) {
                        st.finished = true;
                        self.cond.notify_all();
                        return;
                    }
                    // Mother policy: teams grow with ready width, cap 10.
                    let want = ((st.ready.len() + self.workers_per_team - 1)
                        / self.workers_per_team)
                        .clamp(1, self.max_teams);
                    if want > st.active_teams {
                        st.active_teams = want;
                        self.teams_used.fetch_max(want, Ordering::SeqCst);
                        self.cond.notify_all();
                    }
                    if team < st.active_teams {
                        if let Some(id) = st.ready.pop_front() {
                            st.status.insert(id.clone(), St::Running);
                            st.running += 1;
                            *st.attempts.entry(id.clone()).or_default() += 1;
                            let u = self.units[&id].clone();
                            drop(st);
                            push_event(&self.sink, "start", &u, team + 1, wid);
                            break id;
                        }
                    }
                    if st.finished || (st.ready.is_empty() && st.running == 0) {
                        st.finished = true;
                        self.cond.notify_all();
                        return;
                    }
                    st = self.cond.wait(st).unwrap();
                }
            };
            let now = self.running_now.fetch_add(1, Ordering::SeqCst) + 1;
            self.max_concurrent.fetch_max(now, Ordering::SeqCst);
            let attempt = self.state.lock().unwrap().attempts.get(&task).copied().unwrap_or(1);
            let unit = self.units[&task].clone();
            // Injected fall: worker dies, unit NOT completed, requeued.
            if self.fail_first.as_deref() == Some(task.as_str()) && attempt == 1 {
                self.running_now.fetch_sub(1, Ordering::SeqCst);
                {
                    let mut st = self.state.lock().unwrap();
                    st.running -= 1;
                    st.status.insert(task.clone(), St::Pending);
                    st.ready.push_front(task.clone());
                    self.cond.notify_all();
                }
                push_event(&self.sink, "retry", &unit, team + 1, wid);
                self.spawn_with_stop(team, &stop);
                return;
            }
            let key = content_hash(&unit.body);
            let cached = self.cache.lock().unwrap().get(&key).copied();
            let (result, was_cache) = match cached {
                Some(v) => (Some(v), true),
                None => match work(&unit.body, self.burn, &stop) {
                    Some(v) => {
                        self.cache.lock().unwrap().insert(key, v);
                        (Some(v), false)
                    }
                    None => (None, false),
                },
            };
            self.running_now.fetch_sub(1, Ordering::SeqCst);
            let mut st = self.state.lock().unwrap();
            st.running -= 1;
            match result {
                Some(v) if !stop.load(Ordering::SeqCst) => {
                    if was_cache {
                        st.cache_hits += 1;
                    } else {
                        st.cache_misses += 1;
                    }
                    st.done.insert(task.clone(), v);
                    st.status.insert(task.clone(), St::Done);
                    st.order.push(task.clone());
                    // Unlock dependents under the same lock: releasing
                    // first would let the waiter see ready=0/running=0
                    // mid-handoff and finish early.
                    if let Some(deps) = self.dependents.get(&task).cloned() {
                        for d in deps {
                            if st.status[&d] == St::Pending {
                                let r = st.remaining.get_mut(&d).unwrap();
                                *r = r.saturating_sub(1);
                                if *r == 0 {
                                    st.ready.push_back(d);
                                }
                            }
                        }
                    }
                    self.cond.notify_all();
                    drop(st);
                    push_event(&self.sink, if was_cache { "cache" } else { "done" }, &unit, team + 1, wid);
                }
                _ => {
                    st.status.insert(task.clone(), St::Aborted);
                    drop(st);
                    push_event(&self.sink, "abort", &unit, team + 1, wid);
                    self.cond.notify_all();
                }
            }
        }
    }

    fn spawn_with_stop(self: &Arc<Self>, team: usize, stop: &Arc<AtomicBool>) {
        let wid = self.next_worker.fetch_add(1, Ordering::SeqCst) + 1;
        let s = Arc::clone(self);
        let stop = Arc::clone(stop);
        std::thread::spawn(move || s.worker(wid, team, stop));
    }
}

/// After mode: parallel teams + shared cache + retry + live events.
pub fn run_after(
    units: &[Unit],
    burn: usize,
    fail_first: Option<String>,
    stop: Arc<AtomicBool>,
    cache: Cache,
    sink: EventSink,
) -> Summary {
    let started = Instant::now();
    let mut dependents: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for u in units {
        for d in &u.deps {
            dependents.entry(d.clone()).or_default().push(u.id.clone());
        }
    }
    let mut status = BTreeMap::new();
    let mut remaining = BTreeMap::new();
    let mut ready = VecDeque::new();
    for u in units {
        status.insert(u.id.clone(), St::Pending);
        remaining.insert(u.id.clone(), u.deps.len());
        if u.deps.is_empty() {
            ready.push_back(u.id.clone());
        }
    }
    let shared = Arc::new(Shared {
        units: units.iter().map(|u| (u.id.clone(), u.clone())).collect(),
        dependents,
        state: Mutex::new(State {
            status,
            remaining,
            ready,
            running: 0,
            finished: false,
            done: BTreeMap::new(),
            order: Vec::new(),
            attempts: BTreeMap::new(),
            cache_hits: 0,
            cache_misses: 0,
            active_teams: 1,
        }),
        cond: Condvar::new(),
        cache,
        sink,
        burn,
        fail_first,
        max_teams: 10,
        workers_per_team: 2,
        running_now: AtomicUsize::new(0),
        max_concurrent: AtomicUsize::new(0),
        teams_used: AtomicUsize::new(1),
        next_worker: AtomicUsize::new(0),
    });
    for team in 0..shared.max_teams {
        for _ in 0..shared.workers_per_team {
            shared.spawn_with_stop(team, &stop);
        }
    }
    {
        let mut st = shared.state.lock().unwrap();
        loop {
            let settled = st
                .status
                .values()
                .filter(|v| matches!(v, St::Done | St::Aborted))
                .count();
            if settled == units.len()
                || (st.ready.is_empty() && st.running == 0)
                || (stop.load(Ordering::SeqCst) && st.running == 0)
            {
                break;
            }
            st = shared
                .cond
                .wait_timeout(st, std::time::Duration::from_millis(50))
                .unwrap()
                .0;
        }
        st.finished = true;
        shared.cond.notify_all();
    }
    let st = shared.state.lock().unwrap();
    let count = |want: St| st.status.values().filter(|v| **v == want).count();
    Summary {
        mode: "after-swarm".into(),
        units: units.len(),
        done: count(St::Done),
        blocked: count(St::Pending),
        aborted: count(St::Aborted),
        attempts: st.attempts.values().sum(),
        cache_hits: st.cache_hits,
        cache_misses: st.cache_misses,
        teams_used: shared.teams_used.load(Ordering::SeqCst),
        max_concurrent: shared.max_concurrent.load(Ordering::SeqCst),
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
        result_hash: result_hash(&st.done),
        order: st.order.clone(),
        cancelled: stop.load(Ordering::SeqCst),
    }
}
