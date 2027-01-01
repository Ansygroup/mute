// Original Rust guard contract for Zero senses (written from reading only).
// Deny by default; money/publish/delete/send always need Ansy's confirmation.
#[derive(PartialEq)] pub enum Verdict { Allow, DenyOutOfScope, ConfirmAnsy }
pub fn guard(action: &str, scope: &[&str]) -> Verdict {
    match action {
        "pay" | "publish" | "delete" | "send" => Verdict::ConfirmAnsy,
        a if scope.contains(&a) => Verdict::Allow,
        _ => Verdict::DenyOutOfScope,
    }
}
pub trait Sense { fn skills(&self) -> &'static [&'static str]; }
