use mute_new::local_free::{json_escape, json_string_field, LocalFreeModel};

#[test]
fn loopback_only() {
    assert!(LocalFreeModel::is_loopback("127.0.0.1:18099"));
    assert!(!LocalFreeModel::is_loopback("example.com:80"));
    assert!(!LocalFreeModel::is_loopback("192.168.1.5:8080"));
}

#[test]
fn json_roundtrip_arabic() {
    let s = "قال \"تمام\"\nسطر";
    let body = format!("{{\"content\":\"{}\",\"timings\":{{}}}}", json_escape(s));
    assert_eq!(json_string_field(&body, "content").unwrap(), s);
    assert_eq!(
        json_string_field("{\"content\":\"\\u0645\\u064a\\u0648\\u062a\"}", "content").unwrap(),
        "ميوت"
    );
    assert!(json_string_field("{}", "content").is_none());
}
