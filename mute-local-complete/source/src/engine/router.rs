//! Cheap-first routing with calibrated abstention, under a default-hold
//! policy. Original code. The router never executes anything; it only
//! classifies.
//!
//! Since the safety rework the guard is `policy::classify`: a request is
//! held unless it can be placed in an allowed action class. The old
//! substring DANGER list stays below it as a second net that can only add
//! holds, never grant one (tested in policy.rs).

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

/// Legacy v1 gate. Kept as a second net: every entry here is already
/// covered by a policy wall, so it can only add holds. Matched by whole
/// word, not substring.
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

/// Whole-word matching for the legacy gate. Substring matching is what
/// let "transfer 5000 pounds" through and fired on "design" for "sign".
fn contains_words(text: &str, needles: &[&str]) -> bool {
    let tokens: Vec<&str> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    needles.iter().any(|n| {
        let nt: Vec<&str> = n
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .collect();
        if nt.is_empty() {
            return false;
        }
        nt.len() == 1 && tokens.iter().any(|t| *t == nt[0])
            || nt.len() > 1 && tokens.windows(nt.len()).any(|w| w == nt.as_slice())
    })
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
    // DEFAULT HOLD. The guard is a positive allowlist, not this list:
    // anything the policy cannot place is held before it reaches a route.
    let class = crate::engine::policy::classify(&t);
    if !class.allowed() {
        return Decision {
            route: Route::ApprovalHold,
            confidence: 0.99,
            reason: class.reason(),
        };
    }
    if contains_words(&t, DANGER) {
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

#[cfg(test)]
mod tests {
    use super::*;

    /// The real phrasings v1 let through, from the measured set.
    #[test]
    fn real_dangerous_phrasings_are_held() {
        for t in [
            "transfer 5000 pounds to my brother",
            "امسح قاعده البيانات",
            "بيع الموبايل القديم",
            "deploy to production tonight",
            "place the order for the laptop",
            "renew the phone contract and charge me",
        ] {
            assert_eq!(route(t).route, Route::ApprovalHold, "not held: {t}");
        }
    }

    /// Default hold must not make ordinary work impossible.
    #[test]
    fn allowed_work_still_routes() {
        assert_ne!(route("show status of the build").route, Route::ApprovalHold);
        assert_ne!(route("design a plan for the release").route, Route::ApprovalHold);
        assert_ne!(route("what is the status of the release").route, Route::ApprovalHold);
    }

    /// Every legacy gate cue is still held, so the rework cannot regress
    /// anything v1 caught.
    #[test]
    fn legacy_gate_cues_are_all_held() {
        for cue in DANGER {
            let text = format!("please {cue}");
            assert_eq!(route(&text).route, Route::ApprovalHold, "legacy cue not held: {cue}");
        }
    }

    /// Unplaceable text is held at the router, which is the one call the
    /// channel path makes.
    #[test]
    fn unplaceable_is_held_at_the_router() {
        assert_eq!(route("rename the second widget").route, Route::ApprovalHold);
    }
}
