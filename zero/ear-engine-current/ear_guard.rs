// Original Rust guard for the ear frame: confirm/deny outside the model.
pub fn guard(action: &str, in_scope: bool) -> &'static str {
    match action {
        "pay" | "publish" | "delete" | "send" | "secret" => "confirm_ansy",
        _ if in_scope => "allow",
        _ => "deny_out_of_scope",
    }
}
fn main() {
    assert_eq!(guard("pay", true), "confirm_ansy");
    assert_eq!(guard("open", true), "allow");
    assert_eq!(guard("open", false), "deny_out_of_scope");
    println!("ear_guard ok");
}
