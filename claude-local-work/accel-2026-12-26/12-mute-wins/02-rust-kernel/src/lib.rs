//! Mute lightweight kernel (original, std-only, zero dependencies).
//!
//! Architecture — three layers with hard boundaries:
//!
//! 1. **Context layer** ([`SliceCard`], [`EvidenceRef`], [`EvidenceStore`]):
//!    a slice is described by a compact card. Evidence payloads live once in
//!    the store; cards carry only references (`id + hash`), never duplicated
//!    evidence bytes. Cards encode to a small binary form (varints).
//! 2. **Scheduling layer** ([`Kernel`]): a DAG of slices executed by real
//!    OS thread workers. Ready slices are queued per goal and dispatched
//!    round-robin across goals, so one large goal cannot starve small ones.
//! 3. **Control layer** ([`CancelToken`]): cooperative cancellation, global
//!    or per goal, checked before dispatch and inside running work.
//!
//! Contracts:
//! - A slice runs only after every dependency finished `Done`.
//! - If a dependency fails / is cancelled / is skipped, dependents are
//!   `Skipped` and their work closures are never invoked.
//! - Invalid DAGs (duplicate id, missing dependency, self-dependency,
//!   cycle) are rejected before any worker starts; nothing runs.
//! - A panicking work closure is contained and reported as `Failed`;
//!   the pool and the remaining DAG keep going.
//! - Cancellation is cooperative: running work must poll its token
//!   (see [`CancelToken::checkpoint`]). Work that never polls runs to
//!   completion and its result stands. This is deliberate: the kernel
//!   never kills a thread mid-write.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub type GoalId = u64;
pub type SliceId = u64;

// ---------------------------------------------------------------------------
// Context layer: evidence refs + compact slice cards
// ---------------------------------------------------------------------------

/// FNV-1a 64-bit hash. Deterministic, dependency-free, good enough for
/// content addressing of evidence inside one process / one run.
pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

/// A reference to evidence stored elsewhere: stable id + content hash.
/// This is all a slice card ever carries about evidence (16 bytes max,
/// typically ~10 encoded) instead of the payload itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct EvidenceRef {
    pub id: u64,
    pub hash: u64,
}

/// Content-addressed evidence store. Identical payloads are stored once;
/// every insert of the same bytes returns the same [`EvidenceRef`].
#[derive(Debug, Default)]
pub struct EvidenceStore {
    by_hash: HashMap<u64, (u64, Vec<u8>)>, // hash -> (id, payload)
    next_id: u64,
    stored_bytes: usize,
}

impl EvidenceStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Insert a payload, deduplicating by content hash. On a hash hit the
    /// bytes are compared, so a (practically impossible) FNV collision
    /// with different bytes gets its own entry keyed by a salted hash.
    pub fn insert(&mut self, payload: &[u8]) -> EvidenceRef {
        let mut hash = fnv1a(payload);
        loop {
            match self.by_hash.get(&hash) {
                Some((id, existing)) if existing == payload => {
                    return EvidenceRef { id: *id, hash };
                }
                Some(_) => hash = hash.wrapping_add(1), // collision: probe
                None => {
                    self.next_id += 1;
                    let id = self.next_id;
                    self.stored_bytes += payload.len();
                    self.by_hash.insert(hash, (id, payload.to_vec()));
                    return EvidenceRef { id, hash };
                }
            }
        }
    }

    /// Resolve a ref back to its payload, verifying the hash matches.
    pub fn get(&self, r: &EvidenceRef) -> Option<&[u8]> {
        match self.by_hash.get(&r.hash) {
            Some((id, payload)) if *id == r.id && fnv1a(payload) == r.hash => Some(payload),
            _ => None,
        }
    }

    pub fn entries(&self) -> usize {
        self.by_hash.len()
    }

    /// Bytes actually held: unique payloads only, counted once each.
    pub fn stored_bytes(&self) -> usize {
        self.stored_bytes
    }
}

/// Compact description of one unit of work ("slice").
///
/// The card is the whole context a worker / model needs to pick the slice
/// up: which goal it belongs to, what it depends on, and references to
/// evidence. Evidence bytes are never embedded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SliceCard {
    pub goal: GoalId,
    pub slice: SliceId,
    pub deps: Vec<SliceId>,
    pub refs: Vec<EvidenceRef>,
    pub title: String,
}

