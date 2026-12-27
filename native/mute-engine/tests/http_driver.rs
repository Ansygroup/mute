//! HTTP driver tests against a localhost mock only. No real
//! provider network, no real keys: every key below is a declared
//! fake test value in a unique env slot.

use mute_engine::http_driver::{
    parse_endpoint, parse_http_date_epoch, parse_retry_after_ms, CurlTransport, HttpDriver, Scheme,
};
use mute_engine::model::StandInModel;
use mute_engine::providers::{CatalogEntry, DataPolicy, ProviderRegistry};
use mute_engine::router::Route;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PUBLIC: &str = "قارن بين مزود groq و cloudflare شرح عام";
const NOW: u64 = 1_700_000_000_000;

struct MockResp {
    raw: String,
    delay_ms: u64,
}

fn resp(status: &str, headers: &str, body: &str) -> MockResp {
    MockResp {
        raw: format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ),
        delay_ms: 0,
    }
}

fn ok_json(model: &str, content: &str, usage: Option<(u64, u64)>) -> MockResp {
    let usage = match usage {
        Some((p, c)) => format!(
            ",\"usage\":{{\"prompt_tokens\":{p},\"completion_tokens\":{c},\"total_tokens\":{}}}",
            p + c
        ),
        None => String::new(),
    };
    resp(
        "200 OK",
        "",
        &format!(
            "{{\"model\":\"{model}\",\"choices\":[{{\"message\":{{\"role\":\"assistant\",\"content\":\"{content}\"}}}}]{usage}}}"
        ),
    )
}

/// Localhost mock: serves the scripted responses in order, records
/// every raw request. Returns (port, recorded requests).
fn mock(responses: Vec<MockResp>) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let recorded = Arc::new(Mutex::new(Vec::new()));
    let sink = recorded.clone();
    std::thread::spawn(move || {
        for scripted in responses {
            let (mut stream, _) = match listener.accept() {
                Ok(pair) => pair,
                Err(_) => return,
            };
            // One thread per connection so a slow scripted response
            // does not block the next provider's request.
            let sink = sink.clone();
            std::thread::spawn(move || {
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut raw: Vec<u8> = Vec::new();
                let mut buf = [0u8; 4096];
                // Read head, then exactly Content-Length body bytes.
                let mut body_needed: Option<usize> = None;
                loop {
                    match stream.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            raw.extend_from_slice(&buf[..n]);
                            let text = String::from_utf8_lossy(&raw).to_string();
                            if body_needed.is_none() {
                                if let Some(head_end) = text.find("\r\n\r\n") {
                                    let len = text[..head_end]
                                        .lines()
                                        .find_map(|l| {
                                            l.to_ascii_lowercase()
                                                .strip_prefix("content-length:")
                                                .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                                        })
                                        .unwrap_or(0);
                                    body_needed = Some(head_end + 4 + len);
                                }
                            }
                            if let Some(total) = body_needed {
                                if raw.len() >= total {
                                    break;
                                }
                            }
                        }
                        Err(_) => break,
                    }
                }
                sink.lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&raw).to_string());
                if scripted.delay_ms > 0 {
                    std::thread::sleep(Duration::from_millis(scripted.delay_ms));
                }
                let _ = stream.write_all(scripted.raw.as_bytes());
                let _ = stream.flush();
            });
        }
    });
    (port, recorded)
}

fn entry(id: &'static str, priority: u8, key_slot: &'static str) -> CatalogEntry {
    CatalogEntry {
        id,
        display: id,
        model: "configured-model",
        priority,
        policy: DataPolicy::NoPrivate,
        key_slot,
        key_present: true,
        daily_requests: None,
        per_minute_requests: None,
        daily_units_note: None,
        limits_note: "test",
    }
}

