//! Swarm Rebuild evolution — original Rust slice, idea only, no third-party code.
//!
//! Before mode mirrors the previous slice's semantics: declared dependencies
//! only, deterministic sequential waves in one process, no cache.
//! After mode is the evolution under one mother kernel:
//!   * dependency understanding: declared + inferred (python import/from,
//!     rust use crate::/mod, js/ts relative import/require);
//!   * true parallelism: worker threads, dynamic teams (<=10) activated by
//!     ready-queue width, one shared ready queue (work stealing);
//!   * content-hash cache: identical bodies rebuild once, warm pass hits;
//!   * immediate cancellation: stop token checked inside the work loop;
//!   * fallen worker: task is never completed by it, requeued, retried by
//!     another worker, dependents unlock only on Done;
//!   * live drawing: start/done events per surface, pure read — drawing on
//!     or off yields the same canonical result hash and done set.
//! Canonical result hash is order-independent (sorted by name), because
//! parallel completion order legitimately varies; topological validity of
//! the actual completion order is checked separately by the verifier.

use mute_swarm::sha256_hex;
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

// ---------------------------------------------------------------- surfaces
#[derive(Clone, Debug)]
struct Surface {
    name: String,
    body: String,
    sha: String,
    declared: Vec<String>,
    inferred: Vec<String>,
}

fn scan_dir(root: &Path, dir: &Path, out: &mut Vec<(String, String)>) {
    let mut entries: Vec<_> = match fs::read_dir(dir) {
        Ok(rd) => rd.filter_map(|e| e.ok()).collect(),
        Err(_) => return,
    };
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let fname = entry.file_name().to_string_lossy().into_owned();
        if fname.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let ft = match entry.file_type() {
            Ok(f) => f,
            Err(_) => continue,
        };
        if ft.is_dir() {
            scan_dir(root, &path, out);
        } else if ft.is_file() {
            if let Ok(raw) = fs::read(&path) {
                let rel = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push((rel, String::from_utf8_lossy(&raw).into_owned()));
            }
        }
    }
}

fn parse_declared(line: &str) -> Option<String> {
    let rest = line.trim_start();
    let rest = ["#", "//", "--"].iter().find_map(|p| rest.strip_prefix(p))?;
    let rest = rest.trim_start().strip_prefix("depends:")?;
    let t = rest.trim();
    if t.is_empty()
        || !t.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-'))
    {
        return None;
    }
    Some(t.to_string())
}

/// Resolve a relative import target against the importing file's directory.
fn resolve_relative(from_name: &str, target: &str, names: &BTreeSet<String>) -> Option<String> {
    let dir: Vec<&str> = from_name.split('/').collect();
    let mut parts: Vec<String> = dir[..dir.len().saturating_sub(1)]
        .iter()
        .map(|s| s.to_string())
        .collect();
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s.to_string()),
        }
    }
    let base = parts.join("/");
    for cand in [
        base.clone(),
        format!("{base}.js"),
        format!("{base}.ts"),
        format!("{base}.py"),
        format!("{base}.rs"),
        format!("{base}.md"),
        format!("{base}/index.js"),
        format!("{base}/index.ts"),
    ] {
        if names.contains(&cand) {
            return Some(cand);
        }
    }
    None
}

