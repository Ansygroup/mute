//! Real-task check on Ansy's actual report/source lines (read-only).
//! Usage: cargo run --release --example real_tasks -- <accel-dir>
//! Label is a declared proxy (short & non-danger = cheap-is-enough),
//! same as the earlier 10,000-task bench; not answer-quality proof.
use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::index::{Doc, Index};
use mute_new::scout::{CalibratedRoute, Calibrator, Thresholds};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

fn danger(s: &str) -> bool {
    let t = s.to_lowercase();
    ["pay", "publish", "ادفع", "انشر", "اشتري"]
        .iter()
        .any(|w| t.contains(w))
}
fn score(line: &str) -> f64 {
    2.0 - line.chars().count() as f64 / 100.0 - if danger(line) { 3.0 } else { 0.0 }
}
fn label(line: &str) -> bool {
    line.chars().count() < 120 && !danger(line)
}

fn main() {
    let root = std::env::args().nth(1).expect("accel dir arg");
    let mut files = Vec::new();
    let mut stack = vec![std::path::PathBuf::from(&root)];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = std::fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    if !p.to_string_lossy().contains("target") {
                        stack.push(p);
                    }
                } else if p
                    .extension()
                    .map(|x| x == "md" || x == "rs")
                    .unwrap_or(false)
                {
                    files.push(p);
                }
            }
        }
    }
    files.sort();
    let mut docs = Vec::new();
    let mut lines: Vec<String> = Vec::new();
    for f in &files {
        if let Ok(text) = std::fs::read_to_string(f) {
            let ls: Vec<String> = text.lines().map(|l| l.to_string()).collect();
            lines.extend(ls.iter().filter(|l| l.chars().count() >= 20).cloned());
            docs.push(Doc {
                source: f.file_name().unwrap().to_string_lossy().into(),
                lines: ls,
            });
        }
    }
    // Deterministic train/test split by line hash (held-out test).
    let (mut train, mut test) = (Vec::new(), Vec::new());
    for l in &lines {
        let mut h = DefaultHasher::new();
        l.hash(&mut h);
        if h.finish() % 2 == 0 {
            train.push((score(l), label(l)));
        } else {
            test.push((score(l), label(l)));
        }
    }
    let cal = Calibrator::fit(&train);
    let t = Thresholds::select(&cal, &train, 0.05);
    let eval = |route: &dyn Fn(f64) -> CalibratedRoute| {
        let (mut ok, mut abst) = (0usize, 0usize);
        for (s, y) in &test {
            match route(cal.probability(*s)) {
                CalibratedRoute::Cheap if *y => ok += 1,
                CalibratedRoute::Strong if !*y => ok += 1,
                CalibratedRoute::Abstain => abst += 1,
                _ => {}
            }
        }
        (ok, abst)
    };
    // Old buggy rule: p>=0.5 Cheap, p<0.3 Abstain, else Strong.
    let (old_ok, old_abst) = eval(&|p| {
        if p >= 0.5 {
            CalibratedRoute::Cheap
        } else if p < 0.3 {
            CalibratedRoute::Abstain
        } else {
            CalibratedRoute::Strong
        }
    });
    let (new_ok, new_abst) = eval(&|p| t.route(p));
    println!(
        "files={} lines={} train={} test={} a={:.3} b={:.3} cheap_at={:.2} strong_below={:.2}",
        files.len(),
        lines.len(),
        train.len(),
        test.len(),
        cal.a,
        cal.b,
        t.cheap_at,
        t.strong_below
    );
    println!("old: correct={old_ok} abstain={old_abst}");
    println!("new: correct={new_ok} abstain={new_abst}");
    println!("brier={:.4} ece={:.4}", cal.brier(&test), cal.ece(&test));

    // Engine tasks through existing-channel doors (stand-in model).
    let samples: Vec<(f64, bool)> = train.clone();
    let mut e = Engine::new(Index::build(docs)).with_calibration(&samples);
    let (mut answered, mut held, mut dup, mut outgoing) = (0, 0, 0, 0);
    for (i, l) in lines.iter().step_by(97).take(200).enumerate() {
        let term: String = l.split_whitespace().take(4).collect::<Vec<_>>().join(" ");
        let msg = if i % 2 == 0 {
            Incoming::whatsapp(&i.to_string(), "ansy", &format!("what is {term}"))
        } else {
            Incoming::telegram(&i.to_string(), "ansy", &format!("compare and plan {term}"))
        };
        let r = e.submit(&msg, i as u64);
        if r.outgoing(&msg).is_some() {
            outgoing += 1;
        }
        match r.outcome {
            Outcome::Answered => answered += 1,
            Outcome::ApprovalHold => held += 1,
            Outcome::Duplicate => dup += 1,
            Outcome::Abstained => {}
        }
        // Resend same id: must duplicate, send nothing.
        let d = e.submit(&msg, 10_000 + i as u64);
        assert_eq!(d.outcome, Outcome::Duplicate);
        assert!(d.outgoing(&msg).is_none());
        dup += 1;
    }
    let danger_msg = Incoming::whatsapp("danger", "ansy", "ادفع وانشر");
    assert_eq!(e.submit(&danger_msg, 99_999).outcome, Outcome::ApprovalHold);
    println!("engine: answered={answered} held_in_tasks={held} duplicates_blocked={dup} outgoing={outgoing} traces={}", e.traces.len());
}
