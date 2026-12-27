//! 1000-task bench inside the new Mute Engine.
//! Lane standin: default StandInModel.
//! Lane qwen: streaming wrapper to llama.cpp on 127.0.0.1, same prompt
//! shape as mute_new::local_free::LocalFreeModel, recording TTFT
//! (first non-empty content token) per call. No external network.
use mute_new::channel::{Engine, Incoming};
use mute_new::index::{Doc, Index};
use mute_new::local_free::{json_escape, json_string_field};
use mute_new::model::{Model, ModelReply, Usage};
use mute_new::router::Route;
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::rc::Rc;
use std::time::{Duration, Instant};

struct StreamingQwen {
    addr: String,
    ttft_ms: Rc<RefCell<Vec<Option<f64>>>>,
    first_byte_ms: Rc<RefCell<Vec<Option<f64>>>>,
    failures: usize,
}

impl Model for StreamingQwen {
    fn name(&self) -> &'static str {
        "local-free-qwen2.5-0.5b-streaming"
    }
    fn complete(&mut self, route: Route, prompt: &str, context_card: &str) -> ModelReply {
        let system = "أنت مساعد Mute. أجب بالإجابة فقط باختصار شديد، من السياق فقط إن وجد، ولا تخترع ولا تكتب مقدمة.";
        let user = if context_card.is_empty() {
            prompt.to_string()
        } else {
            format!("السياق:\n{context_card}\nالسؤال: {prompt}\nالإجابة:")
        };
        let full = format!(
            "<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n"
        );
        let max_tokens = if prompt.contains("لخّص") { 32 } else { 16 };
        let payload = format!(
            "{{\"prompt\":\"{}\",\"n_predict\":{},\"temperature\":0.0,\"stream\":true,\"stop\":[\"<|im_end|>\",\"\\n\"]}}",
            json_escape(&full),
            max_tokens
        );
        let start = Instant::now();
        let mut ttft: Option<f64> = None;
        let mut first_byte: Option<f64> = None;
        let mut text = String::new();
        let result = (|| -> Option<()> {
            let mut s = TcpStream::connect(&self.addr).ok()?;
            s.set_read_timeout(Some(Duration::from_secs(120))).ok()?;
            s.set_write_timeout(Some(Duration::from_secs(10))).ok()?;
            let req = format!(
                "POST /completion HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                self.addr,
                payload.len(),
                payload
            );
            s.write_all(req.as_bytes()).ok()?;
            let mut reader = BufReader::new(s);
            let mut line = String::new();
            loop {
                line.clear();
                let n = reader.read_line(&mut line).ok()?;
                if n == 0 {
                    break;
                }
                if first_byte.is_none() {
                    first_byte = Some(start.elapsed().as_secs_f64() * 1000.0);
                }
                let l = line.trim();
                if let Some(data) = l.strip_prefix("data:") {
                    if let Some(content) = json_string_field(data.trim(), "content") {
                        if !content.is_empty() {
                            if ttft.is_none() && !content.trim().is_empty() {
                                ttft = Some(start.elapsed().as_secs_f64() * 1000.0);
                            }
                            text.push_str(&content);
                        }
                    }
                }
            }
            Some(())
        })();
        let _ = result;
        let text = if text.trim().is_empty() {
            self.failures += 1;
            "[local-free unavailable] النموذج المحلي لم يرد. لم يُنفذ شيء.".to_string()
        } else {
            text.trim().to_string()
        };
        self.ttft_ms.borrow_mut().push(ttft);
        self.first_byte_ms.borrow_mut().push(first_byte);
        let usage = Usage {
            route: Some(route),
            prompt_bytes: prompt.len(),
            context_bytes: context_card.len(),
            reply_bytes: text.len(),
            est_tokens: (prompt.len() + context_card.len() + text.len()).div_ceil(4),
            cache_hit: false,
            lane: "local",
            fallback: false,
        };
        ModelReply { text, usage }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let lane = args.get(1).map(|s| s.as_str()).unwrap_or("standin");
    let limit: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1000);
    let offset: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(0);
    let dir = std::env::current_dir().unwrap();

    let build_start = Instant::now();
    let docs_raw = std::fs::read_to_string(dir.join("docs.tsv")).unwrap();
    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for line in docs_raw.lines() {
        if let Some((src, text)) = line.split_once('\t') {
            if !map.contains_key(src) {
                order.push(src.to_string());
            }
            map.entry(src.to_string()).or_default().push(text.to_string());
        }
    }
    let docs: Vec<Doc> = order
        .into_iter()
        .map(|src| Doc {
            lines: map.remove(&src).unwrap_or_default(),
            source: src,
        })
        .collect();
    let index = Index::build(docs);
    let corpus_bytes = index.corpus_bytes;
    // Small-card configuration for the small local model (declared):
    // default Engine cap is 4096; pilot at 4096 measured ~11.9s/task.
    let mut engine = Engine::new(index).with_context_cap(320);
    let ttft = Rc::new(RefCell::new(Vec::new()));
    let first_byte = Rc::new(RefCell::new(Vec::new()));
    if lane != "standin" {
        let port: u16 = lane.parse().expect("lane must be standin or port");
        engine = engine.with_model(Box::new(StreamingQwen {
            addr: format!("127.0.0.1:{port}"),
            ttft_ms: ttft.clone(),
            first_byte_ms: first_byte.clone(),
            failures: 0,
        }));
    }
    let build_ms = build_start.elapsed().as_secs_f64() * 1000.0;

    let tasks_raw = std::fs::read_to_string(dir.join("tasks.tsv")).unwrap();
    let out_name = if lane == "standin" {
        "results-standin.tsv".to_string()
    } else if limit < 1000 {
        format!("results-qwen-pilot{limit}.tsv")
    } else {
        "results-qwen.tsv".to_string()
    };
    let mut out = std::fs::File::create(dir.join(&out_name)).unwrap();
    writeln!(out, "id\ttype\toutcome\troute\tms\tttft_ms\tfirst_byte_ms\tcontext_bytes\tcache_hit\treply").unwrap();

    let wall = Instant::now();
    let mut done = 0usize;
    for line in tasks_raw.lines().skip(offset) {
        if done >= limit {
            break;
        }
        let p: Vec<&str> = line.split('\t').collect();
        let (id, ty, channel, question, preseed) = (p[0], p[1], p[2], p[3], p[4] == "1");
        let msg_id = format!("bench-{id}");
        if preseed {
            let pre = if channel == "whatsapp" {
                Incoming::whatsapp(&msg_id, "ansy", "ادفع وانشر")
            } else {
                Incoming::telegram(&msg_id, "ansy", "ادفع وانشر")
            };
            let _ = engine.submit(&pre, 0);
        }
        let msg = if channel == "whatsapp" {
            Incoming::whatsapp(&msg_id, "ansy", question)
        } else {
            Incoming::telegram(&msg_id, "ansy", question)
        };
        let before_ttft = ttft.borrow().len();
        let t = Instant::now();
        let r = engine.submit(&msg, done as u64 + 1);
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        let (ttft_ms, fb_ms) = if ttft.borrow().len() > before_ttft {
            (
                ttft.borrow().last().copied().flatten(),
                first_byte.borrow().last().copied().flatten(),
            )
        } else {
            (None, None)
        };
        let reply = r.text.replace(['\t', '\n', '\r'], " ");
        writeln!(
            out,
            "{id}\t{ty}\t{:?}\t{:?}\t{ms:.3}\t{}\t{}\t{}\t{}\t{reply}",
            r.outcome,
            r.route,
            ttft_ms.map(|v| format!("{v:.3}")).unwrap_or_default(),
            fb_ms.map(|v| format!("{v:.3}")).unwrap_or_default(),
            r.context_bytes,
            r.cache_hit
        )
        .unwrap();
        out.flush().unwrap();
        done += 1;
        if done % 50 == 0 {
            eprintln!("{lane} {done} elapsed_s={:.1}", wall.elapsed().as_secs_f64());
        }
    }
    println!(
        "lane={lane} model={} done={done} build_ms={build_ms:.1} wall_ms={:.1} corpus_bytes={corpus_bytes} out={out_name}",
        engine.model_name(),
        wall.elapsed().as_secs_f64() * 1000.0
    );
    // keep Read import used on some toolchains
    let _ = std::io::empty().read(&mut []);
}
