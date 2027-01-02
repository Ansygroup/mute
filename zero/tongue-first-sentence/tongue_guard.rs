// Zero tongue first-sentence guard — Rust contract (original).
// STATUS: written from reading/design only; NOT compiled locally (no rustc on
// this machine). Instinct compiles + tests it in CI/device when wiring TTS.
// The guard re-checks every Blood/Python decision before audio starts:
// a bug in the gate must never turn into a spoken secret or ignored stop.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Decision { SpeakNow, Hold, TextOnly, NeverSpeak, Stopped }

pub struct GateOutput {
    pub decision: Decision,
    pub spoken_text: String,
    pub stop_requested: bool,
    pub gate_enabled: bool,
    pub secret_flagged: bool,
    pub completion_claim: bool,
    pub has_evidence: bool,
}

/// Returns the only decision allowed to reach the TTS engine.
pub fn guard(out: &GateOutput) -> Decision {
    if out.stop_requested { return Decision::Stopped; }          // stop always wins
    if !out.gate_enabled { return Decision::Hold; }               // rollback flag
    if out.secret_flagged { return Decision::NeverSpeak; }        // never spoken
    if out.decision == Decision::SpeakNow {
        if out.spoken_text.trim().is_empty() { return Decision::Hold; }
        if out.spoken_text.chars().count() > 190 { return Decision::Hold; }
        if out.completion_claim && !out.has_evidence { return Decision::Hold; }
        if out.spoken_text.contains("http://") || out.spoken_text.contains("https://") {
            return Decision::TextOnly;                            // URLs are not read aloud
        }
    }
    out.decision
}

#[cfg(test)]
mod tests {
    use super::*;
    fn base() -> GateOutput { GateOutput { decision: Decision::SpeakNow,
        spoken_text: "تمام، أبدأ الحين.".into(), stop_requested: false,
        gate_enabled: true, secret_flagged: false, completion_claim: false,
        has_evidence: false } }
    #[test] fn stop_wins() { let mut o = base(); o.stop_requested = true;
        assert_eq!(guard(&o), Decision::Stopped); }
    #[test] fn secret_never_speaks() { let mut o = base(); o.secret_flagged = true;
        assert_eq!(guard(&o), Decision::NeverSpeak); }
    #[test] fn rollback_holds() { let mut o = base(); o.gate_enabled = false;
        assert_eq!(guard(&o), Decision::Hold); }
    #[test] fn claim_needs_evidence() { let mut o = base(); o.completion_claim = true;
        assert_eq!(guard(&o), Decision::Hold); }
    #[test] fn clean_sentence_speaks() { assert_eq!(guard(&base()), Decision::SpeakNow); }
}
