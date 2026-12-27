use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;

// Deterministic synthetic workload: TASKS tasks, each hashes RECORDS records.
// Config: teams T, workers per team W. Mother kernel splits tasks into T
// team queues; each team leader hands slices to its W workers (threads).
// Context bytes = mother->leader cards + leader->worker cards (fixed sizes).
const TASKS: usize = 20_000;
const RECORDS: u64 = 20000;
const MOTHER_CARD: usize = 128; // bytes per team assignment
const WORKER_CARD: usize = 64; // bytes per slice card

fn task_hash(task: usize) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325 ^ (task as u64).wrapping_mul(0x100000001b3);
    for r in 0..RECORDS {
        h ^= (task as u64).wrapping_mul(31).wrapping_add(r * 2654435761);
        h = h.wrapping_mul(0x100000001b3);
        h ^= h >> 29;
    }
    h
}

fn run(teams: usize, workers_per_team: usize) -> (f64, u64, usize, usize) {
    let start = Instant::now();
    let per_team = TASKS / teams;
    let mut handles = Vec::new();
    let mut context_bytes = teams * MOTHER_CARD;
    for t in 0..teams {
        let lo = t * per_team;
        let hi = if t + 1 == teams { TASKS } else { lo + per_team };
        // leader slices its range into worker cards (one card per worker chunk of 50 tasks)
        let slices = (hi - lo + 49) / 50;
        context_bytes += slices * WORKER_CARD;
        let cursor = Arc::new(AtomicUsize::new(lo));
        let mut team_handles = Vec::new();
        for _ in 0..workers_per_team {
            let cursor = Arc::clone(&cursor);
            team_handles.push(std::thread::spawn(move || {
                let mut acc: u64 = 0;
                let mut done = 0usize;
                loop {
                    let s = cursor.fetch_add(50, Ordering::Relaxed);
                    if s >= hi { break; }
                    let e = std::cmp::min(s + 50, hi);
                    for task in s..e { acc ^= task_hash(task); done += 1; }
                }
                (acc, done)
            }));
        }
        handles.push(team_handles);
    }
    let mut total: u64 = 0;
    let mut done_total = 0usize;
    for team in handles {
        for h in team {
            let (acc, done) = h.join().unwrap();
            total ^= acc;
            done_total += done;
        }
    }
    (start.elapsed().as_secs_f64(), total, done_total, context_bytes)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let teams: usize = args[1].parse().unwrap();
    let workers: usize = args[2].parse().unwrap();
    let (secs, hash, done, ctx) = run(teams, workers);
    let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let rss_kb: u64 = status.lines().find(|l| l.starts_with("VmHWM"))
        .and_then(|l| l.split_whitespace().nth(1)).and_then(|v| v.parse().ok()).unwrap_or(0);
    println!("{{\"teams\":{},\"workers_per_team\":{},\"threads\":{},\"secs\":{:.6},\"hash\":\"{:016x}\",\"done\":{},\"context_bytes\":{},\"rss_kb\":{}}}",
        teams, workers, teams * workers, secs, hash, done, ctx, rss_kb);
}
