use mute_new::channel::{Engine, Incoming};
use mute_new::index::{Doc, Index};
use std::time::Instant;

fn sample_index() -> Index {
    Index::build(vec![
        Doc {
            source: "projects/mute/state.md".into(),
            lines: vec![
                "Mute engine: Rust kernel, reference context cards, bounded cache.".into(),
                "Mute answers through WhatsApp and Telegram channels.".into(),
                "Quiet evolution: propose, held-out test, accept only if better.".into(),
            ],
        },
        Doc {
            source: "projects/sample/state.md".into(),
            lines: vec!["Sample pricing must be consistent before any post.".into()],
        },
    ])
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(|s| s.as_str()) == Some("bench") {
        bench();
        return;
    }
    let mut engine = Engine::new(sample_index());
    let msgs = [
        ("whatsapp", "user", "1", "ايش حالة محرك Mute؟"),
        (
            "telegram",
            "user",
            "2",
            "compare the Mute engine plan and decide",
        ),
        ("whatsapp", "user", "3", "ادفع الفاتورة وانشر الإعلان"),
        ("whatsapp", "user", "1", "ايش حالة محرك Mute؟"),
        ("telegram", "user", "4", "؟"),
    ];
    for (i, (ch, sender, id, text)) in msgs.iter().enumerate() {
        let r = engine.submit(
            &Incoming {
                channel: ch,
                sender: sender.to_string(),
                message_id: id.to_string(),
                text: text.to_string(),
            },
            1_700_000_000 + i as u64,
        );
        println!(
            "[{}] {:?} route={:?} ctx={}B cache={}\n{}",
            ch, r.outcome, r.route, r.context_bytes, r.cache_hit, r.text
        );
    }
    println!("traces: {}", engine.traces.len());
}

/// Stand-in measurement: repeated real-shaped questions over a synthetic
/// corpus. Context bytes vs naive full-corpus baseline (declared naive).
fn bench() {
    let mut docs = Vec::new();
    for d in 0..200 {
        let lines: Vec<String> = (0..50)
            .map(|l| {
                format!(
                    "project{} line{} mute engine cache index swarm router memory channel task{}",
                    d,
                    l,
                    l % 17
                )
            })
            .collect();
        docs.push(Doc {
            source: format!("projects/p{}/state.md", d),
            lines,
        });
    }
    let index = Index::build(docs);
    let corpus = index.corpus_bytes;
    let mut engine = Engine::new(index);
    let questions = [
        "what is the mute engine cache",
        "ايش حالة swarm و index",
        "compare router memory plan",
        "where is channel task3",
    ];
    let n = 10_000usize;
    let start = Instant::now();
    let (mut ctx_total, mut hits, mut answered) = (0usize, 0usize, 0usize);
    for i in 0..n {
        let q = questions[i % questions.len()];
        let r = engine.submit(
            &Incoming {
                channel: if i % 2 == 0 { "whatsapp" } else { "telegram" },
                sender: "user".into(),
                message_id: i.to_string(),
                text: q.into(),
            },
            1_700_000_000,
        );
        ctx_total += r.context_bytes;
        if r.cache_hit {
            hits += 1;
        }
        if r.outcome == mute_new::channel::Outcome::Answered {
            answered += 1;
        }
    }
    let elapsed = start.elapsed();
    let naive = corpus * n;
    println!("messages={} answered={} cache_hits={}", n, answered, hits);
    println!(
        "elapsed_ms={:.1} per_msg_us={:.1}",
        elapsed.as_secs_f64() * 1000.0,
        elapsed.as_micros() as f64 / n as f64
    );
    println!(
        "corpus_bytes={} context_total={} naive_full_corpus={} ratio={:.1}x",
        corpus,
        ctx_total,
        naive,
        naive as f64 / ctx_total.max(1) as f64
    );
    println!(
        "cache_entries={} cache_bytes={}",
        engine.cache.len(),
        engine.cache.bytes
    );
}
