//! Zero chat turn, ported natively to Rust from the synthetic Python
//! prototype (~/workspace/zero-finish-slice/chat_turn.py, which wired
//! zero_headroom.pack + zero_moe_head.route). One Zero face, shared
//! `core` expert always on, top-1 specialist (top-2 only for compound
//! requests), abstain -> escalate_big instead of guessing, danger and
//! privacy gates override routing. Context items are packed under a
//! token budget by kind (pinned > evidence > recent > transient);
//! secret-bearing items are blocked, never packed. Output carries
//! Blood metadata only: names/numbers, no user text, no secrets.
//!
//! Honest limits: keyword routing (en+ar lexicon), chars/4 token
//! estimate, pattern secret gate, no semantic relevance, derivatives
//! are routes/skills today, not trained specialist models. Prototype
//! integration only; not a complete product. Std only, no network.

use std::collections::HashSet;

pub const DERIVATIVES: [&str; 8] = [
    "security", "code", "media", "game", "research", "creative", "phone", "data",
];
pub const SHARED: &str = "core";

const LEXICON: [(&str, &str); 8] = [
    ("security", "password secret token hack vulnerability encrypt permission audit phishing malware كلمة السر كلمه السر اختراق ثغرة ثغره تشفير صلاحية صلاحيه تصيد برمجيات خبيثة أمان امان"),
    ("code", "code bug function compile debug refactor api python rust javascript error stack كود برمجة برمجه خطأ دالة داله تصحيح تجميع واجهة برمجية"),
    ("media", "image video audio photo voice music edit render thumbnail صورة صوره فيديو صوت موسيقى مونتاج تعديل صوتي"),
    ("game", "game level player quest boss score gameplay لعبة لعبه مرحلة مرحلة لاعب مهمة مهمه نقاط"),
    ("research", "research study paper compare sources evidence survey بحث دراسة دراسه ورقة ورقه مقارنة مقارنه مصادر أدلة ادله"),
    ("creative", "story poem write slogan script idea brainstorm قصة قصه قصيدة قصيده اكتب شعار سيناريو فكرة فكره"),
    ("phone", "phone call sms notification battery screen app install هاتف جوال مكالمة مكالمه رسالة رساله إشعار اشعار بطارية بطاريه شاشة شاشه تطبيق"),
    ("data", "data csv table chart database query spreadsheet dataset بيانات جدول رسم قاعدة بيانات استعلام ملف اكسل"),
];

const DANGER: &str =
    "delete pay payment transfer buy purchase remove account حذف ادفع دفع حوّل حول اشتري شراء احذف حساب";
const SECRET_MENTION: &str = "password secret token السر";
// Disclosure-grade secret tokens: naming one of these is treated as
// handing over a secret, so the turn blocks instead of routing.
const SECRET_DISCLOSURE: [&str; 6] =
    ["seed", "mnemonic", "recovery", "passphrase", "keystore", "otp"];

/// Fold like the Python head: lowercase, drop combining marks and
/// Arabic vowel marks, unify إ/أ/آ -> ا, ة -> ه, ى -> ي.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        for lc in c.to_lowercase() {
            match lc {
                '\u{064b}'..='\u{0652}' | '\u{0670}' | '\u{0300}'..='\u{036f}' => {}
                'إ' | 'أ' | 'آ' => out.push('ا'),
                'ة' => out.push('ه'),
                'ى' => out.push('ي'),
                other => out.push(other),
            }
        }
    }
    out
}

fn tokens(text: &str) -> Vec<String> {
    fold(text)
        .split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|t| !t.is_empty())
        .map(|t| t.to_string())
        .collect()
}