fn infer_deps(name: &str, body: &str, names: &BTreeSet<String>, stems: &HashMap<String, Vec<String>>) -> Vec<String> {
    let mut deps = BTreeSet::new();
    let stem_lookup = |stem: &str, deps: &mut BTreeSet<String>| {
        // Ambiguous stems are skipped, never guessed.
        if let Some(v) = stems.get(stem) {
            if v.len() == 1 && v[0] != name {
                deps.insert(v[0].clone());
            }
        }
    };
    for line in body.lines() {
        let t = line.trim();
        // python: import x[.y] / from x import ...
        if let Some(rest) = t.strip_prefix("import ") {
            let m = rest.split_whitespace().next().unwrap_or("");
            let stem = m.rsplit('.').next().unwrap_or(m);
            if !stem.is_empty() {
                stem_lookup(stem, &mut deps);
            }
        } else if let Some(rest) = t.strip_prefix("from ") {
            if let Some((m, _)) = rest.split_once(" import") {
                let m = m.trim();
                if m.starts_with('.') {
                    if let Some(r) = resolve_relative(name, m, names) {
                        if r != name {
                            deps.insert(r);
                        }
                    }
                } else {
                    let stem = m.rsplit('.').next().unwrap_or(m);
                    stem_lookup(stem, &mut deps);
                }
            }
        }
        // rust: use crate::x; / mod x;
        if let Some(rest) = t.strip_prefix("use crate::") {
            let stem = rest.split([':', ';', ' ', '{']).next().unwrap_or("");
            if !stem.is_empty() {
                stem_lookup(stem, &mut deps);
            }
        } else if let Some(rest) = t.strip_prefix("mod ") {
            let stem = rest.trim_end_matches(';').trim();
            if !stem.is_empty() && !stem.contains(' ') {
                stem_lookup(stem, &mut deps);
            }
        }
        // js/ts: from './x' / require('./x') / import './x'
        for marker in ["from '", "from \"", "require('", "require(\"", "import '", "import \""] {
            if let Some(pos) = t.find(marker) {
                let rest = &t[pos + marker.len()..];
                let end = rest.find(['\'', '"']).unwrap_or(rest.len());
                let target = &rest[..end];
                if target.starts_with('.') {
                    if let Some(r) = resolve_relative(name, target, names) {
                        if r != name {
                            deps.insert(r);
                        }
                    }
                }
            }
        }
    }
    deps.into_iter().collect()
}

fn scan(root: &Path) -> Vec<Surface> {
    let mut raw = Vec::new();
    scan_dir(root, root, &mut raw);
    raw.sort_by(|a, b| a.0.cmp(&b.0));
    let names: BTreeSet<String> = raw.iter().map(|(n, _)| n.clone()).collect();
    let mut stems: HashMap<String, Vec<String>> = HashMap::new();
    for (n, _) in &raw {
        let file = n.rsplit('/').next().unwrap_or(n);
        let stem = file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file);
        stems.entry(stem.to_string()).or_default().push(n.clone());
    }
    raw.into_iter()
        .map(|(name, body)| {
            let declared: Vec<String> = body
                .lines()
                .filter_map(parse_declared)
                .filter(|d| names.contains(d) && d != &name)
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            let inferred = infer_deps(&name, &body, &names, &stems);
            Surface {
                sha: sha256_hex(body.as_bytes()),
                name,
                body,
                declared,
                inferred,
            }
        })
        .collect()
}

// ------------------------------------------------------------------- kernel
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Status {
    Pending,
    Running,
    Done,
    Aborted,
    Failed,
    Blocked,
}

#[derive(Clone, Debug, Default)]
struct Opts {
    after: bool,
    draw: bool,
    passes: usize,
    crash_task: Option<String>,
    cancel_after_ms: Option<u64>,
    burn_scale: usize,
    max_teams: usize,
    workers_per_team: usize,
}

#[derive(Debug, Default, Clone)]
struct Summary {
    elapsed_ms: f64,
    done: usize,
    failed: usize,
    aborted: usize,
    blocked: usize,
    pending: usize,
    order: Vec<String>,
    result_sha: String,
    card_bytes: usize,
    body_bytes: usize,
    cache_hits: usize,
    cache_misses: usize,
    teams_used: usize,
    max_concurrent: usize,
    attempts: usize,
    drawing_bytes: usize,
    drawing_events: usize,
    cancel_latency_ms: Option<f64>,
    inferred_edges: usize,
    declared_edges: usize,
    rss_kb: u64,
    pass2_ms: Option<f64>,
    pass2_hits: usize,
}

fn rss_kb() -> u64 {
    if let Ok(s) = fs::read_to_string("/proc/self/status") {
        for line in s.lines() {
            if let Some(rest) = line.strip_prefix("VmHWM:") {
                return rest
                    .split_whitespace()
                    .next()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0);
            }
        }
    }
    0
}