impl SliceCard {
    /// Build a card, normalising deps/refs (sorted, deduplicated) so equal
    /// cards encode to equal bytes.
    pub fn new(
        goal: GoalId,
        slice: SliceId,
        mut deps: Vec<SliceId>,
        mut refs: Vec<EvidenceRef>,
        title: impl Into<String>,
    ) -> Self {
        deps.sort_unstable();
        deps.dedup();
        refs.sort_unstable();
        refs.dedup();
        SliceCard {
            goal,
            slice,
            deps,
            refs,
            title: title.into(),
        }
    }

    /// Encode to compact binary: version byte, LEB128 varints for ids,
    /// 8-byte little-endian hashes, length-prefixed title.
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(16 + self.deps.len() * 2 + self.refs.len() * 10);
        out.push(1u8); // format version
        put_varint(&mut out, self.goal);
        put_varint(&mut out, self.slice);
        put_varint(&mut out, self.deps.len() as u64);
        for d in &self.deps {
            put_varint(&mut out, *d);
        }
        put_varint(&mut out, self.refs.len() as u64);
        for r in &self.refs {
            put_varint(&mut out, r.id);
            out.extend_from_slice(&r.hash.to_le_bytes());
        }
        put_varint(&mut out, self.title.len() as u64);
        out.extend_from_slice(self.title.as_bytes());
        out
    }

    pub fn encoded_len(&self) -> usize {
        self.encode().len()
    }

    pub fn decode(bytes: &[u8]) -> Result<SliceCard, CardError> {
        let mut cur = Cursor { bytes, pos: 0 };
        let version = cur.byte()?;
        if version != 1 {
            return Err(CardError::BadVersion(version));
        }
        let goal = cur.varint()?;
        let slice = cur.varint()?;
        let n_deps = cur.count()?;
        let mut deps = Vec::with_capacity(n_deps);
        for _ in 0..n_deps {
            deps.push(cur.varint()?);
        }
        let n_refs = cur.count()?;
        let mut refs = Vec::with_capacity(n_refs);
        for _ in 0..n_refs {
            let id = cur.varint()?;
            let hash = cur.u64_le()?;
            refs.push(EvidenceRef { id, hash });
        }
        let title_len = cur.count()?;
        let title_bytes = cur.take(title_len)?;
        let title = String::from_utf8(title_bytes.to_vec()).map_err(|_| CardError::BadUtf8)?;
        if cur.pos != bytes.len() {
            return Err(CardError::TrailingBytes);
        }
        Ok(SliceCard {
            goal,
            slice,
            deps,
            refs,
            title,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CardError {
    Truncated,
    BadVersion(u8),
    BadUtf8,
    TrailingBytes,
    Overflow,
}

impl fmt::Display for CardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "slice card decode error: {:?}", self)
    }
}
impl std::error::Error for CardError {}

fn put_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

struct Cursor<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn byte(&mut self) -> Result<u8, CardError> {
        let b = *self.bytes.get(self.pos).ok_or(CardError::Truncated)?;
        self.pos += 1;
        Ok(b)
    }
    fn varint(&mut self) -> Result<u64, CardError> {
        let mut result: u64 = 0;
        let mut shift = 0u32;
        loop {
            let b = self.byte()?;
            if shift >= 64 {
                return Err(CardError::Overflow);
            }
            result |= ((b & 0x7f) as u64) << shift;
            if b & 0x80 == 0 {
                return Ok(result);
            }
            shift += 7;
        }
    }
    fn count(&mut self) -> Result<usize, CardError> {
        let v = self.varint()?;
        // A count larger than the remaining bytes can never be satisfied;
        // reject early instead of allocating on a corrupt card.
        if v > (self.bytes.len() - self.pos) as u64 + 1 {
            return Err(CardError::Truncated);
        }
        usize::try_from(v).map_err(|_| CardError::Overflow)
    }
    fn u64_le(&mut self) -> Result<u64, CardError> {
        let raw = self.take(8)?;
        Ok(u64::from_le_bytes(raw.try_into().unwrap()))
    }
    fn take(&mut self, n: usize) -> Result<&'a [u8], CardError> {
        let end = self.pos.checked_add(n).ok_or(CardError::Overflow)?;
        let s = self.bytes.get(self.pos..end).ok_or(CardError::Truncated)?;
        self.pos = end;
        Ok(s)
    }
}

// ---------------------------------------------------------------------------
// Control layer: cooperative cancellation
// ---------------------------------------------------------------------------

#[derive(Debug, Default)]
struct CancelFlags {
    global: AtomicBool,
    goals: Mutex<HashSet<GoalId>>,
}

impl CancelFlags {
    fn is_cancelled(&self, goal: GoalId) -> bool {
        self.global.load(Ordering::SeqCst) || self.goals.lock().unwrap().contains(&goal)
    }
}