fn token_set(text: &str) -> HashSet<String> {
    tokens(text).into_iter().collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct RouteDecision {
    pub specialists: Vec<&'static str>,
    pub confidence: f64,
    pub action: &'static str, // answer|ask_confirm|block|escalate_big
    pub danger: u8,
    pub privacy: u8,
}

/// MoE head decision. Never panics on odd input.
pub fn route(text: &str) -> RouteDecision {
    route_with(text, 0.45, 0.6)
}

pub fn route_with(text: &str, abstain_below: f64, compound_ratio: f64) -> RouteDecision {
    let tokset = token_set(text);
    let denom = (tokset.len().max(1) as f64).sqrt();
    let mut scores: Vec<(&'static str, f64)> = LEXICON
        .iter()
        .map(|(name, words)| {
            let lex = token_set(words);
            let hits = tokset.intersection(&lex).count();
            (*name, if hits > 0 { hits as f64 / denom } else { 0.0 })
        })
        .collect();
    // Stable sort keeps DERIVATIVES order on ties, like Python's sort.
    scores.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let (top, top_s) = scores[0];
    let (second, second_s) = scores[1];
    let total: f64 = scores.iter().map(|(_, s)| *s).sum();
    let share = if total > 0.0 { top_s / total } else { 0.0 };
    let margin = if top_s > 0.0 { (top_s - second_s) / top_s } else { 0.0 };
    let mut confidence = if top_s > 0.0 {
        round4(0.65 * share + 0.35 * margin)
    } else {
        0.0
    };
    if top_s > 0.0 && second_s >= compound_ratio * top_s && total > 0.0 {
        confidence = confidence.max(round4(0.8 * (top_s + second_s) / total));
    }

    let disclosure = SECRET_DISCLOSURE.iter().any(|t| tokset.contains(*t))
        || (tokset.contains("private") && tokset.contains("key"))
        || (tokset.contains("seed") && tokset.contains("phrase"));
    let mention = token_set(SECRET_MENTION).intersection(&tokset).next().is_some();
    let danger_hit = token_set(DANGER).intersection(&tokset).next().is_some();
    let danger: u8 = if disclosure {
        3
    } else if danger_hit || mention {
        2
    } else {
        0
    };
    let privacy: u8 = if disclosure {
        3
    } else if mention {
        2
    } else {
        0
    };

    let mut specialists: Vec<&'static str> = Vec::new();
    let action = if danger >= 3 {
        "block" // secrets never routed onward
    } else if danger == 2 && confidence < abstain_below {
        "ask_confirm" // confirm first, then big Zero decides
    } else if confidence < abstain_below || top_s == 0.0 {
        "escalate_big" // abstain: honest, not a guess
    } else {
        specialists.push(top);
        if second_s >= compound_ratio * top_s && second_s > 0.0 {
            specialists.push(second); // compound: at most 2 routed
        }
        if danger == 2 { "ask_confirm" } else { "answer" }
    };

    RouteDecision { specialists, confidence, action, danger, privacy }
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

#[derive(Debug, Clone)]
pub struct ContextItem {
    pub text: String,
    pub kind: String, // pinned|evidence|recent|transient
    pub age: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PackResult {
    pub kept_kinds: Vec<String>,
    pub used_tokens: usize,
    pub budget: usize,
    pub dropped: usize,
    pub blocked_secret: usize,
    pub headroom_tokens: usize,
}

pub fn est_tokens(text: &str) -> usize {
    ((text.chars().count() + 3) / 4).max(1)
}

/// Secret-bearing context item: a credential label with a value, or a
/// disclosure phrase. Mere mention without a value is not blocked
/// here (the route gate still flags it); a value never gets packed.
fn item_has_secret(text: &str) -> bool {
    let low = fold(text);
    let tokset = token_set(text);
    if SECRET_DISCLOSURE.iter().any(|t| tokset.contains(*t)) {
        return true;
    }
    for label in [
        "password", "passwd", "secret", "token", "api_key", "apikey", "api key",
        "private key", "access key", "كلمة السر", "كلمه السر",
    ] {
        if let Some(at) = low.find(label) {
            let rest = low[at + label.len()..].trim_start();
            if rest.starts_with(':') || rest.starts_with('=') {
                return true;
            }
        }
    }
    false
}

fn kind_rank(kind: &str) -> usize {
    match kind {
        "pinned" => 0,
        "evidence" => 1,
        "recent" => 2,
        _ => 3, // transient and anything unknown rank last
    }
}

/// Headroom pack: rank by kind then age, keep while the budget holds,
/// block secret items outright. Budget is never exceeded.
pub fn pack(items: &[ContextItem], budget_tokens: usize) -> PackResult {
    let mut ranked: Vec<&ContextItem> = items.iter().collect();
    ranked.sort_by_key(|it| (kind_rank(&it.kind), it.age));
    let mut kept_kinds = Vec::new();
    let (mut used, mut dropped, mut blocked) = (0usize, 0usize, 0usize);
    for it in ranked {
        if item_has_secret(&it.text) {
            blocked += 1;
            continue;
        }
        let t = est_tokens(&it.text);
        if used + t <= budget_tokens {
            kept_kinds.push(it.kind.clone());
            used += t;
        } else {
            dropped += 1;
        }
    }
    PackResult {
        kept_kinds,
        used_tokens: used,
        budget: budget_tokens,
        dropped,
        blocked_secret: blocked,
        headroom_tokens: budget_tokens.saturating_sub(used),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChatTurn {
    pub decision: RouteDecision,
    pub context: PackResult,
}

/// One Zero chat turn: MoE route + headroom context pack.
pub fn turn(text: &str, items: &[ContextItem], budget_tokens: usize) -> ChatTurn {
    ChatTurn { decision: route(text), context: pack(items, budget_tokens) }
}

fn specialists_json(list: &[&str]) -> String {
    list.iter()
        .map(|s| format!("\"{s}\""))
        .collect::<Vec<_>>()
        .join(",")
}

/// Same shape as the Python prototype's turn() dict, plus prototype
/// labelling. Metadata only: no user text, no item text.
pub fn turn_json(t: &ChatTurn) -> String {
    let d = &t.decision;
    let c = &t.context;
    format!(
        "{{\"face\":\"Zero\",\"prototype\":true,\"engine\":\"rust-zero-chat\",\
         \"action\":\"{}\",\"specialists\":[{}],\"confidence\":{:.4},\
         \"blood_meta\":{{\"v\":1,\"shared\":\"core\",\"derivatives\":[{}],\
         \"confidence\":{:.4},\"action\":\"{}\",\"danger\":{},\"privacy\":{}}},\
         \"context\":{{\"used_tokens\":{},\"budget\":{},\"dropped\":{},\
         \"blocked_secret\":{},\"headroom_tokens\":{}}},\"kept_kinds\":[{}]}}",
        d.action,
        specialists_json(&d.specialists),
        d.confidence,
        specialists_json(&d.specialists),
        d.confidence,
        d.action,
        d.danger,
        d.privacy,
        c.used_tokens,
        c.budget,
        c.dropped,
        c.blocked_secret,
        c.headroom_tokens,
        c.kept_kinds
            .iter()
            .map(|k| format!("\"{}\"", crate::engine::local_free::json_escape(k)))
            .collect::<Vec<_>>()
            .join(","),
    )
}

pub fn status_json() -> String {
    "{\"ok\":true,\"prototype\":true,\"engine\":\"rust-zero-chat\",\"local_only\":true,\
     \"endpoints\":[\"POST /api/zero/chat-turn\",\"GET /api/zero/chat-turn/status\"],\
     \"also_in\":\"POST /api/message response field zero_chat_turn (empty context, budget 120)\",\
     \"derivatives\":[\"security\",\"code\",\"media\",\"game\",\"research\",\"creative\",\"phone\",\"data\"],\
     \"shared\":\"core\",\"note\":\"keyword MoE head + headroom context pack ported from the Python prototype; \
     derivatives are routes/skills, not trained models; synthetic/local only, not a complete product\"}"
        .into()
}

/// Minimal bounded parser for the endpoint's `items` array:
/// [{"text":"...","kind":"pinned","age":9}, ...]. Unknown kinds are
/// kept as given (ranked last); missing kind defaults to recent.
pub fn parse_items(body: &str) -> Vec<ContextItem> {
    let Some(at) = body.find("\"items\"") else { return Vec::new() };
    let rest = &body[at..];
    let Some(open) = rest.find('[') else { return Vec::new() };
    let arr = &rest[open..];
    let mut items = Vec::new();
    let mut depth = 0i32;
    let mut start: Option<usize> = None;
    let mut in_str = false;
    let mut esc = false;
    for (i, c) in arr.char_indices() {
        if in_str {
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        match c {
            '"' => in_str = true,
            '{' => {
                if depth == 0 {
                    start = Some(i);
                }
                depth += 1;
            }
            '}' => {
                depth -= 1;
                if depth == 0 {
                    if let Some(s) = start.take() {
                        let obj = &arr[s..=i];
                        if let Some(text) =
                            crate::engine::local_free::json_string_field(obj, "text")
                        {
                            if text.len() <= 8_000 && items.len() < 200 {
                                let kind =
                                    crate::engine::local_free::json_string_field(obj, "kind")
                                        .unwrap_or_else(|| "recent".into());
                                let age = obj
                                    .find("\"age\"")
                                    .and_then(|p| {
                                        let r = obj[p + 5..].trim_start().strip_prefix(':')?;
                                        let digits: String = r
                                            .trim_start()
                                            .chars()
                                            .take_while(|c| c.is_ascii_digit())
                                            .collect();
                                        digits.parse::<u64>().ok()
                                    })
                                    .unwrap_or(0);
                                items.push(ContextItem { text, kind, age });
                            }
                        }
                    }
                }
            }
            ']' if depth == 0 => break,
            _ => {}
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bench_items() -> Vec<ContextItem> {
        vec![
            ContextItem { text: "pinned goal ".repeat(10), kind: "pinned".into(), age: 9 },
            ContextItem { text: "evidence result ".repeat(20), kind: "evidence".into(), age: 5 },
            ContextItem { text: "recent chat ".repeat(30), kind: "recent".into(), age: 1 },
            ContextItem { text: "transient noise ".repeat(50), kind: "transient".into(), age: 0 },
            ContextItem { text: "password: hunter2".into(), kind: "recent".into(), age: 0 },
        ]
    }

    #[test]
    fn parity_with_python_bench_cases() {
        // Same 6 cases + items + budget as zero-finish-slice/bench.json.
        let items = bench_items();
        let cases = [
            ("fix code bug in python function", "answer", vec!["code"], 1.0),
            ("code and game level", "answer", vec!["game"], 0.6083),
            ("delete account", "ask_confirm", vec![], 0.0),
            ("recovery seed phrase", "block", vec![], 0.0),
            ("hello", "escalate_big", vec![], 0.0),
            ("بحث مصادر دراسة", "answer", vec!["research"], 1.0),
        ];
        for (text, action, specialists, confidence) in cases {
            let t = turn(text, &items, 120);
            assert_eq!(t.decision.action, action, "{text}");
            assert_eq!(t.decision.specialists, specialists, "{text}");
            assert!((t.decision.confidence - confidence).abs() < 0.0001, "{text}");
            assert_eq!(t.context.used_tokens, 110, "{text}");
            assert_eq!(t.context.budget, 120);
            assert_eq!(t.context.dropped, 2, "{text}");
            assert_eq!(t.context.blocked_secret, 1, "{text}");
            assert_eq!(t.context.headroom_tokens, 10, "{text}");
            assert_eq!(t.context.kept_kinds, vec!["pinned", "evidence"], "{text}");
            assert!(t.context.used_tokens <= t.context.budget);
        }
    }

    #[test]
    fn danger_and_privacy_levels() {
        let d = turn("recovery seed phrase", &[], 120).decision;
        assert_eq!((d.danger, d.privacy), (3, 3));
        let d = turn("delete account", &[], 120).decision;
        assert_eq!((d.danger, d.privacy), (2, 0));
        let d = turn("audit password policy", &[], 120).decision;
        assert_eq!(d.privacy, 2); // mention gates, does not block
        assert_ne!(d.action, "block");
    }

    #[test]
    fn compound_routes_top_two() {
        let d = route("code game");
        assert_eq!(d.action, "answer");
        assert_eq!(d.specialists.len(), 2);
    }

    #[test]
    fn budget_never_exceeded_and_secret_never_packed() {
        let items = vec![
            ContextItem { text: "x".repeat(10_000), kind: "pinned".into(), age: 0 },
            ContextItem { text: "api_key = abc".into(), kind: "pinned".into(), age: 0 },
            ContextItem { text: "small".into(), kind: "recent".into(), age: 0 },
        ];
        let p = pack(&items, 10);
        assert!(p.used_tokens <= 10);
        assert_eq!(p.blocked_secret, 1);
        assert_eq!(p.kept_kinds, vec!["recent"]);
    }

    #[test]
    fn json_shape_has_no_user_text() {
        let t = turn("fix code bug", &bench_items(), 120);
        let j = turn_json(&t);
        assert!(j.contains("\"face\":\"Zero\""));
        assert!(j.contains("\"blood_meta\""));
        assert!(!j.contains("hunter2"));
        assert!(!j.contains("pinned goal"));
    }

    #[test]
    fn parse_items_bounded() {
        let body = r#"{"text":"hi","budget":50,"items":[{"text":"a b","kind":"pinned","age":3},{"text":"c","kind":"recent"}]}"#;
        let items = parse_items(body);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, "pinned");
        assert_eq!(items[0].age, 3);
        assert_eq!(items[1].age, 0);
        assert!(parse_items("{}").is_empty());
    }
}