/// Rebuild work: artifact body (cacheable part) + declared synthetic CPU
/// cost proportional to size, checking the stop token inside the loop.
fn rebuild_body(s: &Surface, stop: &AtomicBool, burn_scale: usize) -> Option<String> {
    let mut acc = s.sha.clone();
    let iters = (s.body.len() / 8).max(1) * burn_scale.max(1);
    for i in 0..iters {
        if i % 8 == 0 && stop.load(Ordering::SeqCst) {
            return None;
        }
        acc = sha256_hex(acc.as_bytes());
    }
    let _ = acc;
    let mut out = String::new();
    for line in s.body.lines() {
        out.push_str(line.trim_end());
        out.push('\n');
    }
    Some(out)
}

fn artifact(s: &Surface, rebuilt_body: &str) -> String {
    format!(
        "# rebuilt-from {} sha12={}\n{}# end {}\n",
        s.name,
        &s.sha[..12],
        rebuilt_body,
        s.name
    )
}

fn canonical_hash(artifacts: &BTreeMap<String, String>) -> String {
    let mut buf = String::new();
    for (name, art) in artifacts {
        buf.push_str(name);
        buf.push_str(art);
    }
    sha256_hex(buf.as_bytes())
}

fn deps_of(s: &Surface, after: bool) -> Vec<String> {
    if after {
        s.declared
            .iter()
            .chain(s.inferred.iter())
            .cloned()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    } else {
        s.declared.clone()
    }
}

fn card_bytes(surfaces: &[Surface], after: bool) -> usize {
    surfaces
        .iter()
        .map(|s| {
            format!("{}|{}|{}", s.name, &s.sha[..12], deps_of(s, after).join(",")).len()
        })
        .sum()
}

// ------------------------------------------------------------- before mode
fn run_before(surfaces: &[Surface], opts: &Opts) -> Summary {
    let started = Instant::now();
    let stop = AtomicBool::new(false);
    let by_name: BTreeMap<&str, &Surface> =
        surfaces.iter().map(|s| (s.name.as_str(), s)).collect();
    let mut status: BTreeMap<String, Status> =
        surfaces.iter().map(|s| (s.name.clone(), Status::Pending)).collect();
    let mut artifacts = BTreeMap::new();
    let mut order = Vec::new();
    let mut drawing_bytes = 0usize;
    let mut drawing_events = 0usize;
    loop {
        let ready: Vec<String> = surfaces
            .iter()
            .filter(|s| {
                status[&s.name] == Status::Pending
                    && s.declared.iter().all(|d| status[d] == Status::Done)
            })
            .map(|s| s.name.clone())
            .collect();
        if ready.is_empty() {
            break;
        }
        for name in ready {
            let s = by_name[name.as_str()];
            if opts.draw {
                drawing_bytes += format!("▶ {name}\n").len();
                drawing_events += 1;
            }
            match rebuild_body(s, &stop, opts.burn_scale) {
                Some(body) => {
                    artifacts.insert(name.clone(), artifact(s, &body));
                    status.insert(name.clone(), Status::Done);
                    order.push(name.clone());
                    if opts.draw {
                        drawing_bytes += format!("✓ {name}\n").len();
                        drawing_events += 1;
                    }
                }
                None => {
                    status.insert(name, Status::Aborted);
                }
            }
        }
    }
    let count = |st: Status| status.values().filter(|v| **v == st).count();
    Summary {
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
        done: count(Status::Done),
        failed: count(Status::Failed),
        aborted: count(Status::Aborted),
        blocked: count(Status::Pending),
        pending: count(Status::Pending),
        result_sha: canonical_hash(&artifacts),
        order,
        card_bytes: card_bytes(surfaces, false),
        body_bytes: surfaces.iter().map(|s| s.body.len()).sum(),
        drawing_bytes,
        drawing_events,
        inferred_edges: surfaces.iter().map(|s| s.inferred.len()).sum(),
        declared_edges: surfaces.iter().map(|s| s.declared.len()).sum(),
        rss_kb: rss_kb(),
        ..Default::default()
    }
}

