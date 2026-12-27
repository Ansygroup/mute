//! Swarm Rebuild — original Rust slice, idea only, no third-party code.
//!
//! Model (written from scratch for this task, std-only, Linux first):
//!   scan a project -> surfaces with many visible indicators
//!   -> dependency tasks -> workers claim READY tasks only
//!   -> deterministic rebuild artifacts
//!   -> optional per-surface drawing that never affects result or order.
//!
//! Safety semantics, mirrored from the Python slice it replaces:
//!   * A stop signal is checked by every worker before and during a task;
//!     an aborted task is never marked done.
//!   * A fallen (crashed) worker never completes its task; the task stays
//!     not-done (optionally requeued for a different worker).
//!   * Drawing is a pure read of state; disabling it yields the same
//!     result and the same completion order (tested).
//!
//! SHA-256 is implemented here from the FIPS 180-4 specification so the
//! crate needs zero dependencies; known-answer tests pin it down.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

// ------------------------------------------------------------------ sha256
const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// Minimal streaming SHA-256 (FIPS 180-4), std-only.
pub struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_len: u64,
}

impl Sha256 {
    pub fn new() -> Self {
        Sha256 {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_len: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8]) {
        debug_assert_eq!(block.len(), 64);
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h) = (
            state[0], state[1], state[2], state[3], state[4], state[5], state[6], state[7],
        );
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (s, v) in state.iter_mut().zip([a, b, c, d, e, f, g, h]) {
            *s = s.wrapping_add(v);
        }
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            Self::compress(&mut self.state, &data[..64]);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    pub fn finalize_hex(mut self) -> String {
        let bit_len = self.total_len.wrapping_mul(8);
        self.update(&[0x80]);
        while self.buf_len != 56 {
            self.update(&[0]);
        }
        // Append length without counting it in total_len again: feed the
        // final block manually through the buffer.
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);
        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{word:08x}"));
        }
        out
    }
}

impl Default for Sha256 {
    fn default() -> Self {
        Self::new()
    }
}

/// One-shot SHA-256 hex digest.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize_hex()
}

// -------------------------------------------------------------------- scan
#[derive(Debug, Clone, PartialEq)]
pub struct Surface {
    pub name: String, // relative path, posix style
    pub kind: String,
    pub size_bytes: u64,
    pub lines: usize,
    pub blank_lines: usize,
    pub comment_lines: usize,
    pub depth: usize,
    pub sha12: String,
    pub depends: Vec<String>,
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

impl Surface {
    /// Many visible indicators for one surface (cheap, no body), as JSON
    /// with the same keys/order as the Python slice.
    pub fn indicators_json(&self) -> String {
        let density_raw = self.lines as f64 / self.size_bytes.max(1) as f64 * 1000.0;
        let density = (density_raw * 100.0).round() / 100.0;
        let mut density_s = format!("{density:.2}");
        while density_s.ends_with('0') && !density_s.ends_with(".0") {
            density_s.pop();
        }
        let deps: Vec<String> = self
            .depends
            .iter()
            .map(|d| format!("\"{}\"", json_escape(d)))
            .collect();
        format!(
            "{{\"name\": \"{}\", \"kind\": \"{}\", \"bytes\": {}, \"lines\": {}, \
             \"blank\": {}, \"comments\": {}, \"depth\": {}, \"sha12\": \"{}\", \
             \"depends\": [{}], \"density\": {}}}",
            json_escape(&self.name),
            self.kind,
            self.size_bytes,
            self.lines,
            self.blank_lines,
            self.comment_lines,
            self.depth,
            self.sha12,
            deps.join(", "),
            density_s,
        )
    }
}

fn kind_for(file_name: &str) -> &'static str {
    let ext = file_name
        .rsplit('.')
        .next()
        .filter(|_| file_name.contains('.'))
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "py" | "rs" | "js" | "ts" => "code",
        "md" | "txt" => "doc",
        "json" | "toml" => "data",
        _ => "other",
    }
}

/// Parse a `# depends: path` style declaration (also `//` and `--`),
/// mirroring the Python slice's anchored pattern, without a regex crate.
fn parse_depends(line: &str) -> Option<String> {
    let rest = line.trim_start();
    let rest = ["#", "//", "--"]
        .iter()
        .find_map(|p| rest.strip_prefix(p))?;
    let rest = rest.trim_start().strip_prefix("depends:")?;
    let target = rest.trim();
    if target.is_empty()
        || !target
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '/' | '-'))
    {
        return None;
    }
    Some(target.to_string())
}

