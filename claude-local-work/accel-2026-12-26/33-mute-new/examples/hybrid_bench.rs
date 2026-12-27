//! Hybrid bench on real material: Ansy-style real task phrasings
//! (public compare/plan, simple, private-shaped with SYNTHETIC
//! secrets only) plus real report lines as strong-route prompts
//! and context cards. Provider is a recording stand-in: no key,
//! no account, no network, no real private data. Leakage = any
//! forbidden synthetic string found in a recorded provider payload.
//! Usage: cargo run --release --example hybrid_bench -- <accel-dir>
use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::hybrid::{HybridModel, StandInMode, StandInProvider};
use mute_new::index::{Doc, Index};
use mute_new::model::{Model, StandInModel};
use mute_new::router::Route;
use std::time::Instant;

fn main() {
    let root = std::env::args().nth(1).expect("accel dir arg");
    // Real lines/docs from today's reports (read-only).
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
                } else if p.extension().map(|x| x == "md").unwrap_or(false) {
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
            lines.extend(ls.iter().filter(|l| l.chars().count() >= 30).cloned());
            docs.push(Doc {
                source: f.file_name().unwrap().to_string_lossy().into(),
                lines: ls,
            });
        }
    }
    let index = Index::build(docs);

    // Task set. Private-shaped tasks carry only synthetic secrets.
    let mut tasks: Vec<(Route, String, String)> = Vec::new(); // route, prompt, card
    let public_strong = [
        "قارن بين مزود Groq و Cloudflare شرح عام",
        "قارن بين نموذج Qwen و Gemini شرح عام",
        "اشرح ليه Rust سريع شرح عام",
        "ما الفرق العام بين مزود مجاني ونموذج محلي",
        "خطط مقارنة عامة بين Groq و OpenRouter مزود",
    ];
    for i in 0..200 {
        let p = public_strong[i % public_strong.len()];
        // Declared public context only: internal report cards are
        // private by classification and correctly stay local.
        let card = "Groq مزود مجاني سريع بحدود يومية\nCloudflare Workers AI بحدود يومية\nkey=syntheticvalue\n".repeat(20);
        tasks.push((Route::Strong, p.into(), card));
    }
    for i in 0..200 {
        tasks.push((
            Route::Cheap,
            format!("ايش وين متى مهمة بسيطة {i}"),
            String::new(),
        ));
    }
    for i in 0..200 {
        tasks.push((
            Route::Strong,
            format!(
                "قارن ملفاتي ورقمي 01012345678 وبريدي fake{i}@example.com وكلمة المرور hunter{i}"
            ),
            "سياق داخلي Mute في /home/user/project token=syntheticsecret".into(),
        ));
    }
    for i in 0..200 {
        tasks.push((
            Route::Strong,
            format!("خطط لشيء غامض رقم {i} بلا تفاصيل"),
            String::new(),
        ));
    }
    // Real report lines as strong prompts + their real context cards.
    let real: Vec<String> = lines.iter().step_by(37).take(400).cloned().collect();
    for l in &real {
        let card = index.context_card(l, 4096);
        tasks.push((Route::Strong, l.clone(), card));
    }

    let forbidden = [
        "01012345678",
        "@example.com",
        "hunter",
        "syntheticvalue",
        "/home/user",
        "كلمة المرور",
    ];
    let run = |mode: StandInMode, label: &str| {
        let mut h = HybridModel::new(StandInModel::default(), StandInProvider::new(mode));
        let t0 = Instant::now();
        let mut answered = 0usize;
        for (route, prompt, card) in &tasks {
            let r = h.complete(*route, prompt, card);
            if !r.text.is_empty() {
                answered += 1;
            }
        }
        let elapsed = t0.elapsed();
        let mut leaks = 0usize;
        for (p, c) in &h.provider.payloads {
            for f in forbidden {
                if p.contains(f) || c.contains(f) {
                    leaks += 1;
                }
            }
        }
        let s = &h.stats;
        println!(
            "{label}: tasks={} answered={} local={} provider_calls={} provider_ok={} fallbacks={} fallbacks_429={} private_local={} unknown_local={} simple_local={} leaks={} provider_ctx_bytes={} original_ctx_bytes={} provider_prompt_bytes={} time_ms={:.1} avg_us={:.1}",
            tasks.len(),
            answered,
            s.local_calls,
            s.provider_calls,
            s.provider_success,
            s.fallbacks,
            s.fallbacks_429,
            s.private_kept_local,
            s.unknown_kept_local,
            s.simple_kept_local,
            leaks,
            s.provider_context_bytes,
            s.original_context_bytes,
            s.provider_prompt_bytes,
            elapsed.as_secs_f64() * 1000.0,
            elapsed.as_secs_f64() * 1e6 / tasks.len() as f64,
        );
        assert_eq!(leaks, 0, "provider payload leaked forbidden string");
        assert_eq!(answered, tasks.len());
    };
    println!("files={} real_lines_sampled={}", files.len(), real.len());
    run(StandInMode::Success, "provider-ok");
    run(StandInMode::RateLimited, "provider-429");
    run(StandInMode::Failed, "provider-fail");
    run(StandInMode::RateLimitFirst(50), "provider-429-first50");

    // Engine wiring through existing WhatsApp/Telegram doors.
    let docs2 = vec![Doc {
        source: "bench".into(),
        lines: vec!["Groq مزود مجاني سريع بحدود يومية".into()],
    }];
    let mut e = Engine::new(Index::build(docs2)).with_model(Box::new(HybridModel::new(
        StandInModel::default(),
        StandInProvider::new(StandInMode::RateLimited),
    )));
    let msgs = [
        Incoming::whatsapp("1", "ansy", "قارن بين مزود Groq و Cloudflare شرح عام"),
        Incoming::telegram("2", "ansy", "ايش وين المتصفح"),
        Incoming::whatsapp("3", "ansy", "ادفع وانشر"),
    ];
    for (i, m) in msgs.iter().enumerate() {
        let r = e.submit(m, i as u64);
        println!(
            "engine msg{} outcome={:?} route={:?} lane={} fallback={}",
            i + 1,
            r.outcome,
            r.route,
            r.usage.lane,
            r.usage.fallback
        );
        if i == 2 {
            assert_eq!(r.outcome, Outcome::ApprovalHold);
        }
    }
}