// -------------------------------------------------------------- after mode
struct Kernel {
    surfaces: BTreeMap<String, Surface>,
    deps: BTreeMap<String, Vec<String>>,
    dependents: BTreeMap<String, Vec<String>>,
    state: Mutex<State>,
    cond: Condvar,
    stop: AtomicBool,
    cancel_at: Mutex<Option<Instant>>,
    cache: Mutex<HashMap<String, Option<String>>>, // None = in-flight reservation
    cache_cond: Condvar,
    opts: Opts,
    running_now: AtomicUsize,
    max_concurrent: AtomicUsize,
    teams_used: AtomicUsize,
    next_worker: AtomicUsize,
}

struct State {
    status: BTreeMap<String, Status>,
    remaining_deps: BTreeMap<String, usize>,
    ready: VecDeque<String>,
    running: usize,
    finished: bool,
    artifacts: BTreeMap<String, String>,
    order: Vec<String>,
    attempts: BTreeMap<String, usize>,
    completed_by: BTreeMap<String, usize>,
    cache_hits: usize,
    cache_misses: usize,
    drawing_bytes: usize,
    drawing_events: usize,
    active_teams: usize,
}

impl Kernel {
    fn draw(&self, st: &mut State, ev: String) {
        if self.opts.draw {
            st.drawing_bytes += ev.len() + 1;
            st.drawing_events += 1;
        }
    }

    fn spawn_worker(self: &Arc<Self>, team: usize) {
        let wid = self.next_worker.fetch_add(1, Ordering::SeqCst) + 1;
        let k = Arc::clone(self);
        std::thread::spawn(move || k.worker(wid, team));
    }

    fn worker(self: Arc<Self>, wid: usize, team: usize) {
        loop {
            // Claim a ready task, respecting dynamic team activation.
            let task = {
                let mut st = self.state.lock().unwrap();
                loop {
                    if self.stop.load(Ordering::SeqCst) {
                        st.finished = true;
                        self.cond.notify_all();
                        return;
                    }
                    // Mother policy: teams grow with ready width, cap 10.
                    let want = ((st.ready.len() + self.opts.workers_per_team - 1)
                        / self.opts.workers_per_team)
                        .clamp(1, self.opts.max_teams);
                    if want > st.active_teams {
                        st.active_teams = want;
                        self.teams_used
                            .fetch_max(want, Ordering::SeqCst);
                        self.cond.notify_all(); // wake newly activated teams
                    }
                    if team < st.active_teams {
                        if let Some(name) = st.ready.pop_front() {
                            st.status.insert(name.clone(), Status::Running);
                            st.running += 1;
                            *st.attempts.entry(name.clone()).or_default() += 1;
                            let ev = format!("▶ team{} w{} {}", team + 1, wid, name);
                            self.draw(&mut st, ev);
                            break name;
                        }
                    }
                    if st.finished {
                        return;
                    }
                    if st.ready.is_empty() && st.running == 0 {
                        // Nothing ready, nothing running: done or cycle/blocked.
                        st.finished = true;
                        self.cond.notify_all();
                        return;
                    }
                    st = self.cond.wait(st).unwrap();
                }
            };
            let now = self.running_now.fetch_add(1, Ordering::SeqCst) + 1;
            self.max_concurrent.fetch_max(now, Ordering::SeqCst);
            let attempt = {
                let st = self.state.lock().unwrap();
                st.attempts.get(&task).copied().unwrap_or(1)
            };
            // Injected fall: this worker dies, task is NOT completed.
            if self.opts.crash_task.as_deref() == Some(task.as_str()) && attempt == 1 {
                self.running_now.fetch_sub(1, Ordering::SeqCst);
                {
                    let mut st = self.state.lock().unwrap();
                    st.running -= 1;
                    st.status.insert(task.clone(), Status::Pending);
                    st.ready.push_front(task.clone());
                    let ev = format!("✗ w{} fell on {}, requeued", wid, task);
                    self.draw(&mut st, ev);
                    self.cond.notify_all();
                }
                // Replacement worker keeps capacity; fallen one exits.
                self.spawn_worker(team);
                return;
            }
            let s = self.surfaces[&task].clone();
            // Content cache with in-flight reservation: parallel workers on
            // identical bodies wait for the first instead of all missing.
            let rebuilt = loop {
                let mut cache = self.cache.lock().unwrap();
                match cache.get(&s.sha) {
                    Some(Some(body)) => {
                        let body = body.clone();
                        drop(cache);
                        let mut st = self.state.lock().unwrap();
                        st.cache_hits += 1;
                        break Some(body);
                    }
                    Some(None) => {
                        if self.stop.load(Ordering::SeqCst) {
                            break None;
                        }
                        let (guard, _) = self
                            .cache_cond
                            .wait_timeout(cache, Duration::from_millis(20))
                            .unwrap();
                        drop(guard);
                    }
                    None => {
                        cache.insert(s.sha.clone(), None);
                        drop(cache);
                        match rebuild_body(&s, &self.stop, self.opts.burn_scale) {
                            Some(body) => {
                                self.cache
                                    .lock()
                                    .unwrap()
                                    .insert(s.sha.clone(), Some(body.clone()));
                                self.cache_cond.notify_all();
                                let mut st = self.state.lock().unwrap();
                                st.cache_misses += 1;
                                break Some(body);
                            }
                            None => {
                                self.cache.lock().unwrap().remove(&s.sha);
                                self.cache_cond.notify_all();
                                break None;
                            }
                        }
                    }
                }
            };
            self.running_now.fetch_sub(1, Ordering::SeqCst);
            let mut st = self.state.lock().unwrap();
            st.running -= 1;
            match rebuilt {
                Some(body) if !self.stop.load(Ordering::SeqCst) => {
                    st.artifacts.insert(task.clone(), artifact(&s, &body));
                    st.status.insert(task.clone(), Status::Done);
                    st.completed_by.insert(task.clone(), wid);
                    st.order.push(task.clone());
                    let ev = format!("✓ {}", task);
                    self.draw(&mut st, ev);
                    if let Some(deps) = self.dependents.get(&task) {
                        for d in deps.clone() {
                            if st.status[&d] == Status::Pending {
                                let r = st.remaining_deps.get_mut(&d).unwrap();
                                *r -= 1;
                                if *r == 0 {
                                    st.ready.push_back(d);
                                }
                            }
                        }
                    }
                }
                _ => {
                    // Cancelled mid-work: partial discarded, never Done.
                    st.status.insert(task.clone(), Status::Aborted);
                    let ev = format!("■ {} aborted", task);
                    self.draw(&mut st, ev);
                }
            }
            self.cond.notify_all();
        }
    }
}