#[test]
fn success_names_actual_model_and_counts_actual_usage() {
    std::env::set_var("MUTE_TEST_SLOT_SUCCESS", "test-key-not-real");
    let (port, recorded) = mock(vec![ok_json("actual-model-x", "جواب عام", Some((11, 7)))]);
    let mut driver = HttpDriver::new();
    driver
        .set_endpoint(
            "groq",
            &format!("http://127.0.0.1:{port}/v1/chat/completions"),
        )
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("groq", 1, "MUTE_TEST_SLOT_SUCCESS")],
    )
    .unwrap();
    let card = "سطر سياق عام\n".repeat(200); // > context cap
    let out = r.complete(Route::Strong, PUBLIC, &card, NOW);
    assert_eq!(out.provider, Some("groq"));
    assert_eq!(out.actual_model.as_deref(), Some("actual-model-x"));
    assert_eq!(out.reply.text, "جواب عام");
    let usage = r.usage("groq").unwrap();
    assert_eq!((usage.requests, usage.successes), (1, 1));
    assert_eq!(usage.prompt_tokens_actual, 11);
    assert_eq!(usage.completion_tokens_actual, 7);
    assert_eq!(
        usage.est_tokens, 0,
        "actual usage must not mix with estimates"
    );
    let requests = recorded.lock().unwrap();
    assert_eq!(requests.len(), 1);
    assert!(requests[0].contains("Authorization: Bearer test-key-not-real"));
    assert!(requests[0].contains("\"model\":\"configured-model\""));
    assert!(requests[0].contains("سطر سياق عام"));
    assert!(
        requests[0].len() < 4096,
        "context card must stay capped, request was {} bytes",
        requests[0].len()
    );
}

#[test]
fn rate_limit_retry_after_falls_through_and_cooldown_blocks_rehit() {
    std::env::set_var("MUTE_TEST_SLOT_429_A", "test-key-not-real");
    std::env::set_var("MUTE_TEST_SLOT_429_B", "test-key-not-real");
    let (port, recorded) = mock(vec![
        resp("429 Too Many Requests", "Retry-After: 120\r\n", "{}"),
        ok_json("b-model", "من الثاني", Some((3, 2))),
        ok_json("b-model", "من الثاني مجددا", Some((3, 2))),
    ]);
    let mut driver = HttpDriver::new();
    driver
        .set_endpoint("a", &format!("http://127.0.0.1:{port}/a"))
        .unwrap();
    driver
        .set_endpoint("b", &format!("http://127.0.0.1:{port}/b"))
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![
            entry("a", 1, "MUTE_TEST_SLOT_429_A"),
            entry("b", 2, "MUTE_TEST_SLOT_429_B"),
        ],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("b"));
    assert_eq!(out.attempts[0].outcome, "rate_limited");
    assert_eq!(r.usage("a").unwrap().cooldown_until_ms, NOW + 120_000);
    // Inside the Retry-After cooldown, "a" must not be hit again.
    let out2 = r.complete(Route::Strong, PUBLIC, "", NOW + 60_000);
    assert_eq!(out2.provider, Some("b"));
    assert_eq!(out2.attempts[0].outcome, "cooldown");
    let requests = recorded.lock().unwrap();
    assert_eq!(
        requests.iter().filter(|q| q.contains("POST /a ")).count(),
        1
    );
    assert_eq!(
        requests.iter().filter(|q| q.contains("POST /b ")).count(),
        2
    );
}

#[test]
fn timeout_falls_through_to_next_provider() {
    std::env::set_var("MUTE_TEST_SLOT_TIMEOUT_A", "test-key-not-real");
    std::env::set_var("MUTE_TEST_SLOT_TIMEOUT_B", "test-key-not-real");
    let mut slow = ok_json("slow-model", "متأخر", None);
    slow.delay_ms = 2_000;
    let (port, _recorded) = mock(vec![slow, ok_json("b-model", "سريع", Some((1, 1)))]);
    let mut driver = HttpDriver::new();
    driver.total_timeout = Duration::from_millis(300);
    driver
        .set_endpoint("a", &format!("http://127.0.0.1:{port}/a"))
        .unwrap();
    driver
        .set_endpoint("b", &format!("http://127.0.0.1:{port}/b"))
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![
            entry("a", 1, "MUTE_TEST_SLOT_TIMEOUT_A"),
            entry("b", 2, "MUTE_TEST_SLOT_TIMEOUT_B"),
        ],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("b"));
    assert_eq!(out.attempts[0].outcome, "timeout");
    assert_eq!(r.usage("a").unwrap().timeouts, 1);
}

