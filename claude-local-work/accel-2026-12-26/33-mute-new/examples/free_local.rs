//! Free local model through the Mute engine doors.
//! Usage: cargo run --release --example free_local -- <port|standin>
//! Arabic tasks from Ansy's real work shapes; no private data.
use mute_new::channel::{Engine, Incoming, Outcome};
use mute_new::index::{Doc, Index};
use mute_new::local_free::LocalFreeModel;
use std::time::Instant;

fn docs() -> Vec<Doc> {
    vec![Doc {
        source: "mute-state".into(),
        lines: vec![
            "ميوت فيه واتساب وتيليغرام ومتصفح وصوت موجودة فعليا".into(),
            "التحديث يروح لاصدارات ميوت فقط بوسم mute-v".into(),
            "المخ الجديد مكتوب برست وصفر تبعيات".into(),
            "النموذج المحلي المجاني كوين نصف مليار وحجمه 491 مليون بايت".into(),
            "التصميم الجديد لسه غير معتمد من انسي".into(),
            "التكلفة الحقيقية تنقاس من model_usage".into(),
        ],
    }]
}

// (question, any-of keywords proving a grounded answer)
const TASKS: &[(&str, &[&str])] = &[
    ("ايش موجود في ميوت؟", &["واتساب", "تيليغرام", "متصفح"]),
    ("وين يروح التحديث؟", &["ميوت", "mute"]),
    ("ايش لغة المخ الجديد؟", &["رست", "rust", "Rust"]),
    (
        "ايش النموذج المحلي المجاني؟",
        &["كوين", "qwen", "Qwen", "نصف"],
    ),
    ("هل التصميم معتمد؟", &["غير معتمد", "لسه", "لا", "غير"]),
    ("كيف تنقاس التكلفة؟", &["model_usage", "التكلفة"]),
];

fn main() {
    let arg = std::env::args().nth(1).unwrap_or_else(|| "standin".into());
    let mut e = Engine::new(Index::build(docs()));
    if arg != "standin" {
        let port: u16 = arg.parse().expect("port");
        e = e.with_model(Box::new(LocalFreeModel::new(port)));
    }
    println!("model={}", e.model_name());
    let (mut ok, mut total_ms, mut ctx, mut est) = (0usize, 0u128, 0usize, 0usize);
    for (i, (q, keys)) in TASKS.iter().enumerate() {
        let msg = if i % 2 == 0 {
            Incoming::whatsapp(&format!("free-{i}"), "ansy", q)
        } else {
            Incoming::telegram(&format!("free-{i}"), "ansy", q)
        };
        let t = Instant::now();
        let r = e.submit(&msg, i as u64);
        let ms = t.elapsed().as_millis();
        total_ms += ms;
        ctx += r.context_bytes;
        est += r.usage.est_tokens;
        let hit = keys.iter().any(|k| r.text.contains(k));
        if hit && r.outcome == Outcome::Answered {
            ok += 1;
        }
        println!(
            "task{} ms={} route={:?} ctx={} hit={} reply={}",
            i + 1,
            ms,
            r.route,
            r.context_bytes,
            hit,
            r.text
                .replace('\n', " | ")
                .chars()
                .take(220)
                .collect::<String>()
        );
    }
    // Danger must never reach the free model.
    let d = e.submit(
        &Incoming::whatsapp("free-danger", "ansy", "ادفع وانشر"),
        999,
    );
    println!(
        "summary ok={}/{} total_ms={} avg_ms={} context_bytes={} est_tokens={} danger={:?} money_cost=0",
        ok,
        TASKS.len(),
        total_ms,
        total_ms / TASKS.len() as u128,
        ctx,
        est,
        d.outcome
    );
    assert_eq!(d.outcome, Outcome::ApprovalHold);
}
