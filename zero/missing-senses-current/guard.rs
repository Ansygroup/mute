// Original Rust guard contract for the missing senses.
// Rust owns permissions, scope, confirmation and stop; Blood only routes.
// CI is the checker for this source; it was not compiled locally.

#[derive(PartialEq)]
pub enum Decision {
    Execute,
    ConfirmOwner,
    DenyOutOfScope,
    Silence,
}

pub fn decide(action: &str, app: &str, directed: bool) -> Decision {
    if !directed {
        return Decision::Silence;
    }
    if !matches!(app, "mute" | "settings" | "files" | "browser" | "mail") {
        return Decision::DenyOutOfScope;
    }
    if matches!(
        action,
        "pay" | "publish" | "delete" | "send" | "buy" | "transfer" | "book"
    ) {
        return Decision::ConfirmOwner;
    }
    Decision::Execute
}
