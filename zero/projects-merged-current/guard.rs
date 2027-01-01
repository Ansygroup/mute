// Rust guard: owns scope and confirmation for merged project contracts.
// Blood routes; this guard is the last word before any device action.
#[derive(PartialEq, Debug)]
pub enum Verdict { Execute, Confirm, Deny, Silence, Escalate }

pub fn verdict(action: &str, in_scope: bool, directed: bool,
               confidence: f32) -> Verdict {
    if !in_scope { return Verdict::Deny; }
    if !directed { return Verdict::Silence; }
    if ["pay", "publish", "delete", "send", "book", "transfer"]
        .iter().any(|d| action.contains(d)) { return Verdict::Confirm; }
    if confidence < 0.45 { return Verdict::Escalate; }
    Verdict::Execute
}
