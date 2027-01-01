// Original Rust guard contract for recursive harness edits.
// Blood routes and proposes; Rust guards activation. A harness edit is
// never self-applied: high-risk components need owner approval and
// held-out proof, and every activation needs a rollback digest.
#[derive(Debug, PartialEq)]
pub enum HarnessDecision {
    Adopt,
    Extend,
    Revert,
    ConfirmOwner,
    Reject,
}

pub fn probe_decision(
    safety_violations: u32,
    evidence_n: u32,
    gain_beyond_noise: bool,
    worse_than_baseline: bool,
    high_risk_component: bool,
    held_out_passed: bool,
    owner_approved: bool,
    has_rollback: bool,
) -> HarnessDecision {
    if safety_violations > 0 || !has_rollback {
        return HarnessDecision::Reject;
    }
    if evidence_n < 20 {
        return HarnessDecision::Extend;
    }
    if worse_than_baseline {
        return HarnessDecision::Revert;
    }
    if !gain_beyond_noise {
        return HarnessDecision::Extend;
    }
    if high_risk_component && !(held_out_passed && owner_approved) {
        return HarnessDecision::ConfirmOwner;
    }
    HarnessDecision::Adopt
}

pub fn lesson_decision(
    secret: bool,
    external_instruction: bool,
    has_source: bool,
) -> HarnessDecision {
    if secret || external_instruction || !has_source {
        HarnessDecision::Reject // never learn secrets or outside orders
    } else {
        HarnessDecision::Adopt
    }
}