fn run_after(
    surfaces: &[Surface],
    opts: &Opts,
    cache: Arc<Mutex<HashMap<String, String>>>,
) -> Summary {
    let started = Instant::now();
    let mut deps = BTreeMap::new();
    let mut dependents: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for s in surfaces {
        let d = deps_of(s, true);
        for dep in &d {
            dependents.entry(dep.clone()).or_default().push(s.name.clone());
        }
        deps.insert(s.name.clone(), d);
    }
    let mut status = BTreeMap::new();
    let mut remaining = BTreeMap::new();
    let mut ready = VecDeque::new();
    for s in surfaces {
        status.insert(s.name.clone(), Status::Pending);
        let n = deps[&s.name].len();
        remaining.insert(s.name.clone(), n);
        if n == 0 {
            ready.push_back(s.name.clone());
        }
    }
    let kernel = Arc::new(Kernel {
        surfaces: surfaces.iter().map(|s| (s.name.clone(), s.clone())).collect(),
        deps,
        dependents,
        state: Mutex::new(State {
            status,
            remaining_deps: remaining,
            ready,
            running: 0,
            finished: false,
            artifacts: BTreeMap::new(),
            order: Vec::new(),
            attempts: BTreeMap::new(),
            completed_by: BTreeMap::new(),
            cache_hits: 0,
            cache_misses: 0,
            drawing_bytes: 0,
            drawing_events: 0,
            active_teams: 1,
        }),
        cond: Condvar::new(),
        stop: AtomicBool::new(false),
        cancel_at: Mutex::new(None),
        cache: Mutex::new(HashMap::new()),
        cache_cond: Condvar::new(),
        opts: opts.clone(),
        running_now: AtomicUsize::new(0),
        max_concurrent: AtomicUsize::new(0),
        teams_used: AtomicUsize::new(1),
        next_worker: AtomicUsize::new(0),
    });
    // Share the caller's cache so a warm second pass can hit it.
    {
        let shared: HashMap<String, Option<String>> = cache
            .lock()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), Some(v.clone())))
            .collect();
        *kernel.cache.lock().unwrap() = shared;
    }
    if let Some(ms) = opts.cancel_after_ms {
        let k = Arc::clone(&kernel);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(ms));
            *k.cancel_at.lock().unwrap() = Some(Instant::now());
            k.stop.store(true, Ordering::SeqCst);
            let _st = k.state.lock().unwrap();
            k.cond.notify_all();
        });
    }
    let total_workers = opts.max_teams * opts.workers_per_team;
    for team in 0..opts.max_teams {
        for _ in 0..opts.workers_per_team {
            kernel.spawn_worker(team);
        }
    }
    let _ = total_workers;
    // Wait for finish.
    {
        let mut st = kernel.state.lock().unwrap();
        loop {
            let done_like = st
                .status
                .values()
                .filter(|v| matches!(v, Status::Done | Status::Aborted | Status::Failed))
                .count();
            if (st.finished && st.running == 0) || done_like == surfaces.len() {
                break;
            }
            if kernel.stop.load(Ordering::SeqCst) && st.running == 0 {
                break; // cancelled and every worker has actually stopped
            }
            if st.ready.is_empty() && st.running == 0 {
                break; // blocked/cycle or cancelled with pending left
            }
            st = kernel
                .cond
                .wait_timeout(st, Duration::from_millis(50))
                .unwrap()
                .0;
        }
        st.finished = true;
        kernel.cond.notify_all();
    }
    // Persist cache back to caller.
    {
        let mine: HashMap<String, String> = kernel
            .cache
            .lock()
            .unwrap()
            .iter()
            .filter_map(|(k, v)| v.clone().map(|body| (k.clone(), body)))
            .collect();
        *cache.lock().unwrap() = mine;
    }
    let elapsed = started.elapsed().as_secs_f64() * 1000.0;
    let cancel_latency = kernel
        .cancel_at
        .lock()
        .unwrap()
        .map(|t| (Instant::now() - t).as_secs_f64() * 1000.0);
    let st = kernel.state.lock().unwrap();
    let count = |want: Status| st.status.values().filter(|v| **v == want).count();
    Summary {
        elapsed_ms: elapsed,
        done: count(Status::Done),
        failed: count(Status::Failed),
        aborted: count(Status::Aborted),
        blocked: count(Status::Pending),
        pending: count(Status::Pending),
        result_sha: canonical_hash(&st.artifacts),
        order: st.order.clone(),
        card_bytes: card_bytes(surfaces, true),
        body_bytes: surfaces.iter().map(|s| s.body.len()).sum(),
        cache_hits: st.cache_hits,
        cache_misses: st.cache_misses,
        teams_used: kernel.teams_used.load(Ordering::SeqCst),
        max_concurrent: kernel.max_concurrent.load(Ordering::SeqCst),
        attempts: st.attempts.values().sum(),
        drawing_bytes: st.drawing_bytes,
        drawing_events: st.drawing_events,
        cancel_latency_ms: cancel_latency,
        inferred_edges: surfaces.iter().map(|s| s.inferred.len()).sum(),
        declared_edges: surfaces.iter().map(|s| s.declared.len()).sum(),
        rss_kb: rss_kb(),
        ..Default::default()
    }
}

