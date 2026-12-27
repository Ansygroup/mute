use mute_new::update::{
    canonical_download_url, sha256_hex, validate_candidate, verify_payload, ReleaseCandidate,
    UpdateReject,
};

fn candidate(tag: &str, url: &str, payload: &[u8]) -> ReleaseCandidate {
    ReleaseCandidate {
        tag: tag.into(),
        download_url: url.into(),
        sha256_hex: sha256_hex(payload),
        size_bytes: Some(payload.len() as u64),
    }
}

#[test]
fn accepts_only_mute_release_and_verifies_hash_and_size() {
    let payload = b"mute-new-linux";
    let url = canonical_download_url("mute-v1.2.3", "mute-linux.tar.gz").unwrap();
    assert_eq!(
        url,
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute-linux.tar.gz"
    );
    let verified = verify_payload(&candidate("mute-v1.2.3", &url, payload), payload).unwrap();
    assert_eq!(verified.version, "1.2.3");
    assert_eq!(verified.asset, "mute-linux.tar.gz");
}

#[test]
fn rejects_non_mute_host_repo_and_tag() {
    let payload = b"x";
    for (tag, url) in [
        ("mute-v1.2.3", "https://invalid.invalid/docs/install/"),
        (
            "mute-v1.2.3",
            "https://github.com/Other/other/releases/download/mute-v1.2.3/mute.tar.gz",
        ),
        (
            "other-v1.2.3",
            "https://github.com/Ansygroup/mute/releases/download/other-v1.2.3/mute.tar.gz",
        ),
        (
            "mute-v1.2.3",
            "https://github.com/Ansygroup/mute/releases/download/other-v1.2.3/mute.tar.gz",
        ),
    ] {
        assert!(
            validate_candidate(&candidate(tag, url, payload)).is_err(),
            "{url}"
        );
    }
}

#[test]
fn rejects_external_and_lookalike_sources() {
    let payload = b"x";
    for url in [
        "https://github.com/Ansygroup/other/releases/download/mute-v1.2.3/mute.tar.gz",
        "https://github.com/Other/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        "https://host.invalid/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        "http://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        "https://github.com:443/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        "https://github.com/Ansygroup/mute/releases/latest/download/mute.tar.gz",
        "https://invalid.invalid/mute-v1.2.3/mute.tar.gz",
    ] {
        assert!(
            validate_candidate(&candidate("mute-v1.2.3", url, payload)).is_err(),
            "{url}"
        );
    }
}

#[test]
fn rejects_url_tricks_and_tag_mismatch() {
    let payload = b"x";
    for url in [
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz?next=x",
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz#x",
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/%2e%2e",
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/../mute.tar.gz",
        "https://user@github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        "https://github.com\\@invalid.invalid/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
    ] {
        assert!(
            validate_candidate(&candidate("mute-v1.2.3", url, payload)).is_err(),
            "{url}"
        );
    }

    let mismatch = candidate(
        "mute-v1.2.4",
        "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz",
        payload,
    );
    assert_eq!(
        validate_candidate(&mismatch),
        Err(UpdateReject::TagMismatch)
    );
}

#[test]
fn rejects_bad_tags_hash_size_and_payload() {
    let payload = b"mute";
    let good_url = "https://github.com/Ansygroup/mute/releases/download/mute-v1.2.3/mute.tar.gz";
    for tag in [
        "v1.2.3",
        "mute-v1.2",
        "mute-v01.2.3",
        "mute-v1.2.3-beta",
        "mute-v1.2.x",
    ] {
        assert!(canonical_download_url(tag, "mute.tar.gz").is_err(), "{tag}");
    }

    let mut bad_hash = candidate("mute-v1.2.3", good_url, payload);
    bad_hash.sha256_hex = "not-a-hash".into();
    assert_eq!(
        validate_candidate(&bad_hash),
        Err(UpdateReject::InvalidSha256)
    );

    let mut wrong_size = candidate("mute-v1.2.3", good_url, payload);
    wrong_size.size_bytes = Some(999);
    assert!(matches!(
        verify_payload(&wrong_size, payload),
        Err(UpdateReject::SizeMismatch { .. })
    ));

    let wrong_payload = candidate("mute-v1.2.3", good_url, b"zzzz");
    assert_eq!(
        verify_payload(&wrong_payload, payload),
        Err(UpdateReject::HashMismatch)
    );
}