fn scan_dir(root: &Path, dir: &Path, out: &mut Vec<Surface>) -> io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if file_name.starts_with('.') {
            continue; // hidden files and directories are skipped
        }
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            scan_dir(root, &path, out)?;
        } else if file_type.is_file() {
            let raw = fs::read(&path)?;
            let text = String::from_utf8_lossy(&raw);
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            let mut depends = BTreeSet::new();
            let mut lines = 0usize;
            let mut blank_lines = 0usize;
            let mut comment_lines = 0usize;
            for line in text.lines() {
                lines += 1;
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    blank_lines += 1;
                }
                if trimmed.starts_with('#')
                    || trimmed.starts_with("//")
                    || trimmed.starts_with("--")
                {
                    comment_lines += 1;
                }
                if let Some(dep) = parse_depends(line) {
                    depends.insert(dep);
                }
            }
            out.push(Surface {
                depth: rel.matches('/').count(),
                kind: kind_for(&file_name).to_string(),
                size_bytes: raw.len() as u64,
                lines,
                blank_lines,
                comment_lines,
                sha12: sha256_hex(&raw)[..12].to_string(),
                depends: depends.into_iter().collect(),
                name: rel,
            });
        }
    }
    Ok(())
}

/// Walk a project directory and return surfaces sorted by name.
pub fn scan_project(root: &Path) -> io::Result<Vec<Surface>> {
    let mut surfaces = Vec::new();
    scan_dir(root, root, &mut surfaces)?;
    surfaces.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(surfaces)
}

// ------------------------------------------------------------------- tasks
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Pending,
    Running,
    Done,
    Aborted,
    Failed,
}