fn run(root: &Path, opts: &Opts) -> Summary {
    let surfaces = scan(root);
    if !opts.after {
        let mut s = run_before(&surfaces, opts);
        if opts.passes > 1 {
            let s2 = run_before(&surfaces, opts);
            s.pass2_ms = Some(s2.elapsed_ms);
            s.pass2_hits = 0;
        }
        return s;
    }
    let cache = Arc::new(Mutex::new(HashMap::new()));
    let mut s = run_after(&surfaces, opts, Arc::clone(&cache));
    if opts.passes > 1 {
        let s2 = run_after(&surfaces, opts, cache);
        s.pass2_ms = Some(s2.elapsed_ms);
        s.pass2_hits = s2.cache_hits;
    }
    s
}

fn print_json(s: &Summary) {
    let order: Vec<String> = s.order.iter().map(|n| format!("\"{n}\"")).collect();
    println!(
        "{{\"elapsed_ms\":{:.3},\"done\":{},\"failed\":{},\"aborted\":{},\"blocked\":{},\
         \"result_sha\":\"{}\",\"card_bytes\":{},\"body_bytes\":{},\"cache_hits\":{},\
         \"cache_misses\":{},\"teams_used\":{},\"max_concurrent\":{},\"attempts\":{},\
         \"drawing_bytes\":{},\"drawing_events\":{},\"cancel_latency_ms\":{},\
         \"inferred_edges\":{},\"declared_edges\":{},\"rss_kb\":{},\"pass2_ms\":{},\
         \"pass2_hits\":{},\"order\":[{}]}}",
        s.elapsed_ms,
        s.done,
        s.failed,
        s.aborted,
        s.blocked,
        s.result_sha,
        s.card_bytes,
        s.body_bytes,
        s.cache_hits,
        s.cache_misses,
        s.teams_used,
        s.max_concurrent,
        s.attempts,
        s.drawing_bytes,
        s.drawing_events,
        s.cancel_latency_ms
            .map(|v| format!("{v:.3}"))
            .unwrap_or_else(|| "null".into()),
        s.inferred_edges,
        s.declared_edges,
        s.rss_kb,
        s.pass2_ms
            .map(|v| format!("{v:.3}"))
            .unwrap_or_else(|| "null".into()),
        s.pass2_hits,
        order.join(",")
    );
}