#[test]
fn server_error_and_malformed_body_fall_through() {
    std::env::set_var("MUTE_TEST_SLOT_ERR_A", "test-key-not-real");
    std::env::set_var("MUTE_TEST_SLOT_ERR_B", "test-key-not-real");
    std::env::set_var("MUTE_TEST_SLOT_ERR_C", "test-key-not-real");
    let (port, _recorded) = mock(vec![
        resp("500 Internal Server Error", "", "{}"),
        resp("200 OK", "", "not json"),
        ok_json("c-model", "الثالث", Some((2, 2))),
    ]);
    let mut driver = HttpDriver::new();
    for id in ["a", "b", "c"] {
        driver
            .set_endpoint(id, &format!("http://127.0.0.1:{port}/{id}"))
            .unwrap();
    }
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![
            entry("a", 1, "MUTE_TEST_SLOT_ERR_A"),
            entry("b", 2, "MUTE_TEST_SLOT_ERR_B"),
            entry("c", 3, "MUTE_TEST_SLOT_ERR_C"),
        ],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("c"));
    assert_eq!(out.attempts[0].outcome, "failed");
    assert_eq!(out.attempts[1].outcome, "failed");
}

#[test]
fn chunked_response_and_missing_usage_uses_labelled_estimate() {
    std::env::set_var("MUTE_TEST_SLOT_CHUNKED", "test-key-not-real");
    let body = "{\"model\":\"chunked-model\",\"choices\":[{\"message\":{\"content\":\"مجزأ\"}}]}";
    let raw = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{}\r\n0\r\n\r\n",
        body.len(),
        body
    );
    let (port, _recorded) = mock(vec![MockResp { raw, delay_ms: 0 }]);
    let mut driver = HttpDriver::new();
    driver
        .set_endpoint(
            "groq",
            &format!("http://127.0.0.1:{port}/v1/chat/completions"),
        )
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("groq", 1, "MUTE_TEST_SLOT_CHUNKED")],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("groq"));
    assert_eq!(out.reply.text, "مجزأ");
    let usage = r.usage("groq").unwrap();
    assert_eq!(usage.prompt_tokens_actual, 0);
    assert!(
        usage.est_tokens > 0,
        "missing usage stays a labelled estimate"
    );
}

#[test]
fn missing_key_value_fails_closed_to_local_without_network() {
    std::env::remove_var("MUTE_TEST_SLOT_ABSENT");
    let (port, recorded) = mock(vec![]);
    let mut driver = HttpDriver::new();
    driver
        .set_endpoint(
            "groq",
            &format!("http://127.0.0.1:{port}/v1/chat/completions"),
        )
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("groq", 1, "MUTE_TEST_SLOT_ABSENT")],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, None);
    assert_eq!(out.reply.usage.lane, "local-fallback");
    assert_eq!(out.provider_error, Some("all_providers_unavailable"));
    assert!(recorded.lock().unwrap().is_empty());
}

#[test]
fn private_unknown_simple_never_reach_http() {
    std::env::set_var("MUTE_TEST_SLOT_PRIVACY", "test-key-not-real");
    let (port, recorded) = mock(vec![]);
    let mut driver = HttpDriver::new();
    driver
        .set_endpoint(
            "groq",
            &format!("http://127.0.0.1:{port}/v1/chat/completions"),
        )
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("groq", 1, "MUTE_TEST_SLOT_PRIVACY")],
    )
    .unwrap();
    let private = r.complete(
        Route::Strong,
        "قارن بين مزود groq شرح عام، مفتاح حسابي sk-synthetic",
        "بريدي test@example.com",
        NOW,
    );
    assert_eq!(private.provider, None);
    let unknown = r.complete(Route::Strong, "وش رايك في ذا الشي", "", NOW);
    assert_eq!(unknown.provider, None);
    let simple = r.complete(Route::Cheap, PUBLIC, "", NOW);
    assert_eq!(simple.provider, None);
    assert!(
        recorded.lock().unwrap().is_empty(),
        "no HTTP request may leave for private/unknown/simple work"
    );
}