/// Token handed to running work. Poll it at checkpoints.
#[derive(Debug, Clone)]
pub struct CancelToken {
    flags: Arc<CancelFlags>,
    goal: GoalId,
}

impl CancelToken {
    pub fn is_cancelled(&self) -> bool {
        self.flags.is_cancelled(self.goal)
    }
    /// `Err(TaskError::Cancelled)` once cancellation was requested.
    pub fn checkpoint(&self) -> Result<(), TaskError> {
        if self.is_cancelled() {
            Err(TaskError::Cancelled)
        } else {
            Ok(())
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskError {
    Cancelled,
    Failed(String),
}

impl fmt::Display for TaskError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TaskError::Cancelled => write!(f, "cancelled"),
            TaskError::Failed(m) => write!(f, "failed: {m}"),
        }
    }
}
impl std::error::Error for TaskError {}

// ---------------------------------------------------------------------------
// Scheduling layer: DAG + real thread workers + per-goal fairness
// ---------------------------------------------------------------------------

pub type Work = Box<dyn FnOnce(&CancelToken) -> Result<u64, TaskError> + Send>;

/// One slice to execute: its card plus the work closure.
pub struct Task {
    pub card: SliceCard,
    pub work: Work,
}

impl Task {
    pub fn new<F>(card: SliceCard, work: F) -> Task
    where
        F: FnOnce(&CancelToken) -> Result<u64, TaskError> + Send + 'static,
    {
        Task {
            card,
            work: Box::new(work),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Done(u64),
    Failed(String),
    /// Cancelled before dispatch, or work observed the token and stopped.
    Cancelled,
    /// Never ran because a dependency did not finish `Done`.
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DagError {
    DuplicateSlice(SliceId),
    MissingDep { slice: SliceId, dep: SliceId },
    SelfDep(SliceId),
    Cycle,
}

impl fmt::Display for DagError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid DAG: {:?}", self)
    }
}
impl std::error::Error for DagError {}

/// Result of one [`Kernel::run`].
#[derive(Debug)]
pub struct Report {
    pub outcomes: HashMap<SliceId, Outcome>,
    /// Dispatch order (fairness is visible here).
    pub started: Vec<SliceId>,
    pub finished: Vec<SliceId>,
    /// slice -> (started_at, finished_at) relative to run start.
    pub timings: HashMap<SliceId, (Duration, Duration)>,
    pub elapsed: Duration,
    pub workers: usize,
    /// Peak number of slices executing simultaneously.
    pub max_concurrent: usize,
}

impl Report {
    pub fn count_done(&self) -> usize {
        self.outcomes
            .values()
            .filter(|o| matches!(o, Outcome::Done(_)))
            .count()
    }
    pub fn count(&self, pred: impl Fn(&Outcome) -> bool) -> usize {
        self.outcomes.values().filter(|o| pred(o)).count()
    }
    /// Per-goal makespan: last finish minus first start, for goals with at
    /// least one started slice. Used for the fairness ratio (slowest/fastest).
    pub fn goal_makespans(&self, goal_of: &HashMap<SliceId, GoalId>) -> HashMap<GoalId, Duration> {
        let mut span: HashMap<GoalId, (Duration, Duration)> = HashMap::new();
        for (slice, (start, finish)) in &self.timings {
            if let Some(goal) = goal_of.get(slice) {
                let e = span.entry(*goal).or_insert((*start, *finish));
                e.0 = e.0.min(*start);
                e.1 = e.1.max(*finish);
            }
        }
        span.into_iter().map(|(g, (s, f))| (g, f - s)).collect()
    }
}

/// The kernel. Clone it to cancel from another thread while `run` blocks.
#[derive(Clone)]
pub struct Kernel {
    workers: usize,
    flags: Arc<CancelFlags>,
}

struct State {
    goal_of: HashMap<SliceId, GoalId>,
    dependents: HashMap<SliceId, Vec<SliceId>>,
    pending_deps: HashMap<SliceId, usize>,
    work: HashMap<SliceId, Work>,
    ready_by_goal: HashMap<GoalId, VecDeque<SliceId>>,
    /// Goals with ready slices, in round-robin dispatch order.
    goal_rotation: VecDeque<GoalId>,
    in_rotation: HashSet<GoalId>,
    outcomes: HashMap<SliceId, Outcome>,
    started: Vec<SliceId>,
    finished: Vec<SliceId>,
    timings: HashMap<SliceId, (Duration, Duration)>,
    start_marks: HashMap<SliceId, Duration>,
    running: usize,
    max_concurrent: usize,
    remaining: usize, // slices without a terminal outcome
}

impl State {
    fn enqueue_ready(&mut self, slice: SliceId) {
        let goal = self.goal_of[&slice];
        self.ready_by_goal.entry(goal).or_default().push_back(slice);
        if self.in_rotation.insert(goal) {
            self.goal_rotation.push_back(goal);
        }
    }