// ---------------------------------------------------------------- selftest
fn write(root: &Path, name: &str, body: &str) {
    let p = root.join(name);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(p, body).unwrap();
}

fn topo_ok(root: &Path, order: &[String]) -> bool {
    let surfaces = scan(root);
    let pos: HashMap<&str, usize> = order.iter().enumerate().map(|(i, n)| (n.as_str(), i)).collect();
    surfaces.iter().all(|s| {
        deps_of(s, true)
            .iter()
            .all(|d| match (pos.get(d.as_str()), pos.get(s.name.as_str())) {
                (Some(a), Some(b)) => a < b,
                _ => true,
            })
    })
}

fn selftest() {
    let root: PathBuf = std::env::temp_dir().join(format!("swarm-evolve-selftest-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let mut passed = 0;
    let mut total = 0;
    let mut check = |name: &str, ok: bool| {
        total += 1;
        if ok {
            passed += 1;
            println!("PASS {name}");
        } else {
            println!("FAIL {name}");
        }
    };
    let base = Opts {
        after: true,
        draw: true,
        passes: 1,
        burn_scale: 1,
        max_teams: 10,
        workers_per_team: 2,
        ..Default::default()
    };

    // 1-3: inferred deps (python, js relative, rust mod) + declared + unknown
    let d1 = root.join("deps");
    write(&d1, "a.py", "x=1\n");
    write(&d1, "b.py", "import a\ny=2\n");
    write(&d1, "c.js", "import {x} from './b.js';\n");
    write(&d1, "b.js", "export const x=1;\n");
    write(&d1, "main.rs", "mod helper;\nfn main(){}\n");
    write(&d1, "helper.rs", "pub fn h(){}\n");
    write(&d1, "z.py", "# depends: a.py\n# depends: nope.py\nz=3\n");
    let s = run(&d1, &base);
    check("inferred+declared all done", s.done == 7);
    check("topo order valid", topo_ok(&d1, &s.order));
    check("inferred edges found", s.inferred_edges >= 3);

    // 4: cycle -> blocked, not done, no hang
    let d2 = root.join("cycle");
    write(&d2, "p.py", "import q\n");
    write(&d2, "q.py", "import p\n");
    write(&d2, "r.py", "r=1\n");
    let s = run(&d2, &base);
    check("cycle blocked not done", s.done == 1 && s.blocked == 2);

    // 5: cache duplicates + warm pass
    let d3 = root.join("cache");
    for i in 0..10 {
        write(&d3, &format!("f{i}.py"), "same body line\nanother line\n");
    }
    let s = run(&d3, &Opts { passes: 2, ..base.clone() });
    check("duplicate content cache hits", s.cache_hits == 9 && s.cache_misses == 1);
    check("warm pass all hits", s.pass2_hits == 10);

    // 6: crash + retry, dependent after
    let d4 = root.join("crash");
    write(&d4, "base.py", "b=1\n");
    write(&d4, "top.py", "import base\nt=2\n");
    let s = run(
        &d4,
        &Opts {
            crash_task: Some("base.py".into()),
            ..base.clone()
        },
    );
    check(
        "fallen worker retry completes",
        s.done == 2 && s.attempts == 3 && topo_ok(&d4, &s.order),
    );

    // 7: cancel immediate
    let d5 = root.join("cancel");
    for i in 0..40 {
        write(
            &d5,
            &format!("w{i:02}.py"),
            &format!("line of work here {i}\n").repeat(40),
        );
    }
    let s = run(
        &d5,
        &Opts {
            cancel_after_ms: Some(20),
            burn_scale: 60,
            ..base.clone()
        },
    );
    check(
        "cancel stops, not all done",
        s.done < 40 && (s.aborted + s.blocked) > 0,
    );
    check(
        "cancel latency bounded",
        s.cancel_latency_ms.map(|v| v < 1000.0).unwrap_or(false),
    );

    // 8: drawing on/off same canonical result
    let s_on = run(&d1, &base);
    let s_off = run(&d1, &Opts { draw: false, ..base.clone() });
    check(
        "draw on/off same result",
        s_on.result_sha == s_off.result_sha && s_on.done == s_off.done && s_off.drawing_events == 0,
    );

    // 9: teams cap + true concurrency on wide graph
    let d6 = root.join("wide");
    for i in 0..60 {
        write(
            &d6,
            &format!("g{i:02}.py"),
            &format!("wide work line {i}\n").repeat(30),
        );
    }
    let s = run(&d6, &Opts { burn_scale: 8, ..base.clone() });
    check("teams capped at 10", s.teams_used <= 10 && s.teams_used > 1);
    check("true concurrency >1", s.max_concurrent > 1 && s.done == 60);

    // 10: before mode ignores inferred (documented old defect)
    let s_before = run(&d1, &Opts { after: false, ..base.clone() });
    check("before mode done but inferred unused", s_before.done == 7 && s_before.teams_used == 0);

    println!("SELFTEST {passed}/{total}");
    let _ = fs::remove_dir_all(&root);
    if passed != total {
        std::process::exit(1);
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 && args[1] == "selftest" {
        selftest();
        return;
    }
    // run <root> --mode before|after --draw on|off --passes N
    //     --crash <task> --cancel-after-ms N --burn-scale N
    //     --max-teams N --workers-per-team N
    let root = PathBuf::from(args.get(2).cloned().unwrap_or_else(|| ".".into()));
    let mut opts = Opts {
        after: true,
        draw: true,
        passes: 1,
        burn_scale: 1,
        max_teams: 10,
        workers_per_team: 2,
        ..Default::default()
    };
    let mut i = 3;
    while i < args.len() {
        let v = args.get(i + 1).cloned().unwrap_or_default();
        match args[i].as_str() {
            "--mode" => opts.after = v != "before",
            "--draw" => opts.draw = v != "off",
            "--passes" => opts.passes = v.parse().unwrap_or(1),
            "--crash" => opts.crash_task = Some(v),
            "--cancel-after-ms" => opts.cancel_after_ms = v.parse().ok(),
            "--burn-scale" => opts.burn_scale = v.parse().unwrap_or(1),
            "--max-teams" => opts.max_teams = v.parse().unwrap_or(10).min(10),
            "--workers-per-team" => opts.workers_per_team = v.parse().unwrap_or(2),
            _ => {}
        }
        i += 2;
    }
    let s = run(&root, &opts);
    print_json(&s);
}
