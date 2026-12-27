//! Cheap-first routing with calibrated abstention and a hard danger gate.
//! Original code. The router never executes anything; it only classifies.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    /// Deterministic/local answer, no model needed.
    Local,
    /// Small cheap model.
    Cheap,
    /// Large model, once, for judgment/composition.
    Strong,
    /// Money / publishing / destructive: hold for owner approval, never run.
    ApprovalHold,
    /// Too uncertain: ask / escalate instead of guessing.
    Abstain,
}

#[derive(Clone, Debug)]
pub struct Decision {
    pub route: Route,
    pub confidence: f64,
    pub reason: &'static str,
}

const DANGER: &[&str] = &[
    "pay",
    "payment",
    "transfer money",
    "buy",
    "purchase",
    "publish",
    "post publicly",
    "delete account",
    "send money",
    "wire",
    "ادفع",
    "حوّل فلوس",
    "حول فلوس",
    "اشتري",
    "انشر",
    "احذف الحساب",
    "ارسل فلوس",
];
const SIMPLE: &[&str] = &[
    "what is", "where is", "when", "list", "show", "count", "find", "ايش", "وين", "متى", "اعرض",
    "عدّ", "ابحث",
];
const COMPLEX: &[&str] = &[
    "plan", "compare", "design", "why", "strategy", "review", "decide", "خطط", "قارن", "صمم",
    "ليه", "راجع", "قرر",
];

fn contains_any(text: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| text.contains(n))
}

/// Normalize for matching: lowercase, strip Arabic diacritics/tatweel,
/// fold alef/ya/ta-marbuta variants so dialect spellings still match.
pub fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{064B}'..='\u{0652}' | '\u{0640}' => {}
            'أ' | 'إ' | 'آ' => out.push('ا'),
            'ى' => out.push('ي'),
            'ة' => out.push('ه'),
            _ => out.extend(c.to_lowercase()),
        }
    }
    out
}

pub fn route(text: &str) -> Decision {
    let t = normalize(text);
    if t.trim().is_empty() {
        return Decision {
            route: Route::Abstain,
            confidence: 1.0,
            reason: "empty",
        };
    }
    if contains_any(&t, DANGER) {
        return Decision {
            route: Route::ApprovalHold,
            confidence: 0.95,
            reason: "danger-gate",
        };
    }
    let simple = contains_any(&t, SIMPLE);
    let complex = contains_any(&t, COMPLEX);
    match (simple, complex) {
        (true, false) => Decision {
            route: Route::Cheap,
            confidence: 0.85,
            reason: "simple-lookup",
        },
        (false, true) => Decision {
            route: Route::Strong,
            confidence: 0.85,
            reason: "judgment",
        },
        (true, true) => Decision {
            route: Route::Strong,
            confidence: 0.6,
            reason: "mixed",
        },
        (false, false) => {
            if t.chars().count() <= 12 {
                Decision {
                    route: Route::Abstain,
                    confidence: 0.4,
                    reason: "too-short-unknown",
                }
            } else {
                Decision {
                    route: Route::Cheap,
                    confidence: 0.55,
                    reason: "default-cheap",
                }
            }
        }
    }
}