#[test]
fn endpoint_validation_refuses_clear_text_and_tricks() {
    assert_eq!(
        parse_endpoint("http://api.groq.com/v1/chat/completions").unwrap_err(),
        "plain_http_non_loopback_refused"
    );
    assert!(parse_endpoint("http://127.0.0.1:8080/v1").is_ok());
    assert!(parse_endpoint("http://localhost/v1").is_ok());
    let https = parse_endpoint("https://api.groq.com/openai/v1/chat/completions").unwrap();
    assert_eq!(https.scheme, Scheme::Https);
    assert_eq!(https.port, 443);
    assert_eq!(
        parse_endpoint("https://user:pass@api.groq.com/v1").unwrap_err(),
        "endpoint_authority_refused"
    );
    assert_eq!(
        parse_endpoint("ftp://127.0.0.1/v1").unwrap_err(),
        "endpoint_scheme_refused"
    );
    assert!(parse_endpoint("https://api.groq.com/v1#frag").is_err());
}

#[test]
fn duplicate_endpoint_config_refused_and_cloudflare_unconfigured_fails_closed() {
    std::env::set_var("MUTE_TEST_SLOT_CF", "test-key-not-real");
    let mut driver = HttpDriver::new();
    // groq already has a configured default endpoint.
    assert_eq!(
        driver
            .add_endpoint("groq", "https://api.groq.com/openai/v1/chat/completions")
            .unwrap_err(),
        "duplicate_provider_config"
    );
    assert!(driver.endpoint("cloudflare-workers-ai").is_none());
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("cloudflare-workers-ai", 1, "MUTE_TEST_SLOT_CF")],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, None);
    assert_eq!(out.attempts[0].outcome, "failed");
    assert_eq!(out.provider_error, Some("all_providers_unavailable"));
}

#[test]
fn retry_after_seconds_and_http_date() {
    assert_eq!(parse_retry_after_ms("120", 1_000), Some(120_000));
    assert_eq!(parse_retry_after_ms("999999", 0), Some(86_400_000));
    assert_eq!(parse_retry_after_ms("soon", 0), None);
    // Known epoch: Wed, 21 Oct 2015 07:28:00 GMT = 1445412480.
    assert_eq!(
        parse_http_date_epoch("Wed, 21 Oct 2015 07:28:00 GMT"),
        Some(1_445_412_480)
    );
    assert_eq!(
        parse_retry_after_ms("Wed, 21 Oct 2015 07:28:00 GMT", 1_445_412_480 - 90),
        Some(90_000)
    );
    assert_eq!(
        parse_retry_after_ms("Wed, 21 Oct 2015 07:28:00 GMT", 1_445_412_480 + 5),
        Some(0)
    );
}

#[test]
fn curl_transport_against_localhost_mock() {
    // HTTPS in production rides this transport; here it is proven
    // against the loopback mock only. Skips cleanly without curl.
    let curl_ok = std::process::Command::new("curl")
        .arg("--version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !curl_ok {
        return;
    }
    std::env::set_var("MUTE_TEST_SLOT_CURL", "test-key-not-real");
    let (port, recorded) = mock(vec![ok_json("curl-model", "عبر curl", Some((5, 4)))]);
    let mut driver = HttpDriver::with_transport(CurlTransport::default()).unwrap();
    driver
        .set_endpoint(
            "groq",
            &format!("http://127.0.0.1:{port}/v1/chat/completions"),
        )
        .unwrap();
    let mut r = ProviderRegistry::new(
        StandInModel::default(),
        driver,
        vec![entry("groq", 1, "MUTE_TEST_SLOT_CURL")],
    )
    .unwrap();
    let out = r.complete(Route::Strong, PUBLIC, "", NOW);
    assert_eq!(out.provider, Some("groq"));
    assert_eq!(out.actual_model.as_deref(), Some("curl-model"));
    assert_eq!(r.usage("groq").unwrap().prompt_tokens_actual, 5);
    let requests = recorded.lock().unwrap();
    assert_eq!(requests.len(), 1);
    assert!(requests[0].contains("Authorization: Bearer test-key-not-real"));
}