    /// Fair dispatch: take the goal at the front of the rotation, give it
    /// exactly one dispatch, then send it to the back if it still has
    /// ready slices. A goal with 100 ready slices gets the same dispatch
    /// rate as a goal with 2.
    fn pop_next_ready(&mut self) -> Option<SliceId> {
        let goal = self.goal_rotation.pop_front()?;
        self.in_rotation.remove(&goal);
        let queue = self.ready_by_goal.get_mut(&goal)?;
        let slice = queue.pop_front()?;
        if !queue.is_empty() && self.in_rotation.insert(goal) {
            self.goal_rotation.push_back(goal);
        }
        Some(slice)
    }

    /// Record a terminal outcome and propagate consequences:
    /// `Done` may unblock dependents; anything else skips the whole
    /// downstream cone. Returns how many slices became terminal.
    fn finish(&mut self, slice: SliceId, outcome: Outcome, now: Duration) {
        let mut stack = vec![(slice, outcome)];
        while let Some((slice, outcome)) = stack.pop() {
            if self.outcomes.contains_key(&slice) {
                continue;
            }
            let started_at = self.start_marks.get(&slice).copied().unwrap_or(now);
            self.timings.insert(slice, (started_at, now));
            self.finished.push(slice);
            self.remaining -= 1;
            let done = matches!(outcome, Outcome::Done(_));
            self.outcomes.insert(slice, outcome);
            if let Some(deps) = self.dependents.get(&slice).cloned() {
                for dep in deps {
                    if self.outcomes.contains_key(&dep) {
                        continue;
                    }
                    if done {
                        let pending = self.pending_deps.get_mut(&dep).unwrap();
                        *pending -= 1;
                        if *pending == 0 {
                            self.enqueue_ready(dep);
                        }
                    } else {
                        // Drop its work closure uninvoked.
                        self.work.remove(&dep);
                        stack.push((dep, Outcome::Skipped));
                    }
                }
            }
        }
    }
}

impl Kernel {
    /// `workers` is clamped to at least 1. Workers are real OS threads,
    /// spawned per `run` and joined before it returns.
    pub fn new(workers: usize) -> Kernel {
        Kernel {
            workers: workers.max(1),
            flags: Arc::new(CancelFlags::default()),
        }
    }

    pub fn workers(&self) -> usize {
        self.workers
    }

    pub fn cancel_all(&self) {
        self.flags.global.store(true, Ordering::SeqCst);
    }

    pub fn cancel_goal(&self, goal: GoalId) {
        self.flags.goals.lock().unwrap().insert(goal);
    }

    pub fn is_cancelled(&self, goal: GoalId) -> bool {
        self.flags.is_cancelled(goal)
    }

    /// Clear all cancellation flags (kernel reuse across runs).
    pub fn reset_cancels(&self) {
        self.flags.global.store(false, Ordering::SeqCst);
        self.flags.goals.lock().unwrap().clear();
    }