impl Status {
    pub fn as_str(&self) -> &'static str {
        match self {
            Status::Pending => "pending",
            Status::Running => "running",
            Status::Done => "done",
            Status::Aborted => "aborted",
            Status::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Task {
    pub name: String,
    pub depends: Vec<String>,
    pub status: Status,
    pub attempts: u32,
    pub completed_by: Option<String>,
    pub artifact: Option<String>,
}

/// Stop signal shared by all workers.
#[derive(Debug)]
pub struct StopToken {
    stopped: AtomicBool,
    reason: Mutex<String>,
}

impl StopToken {
    pub fn new() -> Self {
        StopToken {
            stopped: AtomicBool::new(false),
            reason: Mutex::new(String::new()),
        }
    }

    pub fn stop(&self, reason: &str) {
        *self.reason.lock().unwrap() = reason.to_string();
        self.stopped.store(true, Ordering::SeqCst);
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub fn reason(&self) -> String {
        self.reason.lock().unwrap().clone()
    }
}

impl Default for StopToken {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone)]
pub struct Worker {
    pub wid: String,
    pub alive: bool,
    pub done_count: u32,
    pub saw_stop: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct WorkerInfo {
    pub alive: bool,
    pub done: u32,
    pub saw_stop: bool,
}

#[derive(Debug, Clone)]
pub struct SwarmResult {
    pub completion_order: Vec<String>,
    pub artifacts: BTreeMap<String, String>,
    pub result_sha256: String,
    pub statuses: BTreeMap<String, String>,
    pub workers: BTreeMap<String, WorkerInfo>,
    pub drawings: BTreeMap<String, String>,
    pub log: Vec<String>,
    pub elapsed_s: f64,
}

enum Outcome {
    Done(String),
    Aborted,
    Fell,
}

/// Deterministic wave scheduler.
///
/// Each wave: ready tasks (all deps Done) sorted by name are assigned to
/// alive workers sorted by id. Results are recorded in assignment order,
/// so completion order is reproducible and drawing cannot perturb it.
pub struct Swarm {
    root: PathBuf,
    surfaces: BTreeMap<String, Surface>,
    tasks: BTreeMap<String, Task>,
    workers: Vec<Worker>,
    draw_enabled: bool,
    stop: Arc<StopToken>,
    crash_on: BTreeMap<String, String>, // task name -> worker id that falls
    max_retries: u32,
    on_task_done: Option<Box<dyn FnMut(&str, &StopToken)>>,
    completion_order: Vec<String>,
    drawings: BTreeMap<String, String>,
    log: Vec<String>,
}

impl Swarm {
    pub fn new(root: &Path, surfaces: Vec<Surface>, workers: usize, draw: bool) -> Self {
        let surface_map: BTreeMap<String, Surface> =
            surfaces.into_iter().map(|s| (s.name.clone(), s)).collect();
        let tasks = surface_map
            .values()
            .map(|s| {
                (
                    s.name.clone(),
                    Task {
                        name: s.name.clone(),
                        // Unknown dependencies are ignored, not fatal.
                        depends: s
                            .depends
                            .iter()
                            .filter(|d| surface_map.contains_key(*d))
                            .cloned()
                            .collect(),
                        status: Status::Pending,
                        attempts: 0,
                        completed_by: None,
                        artifact: None,
                    },
                )
            })
            .collect();
        Swarm {
            root: root.to_path_buf(),
            surfaces: surface_map,
            tasks,
            workers: (0..workers.max(1))
                .map(|i| Worker {
                    wid: format!("w{}", i + 1),
                    alive: true,
                    done_count: 0,
                    saw_stop: false,
                })
                .collect(),
            draw_enabled: draw,
            stop: Arc::new(StopToken::new()),
            crash_on: BTreeMap::new(),
            max_retries: 0,
            on_task_done: None,
            completion_order: Vec::new(),
            drawings: BTreeMap::new(),
            log: Vec::new(),
        }
    }

    pub fn with_stop_token(mut self, token: Arc<StopToken>) -> Self {
        self.stop = token;
        self
    }

    pub fn with_crash_on(mut self, crash_on: BTreeMap<String, String>) -> Self {
        self.crash_on = crash_on;
        self
    }

    pub fn with_max_retries(mut self, max_retries: u32) -> Self {
        self.max_retries = max_retries;
        self
    }

    pub fn with_on_task_done(mut self, callback: impl FnMut(&str, &StopToken) + 'static) -> Self {
        self.on_task_done = Some(Box::new(callback));
        self
    }

    /// Workers take ONLY ready tasks: pending with every dependency Done.
    pub fn ready_tasks(&self) -> Vec<String> {
        self.tasks
            .values()
            .filter(|t| {
                t.status == Status::Pending
                    && t.depends
                        .iter()
                        .all(|d| self.tasks[d].status == Status::Done)
            })
            .map(|t| t.name.clone())
            .collect() // BTreeMap order = sorted by name
    }

    pub fn blocked_tasks(&self) -> Vec<String> {
        let ready: BTreeSet<String> = self.ready_tasks().into_iter().collect();
        self.tasks
            .values()
            .filter(|t| t.status == Status::Pending && !ready.contains(&t.name))
            .map(|t| t.name.clone())
            .collect()
    }

    // -- drawing: pure read, per surface ------------------------------
    pub fn draw_surface(&self, surface: &Surface, status: Status) -> String {
        let bar_len = surface.lines.min(40);
        let bar: String = "█".repeat(bar_len) + &"░".repeat(40 - bar_len);
        let glyph = match status {
            Status::Done => "✓",
            Status::Running => "▶",
            Status::Pending => "·",
            Status::Aborted => "■",
            Status::Failed => "✗",
        };
        format!(
            "{} {:<28} [{}] L={} B={} sha={} deps={} {}",
            glyph,
            surface.name,
            bar,
            surface.lines,
            surface.size_bytes,
            surface.sha12,
            surface.depends.len(),
            status.as_str()
        )
    }

    pub fn draw_all(&self) -> String {
        if !self.draw_enabled {
            return String::new();
        }
        self.surfaces
            .values()
            .map(|s| self.draw_surface(s, self.tasks[&s.name].status))
            .collect::<Vec<_>>()
            .join("\n")
    }

    // -- one worker executing one task --------------------------------
    fn execute(&self, worker: &mut Worker, task_name: &str) -> Outcome {
        if self.stop.is_stopped() {
            // Stop reaches the worker.
            worker.saw_stop = true;
            return Outcome::Aborted;
        }
        if self.crash_on.get(task_name) == Some(&worker.wid) {
            worker.alive = false; // worker fell mid-task
            return Outcome::Fell;
        }
        let path = self.root.join(task_name);
        let raw = match fs::read(&path) {
            Ok(raw) => raw,
            Err(_) => return Outcome::Aborted,
        };
        let text = String::from_utf8_lossy(&raw);
        let mut out = vec![format!(
            "# rebuilt-from {} sha12={}",
            task_name, self.surfaces[task_name].sha12
        )];
        for line in text.lines() {
            // Chunked: stop is checked per line, partial work discarded.
            if self.stop.is_stopped() {
                worker.saw_stop = true;
                return Outcome::Aborted;
            }
            out.push(line.trim_end().to_string());
        }
        out.push(format!("# end {task_name}"));
        Outcome::Done(out.join("\n") + "\n")
    }

    pub fn run(&mut self) -> SwarmResult {
        let started = Instant::now();
        loop {
            if self.stop.is_stopped() {
                for w in self.workers.iter_mut().filter(|w| w.alive) {
                    w.saw_stop = true;
                }
                self.log.push(format!("stop: {}", self.stop.reason()));
                break;
            }
            let ready = self.ready_tasks();
            let alive: Vec<usize> = self
                .workers
                .iter()
                .enumerate()
                .filter(|(_, w)| w.alive)
                .map(|(i, _)| i)
                .collect();
            if ready.is_empty() || alive.is_empty() {
                break;
            }
            // Deterministic assignment: alive workers in id order take
            // ready tasks in name order.
            let wave: Vec<(usize, String)> = alive.into_iter().zip(ready).collect();
            for (worker_idx, task_name) in wave {
                if self.stop.is_stopped() {
                    self.workers[worker_idx].saw_stop = true;
                    self.log.push(format!(
                        "{} saw stop before {}",
                        self.workers[worker_idx].wid, task_name
                    ));
                    continue; // task stays Pending
                }
                {
                    let task = self.tasks.get_mut(&task_name).unwrap();
                    task.status = Status::Running;
                    task.attempts += 1;
                }
                if self.draw_enabled {
                    // Drawing is read-only; it cannot perturb scheduling.
                    let drawing = self.draw_surface(&self.surfaces[&task_name], Status::Running);
                    self.drawings.insert(task_name.clone(), drawing);
                }
                // Split borrows: execute needs &self plus &mut worker.
                let mut worker = self.workers[worker_idx].clone();
                let outcome = self.execute(&mut worker, &task_name);
                self.workers[worker_idx] = worker;
                match outcome {
                    Outcome::Fell => {
                        // Fallen worker does NOT complete the task.
                        let task = self.tasks.get_mut(&task_name).unwrap();
                        task.artifact = None;
                        task.completed_by = None;
                        task.status = if task.attempts <= self.max_retries {
                            Status::Pending
                        } else {
                            Status::Failed
                        };
                        let status = task.status.as_str();
                        self.log.push(format!(
                            "{} fell on {}; task {}, not done",
                            self.workers[worker_idx].wid, task_name, status
                        ));
                    }
                    Outcome::Done(artifact) => {
                        let wid = self.workers[worker_idx].wid.clone();
                        {
                            let task = self.tasks.get_mut(&task_name).unwrap();
                            task.status = Status::Done;
                            task.completed_by = Some(wid);
                            task.artifact = Some(artifact);
                        }
                        self.workers[worker_idx].done_count += 1;
                        self.completion_order.push(task_name.clone());
                        if let Some(callback) = self.on_task_done.as_mut() {
                            let stop = Arc::clone(&self.stop);
                            callback(&task_name, &stop);
                        }
                    }
                    Outcome::Aborted => {
                        let task = self.tasks.get_mut(&task_name).unwrap();
                        task.status = Status::Aborted;
                        task.artifact = None;
                        self.log.push(format!("{task_name} aborted, not done"));
                    }
                }
            }
            // Loop: recompute readiness; dependents unlock only on Done.
        }
        self.result(started.elapsed().as_secs_f64())
    }

    pub fn result(&self, elapsed_s: f64) -> SwarmResult {
        let artifacts: BTreeMap<String, String> = self
            .tasks
            .values()
            .filter(|t| t.status == Status::Done)
            .filter_map(|t| t.artifact.clone().map(|a| (t.name.clone(), a)))
            .collect();
        let mut digest = Sha256::new();
        for name in &self.completion_order {
            // Order is part of the result.
            digest.update(name.as_bytes());
            digest.update(artifacts[name].as_bytes());
        }
        SwarmResult {
            completion_order: self.completion_order.clone(),
            result_sha256: digest.finalize_hex(),
            statuses: self
                .tasks
                .values()
                .map(|t| (t.name.clone(), t.status.as_str().to_string()))
                .collect(),
            workers: self
                .workers
                .iter()
                .map(|w| {
                    (
                        w.wid.clone(),
                        WorkerInfo {
                            alive: w.alive,
                            done: w.done_count,
                            saw_stop: w.saw_stop,
                        },
                    )
                })
                .collect(),
            drawings: self.drawings.clone(),
            log: self.log.clone(),
            artifacts,
            elapsed_s,
        }
    }
}

/// Scan + rebuild in one call, returning surfaces, result, and the board.
pub fn rebuild(
    root: &Path,
    workers: usize,
    draw: bool,
) -> io::Result<(Vec<Surface>, SwarmResult, String)> {
    let surfaces = scan_project(root)?;
    let mut swarm = Swarm::new(root, surfaces.clone(), workers, draw);
    let result = swarm.run();
    let board = swarm.draw_all();
    Ok((surfaces, result, board))
}
