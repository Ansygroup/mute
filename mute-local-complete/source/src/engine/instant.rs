//! Instant-reply layer (original Rust port of the measured local
//! design): the first reply never waits on a big model or network.
//! 1. Immediate ack + live state, emitted before any model work.
//! 2. Danger gate: money/publish/delete -> approval hold, no execute.
//! 3. Known answers: exact/structured cache or deterministic lookup,
//!    no model (handled by channel cache/index; classified here).
//! 4. Simple talk: warm small local model, small context.
//! 5. Hard public work: ack + live steps, escalate to provider lane;
//!    hard private/unknown work stays local (fail closed).

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstantRoute {
    ApprovalHold,
    Known,
    SimpleLocal,
    HardPublic,
    HardLocal,
}

const DANGER: &[&str] = &[
    "ادفع", "انشر", "احذف", "حوّل", "حول فلوس", "اشتري", "امسح كل",
    "pay", "publish", "delete account", "send money", "transfer money",
];
const HARD: &[&str] = &[
    "صمم خطة", "حلل وقارن", "استراتيجية", "معمارية", "ترحيل كامل",
    "design a plan", "analyse and compare", "analyze and compare", "architecture",
];
const KNOWN: &[&str] = &["كم ملف", "وين وصلت", "حالة", "status", "how many files"];
const PUBLIC_MARK: &[&str] = &["عام:", "public:", "بيانات عامة", "public data"];

pub fn ack_text(route: InstantRoute) -> &'static str {
    match route {
        InstantRoute::ApprovalHold => "واقف عند موافقتك، ما نفذت شيء.",
        InstantRoute::Known => "تمام، أجيبها من المعروف فورًا.",
        InstantRoute::SimpleLocal => "تمام، بدأت.",
        InstantRoute::HardPublic => "تمام، بدأت وأوريك الخطوات حية.",
        InstantRoute::HardLocal => "تمام، بدأت محليًا وأوريك الخطوات حية.",
    }
}

pub fn classify(text: &str) -> InstantRoute {
    let lower = text.to_lowercase();
    if DANGER.iter().any(|d| lower.contains(d)) {
        return InstantRoute::ApprovalHold;
    }
    // Default hold: never ack "started" for work the policy will hold.
    if !crate::engine::policy::allowed(text) {
        return InstantRoute::ApprovalHold;
    }
    if KNOWN.iter().any(|k| lower.contains(k)) {
        return InstantRoute::Known;
    }
    if HARD.iter().any(|h| lower.contains(h)) {
        if PUBLIC_MARK.iter().any(|p| lower.contains(p)) {
            return InstantRoute::HardPublic;
        }
        return InstantRoute::HardLocal;
    }
    InstantRoute::SimpleLocal
}

pub fn route_name(route: InstantRoute) -> &'static str {
    match route {
        InstantRoute::ApprovalHold => "approval_hold",
        InstantRoute::Known => "known_no_model",
        InstantRoute::SimpleLocal => "simple_local",
        InstantRoute::HardPublic => "hard_public",
        InstantRoute::HardLocal => "hard_local",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layers_classify() {
        assert_eq!(classify("ادفع الآن"), InstantRoute::ApprovalHold);
        assert_eq!(classify("كم ملف تقرير"), InstantRoute::Known);
        assert_eq!(classify("صباح الخير"), InstantRoute::SimpleLocal);
        assert_eq!(classify("عام: صمم خطة"), InstantRoute::HardPublic);
        assert_eq!(classify("صمم خطة لشغلي"), InstantRoute::HardLocal);
    }
}