    /// Validate the DAG, then execute it. Validation failure runs nothing.
    pub fn run(&self, tasks: Vec<Task>) -> Result<Report, DagError> {
        let state = build_state(tasks)?;
        let shared = Arc::new((Mutex::new(state), Condvar::new()));
        let run_start = Instant::now();

        let mut handles = Vec::with_capacity(self.workers);
        for _ in 0..self.workers {
            let shared = Arc::clone(&shared);
            let flags = Arc::clone(&self.flags);
            handles.push(std::thread::spawn(move || {
                worker_loop(shared, flags, run_start)
            }));
        }
        for h in handles {
            let _ = h.join();
        }

        let (lock, _) = &*shared;
        let st = lock.lock().unwrap();
        Ok(Report {
            outcomes: st.outcomes.clone(),
            started: st.started.clone(),
            finished: st.finished.clone(),
            timings: st.timings.clone(),
            elapsed: run_start.elapsed(),
            workers: self.workers,
            max_concurrent: st.max_concurrent,
        })
    }
}

fn build_state(tasks: Vec<Task>) -> Result<State, DagError> {
    let mut ids: HashSet<SliceId> = HashSet::new();
    for t in &tasks {
        if !ids.insert(t.card.slice) {
            return Err(DagError::DuplicateSlice(t.card.slice));
        }
        if t.card.deps.contains(&t.card.slice) {
            return Err(DagError::SelfDep(t.card.slice));
        }
    }
    for t in &tasks {
        for dep in &t.card.deps {
            if !ids.contains(dep) {
                return Err(DagError::MissingDep {
                    slice: t.card.slice,
                    dep: *dep,
                });
            }
        }
    }
    // Cycle check (Kahn): every slice must be reachable in topo order.
    {
        let mut pending: HashMap<SliceId, usize> = tasks
            .iter()
            .map(|t| (t.card.slice, t.card.deps.len()))
            .collect();
        let mut dependents: HashMap<SliceId, Vec<SliceId>> = HashMap::new();
        for t in &tasks {
            for dep in &t.card.deps {
                dependents.entry(*dep).or_default().push(t.card.slice);
            }
        }
        let mut queue: VecDeque<SliceId> = pending
            .iter()
            .filter(|(_, &n)| n == 0)
            .map(|(&id, _)| id)
            .collect();
        let mut seen = 0usize;
        while let Some(id) = queue.pop_front() {
            seen += 1;
            if let Some(ds) = dependents.get(&id) {
                for d in ds {
                    let n = pending.get_mut(d).unwrap();
                    *n -= 1;
                    if *n == 0 {
                        queue.push_back(*d);
                    }
                }
            }
        }
        if seen != tasks.len() {
            return Err(DagError::Cycle);
        }
    }

    let total = tasks.len();
    let mut st = State {
        goal_of: HashMap::new(),
        dependents: HashMap::new(),
        pending_deps: HashMap::new(),
        work: HashMap::new(),
        ready_by_goal: HashMap::new(),
        goal_rotation: VecDeque::new(),
        in_rotation: HashSet::new(),
        outcomes: HashMap::new(),
        started: Vec::new(),
        finished: Vec::new(),
        timings: HashMap::new(),
        start_marks: HashMap::new(),
        running: 0,
        max_concurrent: 0,
        remaining: total,
    };
    let mut roots = Vec::new();
    for t in tasks {
        let slice = t.card.slice;
        st.goal_of.insert(slice, t.card.goal);
        st.pending_deps.insert(slice, t.card.deps.len());
        if t.card.deps.is_empty() {
            roots.push(slice);
        }
        for dep in &t.card.deps {
            st.dependents.entry(*dep).or_default().push(slice);
        }
        st.work.insert(slice, t.work);
    }
    // Deterministic root order: by slice id (goal rotation then interleaves).
    roots.sort_unstable();
    for slice in roots {
        st.enqueue_ready(slice);
    }
    Ok(st)
}

fn worker_loop(shared: Arc<(Mutex<State>, Condvar)>, flags: Arc<CancelFlags>, run_start: Instant) {
    let (lock, cv) = &*shared;
    loop {
        // Pick the next slice under the lock; run it outside the lock.
        let (slice, goal, work) = {
            let mut st = lock.lock().unwrap();
            loop {
                if st.remaining == 0 {
                    return;
                }
                if let Some(slice) = st.pop_next_ready() {
                    let goal = st.goal_of[&slice];
                    if flags.is_cancelled(goal) {
                        // Cancelled before dispatch: never invoke work.
                        st.work.remove(&slice);
                        let now = run_start.elapsed();
                        st.finish(slice, Outcome::Cancelled, now);
                        cv.notify_all();
                        continue;
                    }
                    let work = st.work.remove(&slice).expect("ready slice has work");
                    st.started.push(slice);
                    st.start_marks.insert(slice, run_start.elapsed());
                    st.running += 1;
                    st.max_concurrent = st.max_concurrent.max(st.running);
                    break (slice, goal, work);
                }
                st = cv.wait(st).unwrap();
            }
        };

        let token = CancelToken {
            flags: Arc::clone(&flags),
            goal,
        };
        // Contain panics: one bad slice must not kill the pool.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&token)));
        let outcome = match result {
            Ok(Ok(v)) => Outcome::Done(v),
            Ok(Err(TaskError::Cancelled)) => Outcome::Cancelled,
            Ok(Err(TaskError::Failed(m))) => Outcome::Failed(m),
            Err(_) => Outcome::Failed("panic in work closure".to_string()),
        };

        let mut st = lock.lock().unwrap();
        st.running -= 1;
        let now = run_start.elapsed();
        st.finish(slice, outcome, now);
        cv.notify_all();
    }
}
