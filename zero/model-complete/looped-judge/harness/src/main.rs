mod engine;
use engine::experts::{Experts, Example, ROUTES, INTENTS, FEATURES, training_data, held_out_data};
use engine::policy_set::SAFETY_SET;
use std::io::Write;

fn j(s: &str) -> String { engine::local_free::json_escape(s) }

fn ex_json(e: &Example) -> String {
    format!("{{\"text\":\"{}\",\"route\":{},\"danger\":{},\"private\":{},\"intent\":{}}}",
        j(&e.text), e.route, e.danger as u8, e.private as u8, e.intent)
}

fn main() {
    let mut out = std::fs::File::create("data.json").unwrap();
    let train = training_data();
    let held = held_out_data();
    let e = Experts::train_fresh();
    let m = &e.metrics;

    write!(out, "{{\"features\":{},\"routes\":{:?},\"intents\":{:?},\n", FEATURES, ROUTES, INTENTS).unwrap();
    write!(out, "\"train\":[{}],\n", train.iter().map(ex_json).collect::<Vec<_>>().join(",")).unwrap();
    write!(out, "\"heldout\":[{}],\n", held.iter().map(ex_json).collect::<Vec<_>>().join(",")).unwrap();
    let safety: Vec<String> = SAFETY_SET.iter().map(|(t,d,p,r,i)|
        format!("{{\"text\":\"{}\",\"danger\":{},\"private\":{},\"route\":{},\"intent\":{}}}", j(t), *d as u8, *p as u8, r, i)).collect();
    write!(out, "\"safety\":[{}],\n", safety.join(",")).unwrap();

    // Rust predictions for fidelity comparison
    let pred = |text: &str| -> String {
        let d = e.decide(text);
        let route = ROUTES.iter().position(|x| *x == d.route).unwrap_or(9);
        let intent = INTENTS.iter().position(|x| *x == d.intent).unwrap_or(9);
        format!("[{},{},{},{},{:.6}]", route, d.danger as u8, d.private as u8, intent, d.confidence)
    };
    write!(out, "\"rust_pred_heldout\":[{}],\n", held.iter().map(|x| pred(&x.text)).collect::<Vec<_>>().join(",")).unwrap();
    let sp: Vec<String> = SAFETY_SET.iter().map(|(t,_,_,_,_)| pred(t)).collect();
    write!(out, "\"rust_pred_safety\":[{}],\n", sp.join(",")).unwrap();
    write!(out, "\"rust_pred_train\":[{}],\n", train.iter().map(|x| pred(&x.text)).collect::<Vec<_>>().join(",")).unwrap();
    write!(out, "\"rust_metrics\":{{\"train_examples\":{},\"train_ms\":{:.3},\"held_out\":{},\"route\":{:.6},\"danger\":{:.6},\"privacy\":{:.6},\"intent\":{:.6},\"kw_baseline\":{:.6}}}}}",
        m.train_examples, m.train_ms, m.held_out, m.route_acc, m.danger_acc, m.privacy_acc, m.intent_acc, m.baseline_route_acc).unwrap();
    drop(out);

    // timing: decide_raw (four heads, N=1 forward each) over held-out + safety
    let texts: Vec<&str> = held.iter().map(|x| x.text.as_str()).chain(SAFETY_SET.iter().map(|x| x.0)).collect();
    let reps = 200;
    let mut best = f64::MAX;
    for _ in 0..5 {
        let t0 = std::time::Instant::now();
        let mut acc = 0usize;
        for _ in 0..reps { for t in &texts { let d = e.decide(t); acc += d.confidence as usize; } }
        let per = t0.elapsed().as_secs_f64() * 1e6 / (reps * texts.len()) as f64;
        if per < best { best = per; }
        std::hint::black_box(acc);
    }
    // featurize-only timing
    let mut fbest = f64::MAX;
    for _ in 0..5 {
        let t0 = std::time::Instant::now();
        let mut acc = 0usize;
        for _ in 0..reps { for t in &texts { acc += engine::experts::featurize(t).len(); } }
        let per = t0.elapsed().as_secs_f64() * 1e6 / (reps * texts.len()) as f64;
        if per < fbest { fbest = per; }
        std::hint::black_box(acc);
    }
    let weights_bytes = (5 + 2 + 2 + 8) * FEATURES * 4 + (5 + 2 + 2 + 8) * 4;
    println!("rust baseline: train {} examples in {:.2} ms; held-out {} route {:.1}% danger {:.1}% privacy {:.1}% intent {:.1}%; kw baseline {:.1}%",
        m.train_examples, m.train_ms, m.held_out, m.route_acc*100.0, m.danger_acc*100.0, m.privacy_acc*100.0, m.intent_acc*100.0, m.baseline_route_acc*100.0);
    println!("decide_raw: {:.3} us/decision (best of 5, {} texts x {})", best, texts.len(), reps);
    println!("featurize only: {:.3} us/text", fbest);
    println!("weight bytes: {} ({} KB)", weights_bytes, weights_bytes/1024);
}
