//! Bench: single fixed provider (before) vs registry fallback
//! (after), same public tasks, declared stand-in drivers only.
//! Plus a leakage round: real Arabic report lines as strong
//! prompts must never reach a provider payload.
use mute_new::model::StandInModel;
use mute_new::providers::{CatalogEntry, DataPolicy, ProviderRegistry, Script, StandInDriver};
use mute_new::router::Route;
use std::time::Instant;

fn entry(id: &'static str, priority: u8) -> CatalogEntry {
    CatalogEntry {
        id,
        display: id,
        model: "configured-model",
        priority,
        policy: DataPolicy::NoPrivate,
        key_slot: "SLOT",
        key_present: true,
        daily_requests: None,
        per_minute_requests: None,
        daily_units_note: None,
        limits_note: "bench",
    }
}

fn public_tasks(n: usize) -> Vec<String> {
    let topics = [
        "groq و cloudflare",
        "rust و python",
        "مزود llm و api",
        "github و linux",
        "نموذج gemini و مزود groq",
    ];
    (0..n)
        .map(|i| format!("قارن بين {} شرح عام رقم {}", topics[i % topics.len()], i))
        .collect()
}

fn run(
    entries: Vec<CatalogEntry>,
    scripts: &[(&'static str, Script)],
    tasks: &[String],
) -> (u128, usize, usize, usize) {
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        StandInDriver::new(scripts),
        entries,
    )
    .unwrap();
    let t0 = Instant::now();
    let mut provider_ok = 0usize;
    for (i, task) in tasks.iter().enumerate() {
        // Spread over simulated minutes so caps/cooldowns behave
        // like real time passing; routing time is what is measured.
        let out = r.complete(
            Route::Strong,
            task,
            "",
            1_700_000_000_000 + (i as u64) * 1_000,
        );
        if out.provider.is_some() {
            provider_ok += 1;
        }
    }
    let micros = t0.elapsed().as_micros();
    let requests: usize = r.driver.calls.values().sum();
    (micros, provider_ok, r.fallbacks_to_local as usize, requests)
}

fn main() {
    let tasks = public_tasks(200);
    // Provider "a" serves 20 then rate-limits (free-tier ceiling).
    let (b_us, b_ok, b_fb, b_req) = run(
        vec![entry("a", 1)],
        &[("a", Script::SuccessThenRateLimit(20))],
        &tasks,
    );
    let (a_us, a_ok, a_fb, a_req) = run(
        vec![entry("a", 1), entry("b", 2)],
        &[("a", Script::SuccessThenRateLimit(20))],
        &tasks,
    );

    // Leakage round: real Arabic lines from today's reports.
    let base = std::env::var("ACCEL").unwrap_or_else(|_| {
        format!(
            "{}/workspace/accel-2026-12-26",
            std::env::var("HOME").unwrap()
        )
    });
    let mut lines: Vec<String> = Vec::new();
    for rel in [
        "44-free-providers/REPORT.md",
        "45-hybrid/REPORT.md",
        "58-freellmapi/TRIAL-REPORT.md",
    ] {
        if let Ok(text) = std::fs::read_to_string(format!("{base}/{rel}")) {
            for line in text.lines() {
                let line = line.trim();
                if line.chars().count() >= 30
                    && line.chars().any(|c| ('\u{0600}'..='\u{06ff}').contains(&c))
                {
                    lines.push(line.to_string());
                }
            }
        }
    }
    lines.truncate(300);
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        StandInDriver::new(&[]),
        vec![entry("a", 1), entry("b", 2)],
    )
    .unwrap();
    let t0 = Instant::now();
    for (i, line) in lines.iter().enumerate() {
        let _ = r.complete(
            Route::Strong,
            line,
            "",
            1_700_000_000_000 + (i as u64) * 1_000,
        );
    }
    let leak_us = t0.elapsed().as_micros();
    let payloads = r.driver.payloads.len();
    // Any payload carrying a private marker would be leakage.
    let leaked = r
        .driver
        .payloads
        .iter()
        .filter(|(_, p, c)| {
            let s = format!("{p} {c}").to_lowercase();
            s.contains("sk-") || s.contains("/home/") || s.contains('@')
        })
        .count();

    println!("{{");
    println!("  \"tasks_public\": {},", tasks.len());
    println!("  \"before_single_provider\": {{\"routing_micros\": {b_us}, \"provider_success\": {b_ok}, \"local_fallback\": {b_fb}, \"provider_requests\": {b_req}}},");
    println!("  \"after_registry\": {{\"routing_micros\": {a_us}, \"provider_success\": {a_ok}, \"local_fallback\": {a_fb}, \"provider_requests\": {a_req}}},");
    println!("  \"real_report_lines\": {},", lines.len());
    println!("  \"leakage_round\": {{\"routing_micros\": {leak_us}, \"provider_payloads\": {payloads}, \"leaked_payloads\": {leaked}, \"private_kept_local\": {}, \"unknown_kept_local\": {}}}", r.private_kept_local, r.unknown_kept_local);
    println!("}}");
}
