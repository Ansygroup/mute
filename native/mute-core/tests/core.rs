use mute_core::ledger::{
    anchor_batch, check_sensitive, entry_hash, verify, Action, BatchEntry, Decision, Kind, Ledger,
    Source, Sources, Stored, MAX_BATCH_ENTRIES, MAX_PAYLOAD,
};
use mute_core::search::{tokenize, Index};
use mute_core::sha256::{parse_hex, sha256, to_hex, Sha256};
use mute_core::update::{parse_version, verify_file, verify_manifest, Manifest, Platform, Reject};

#[test]
fn sha256_published_vectors() {
    assert_eq!(
        to_hex(&sha256(b"")),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        to_hex(&sha256(b"abc")),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        to_hex(&sha256(
            b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
        )),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
    let million_a = vec![b'a'; 1_000_000];
    assert_eq!(
        to_hex(&sha256(&million_a)),
        "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
    );
}

#[test]
fn sha256_streaming_matches_one_shot_at_padding_boundaries() {
    for len in [0usize, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000] {
        let data: Vec<u8> = (0..len).map(|i| (i * 31 + 7) as u8).collect();
        let mut h = Sha256::new();
        for chunk in data.chunks(7) {
            h.update(chunk);
        }
        assert_eq!(h.finalize(), sha256(&data), "len {len}");
    }
}

#[test]
fn hex_parsing_is_strict() {
    assert!(parse_hex::<32>(&"a".repeat(64)).is_some());
    assert!(
        parse_hex::<32>(&"A".repeat(64)).is_none(),
        "uppercase rejected"
    );
    assert!(parse_hex::<32>(&"a".repeat(63)).is_none());
    assert!(parse_hex::<32>(&format!("0x{}", "a".repeat(62))).is_none());
    assert!(parse_hex::<20>(&"0123456789abcdef0123456789abcdef01234567").is_some());
}

fn manifest<'a>(digest: &'a str) -> Manifest<'a> {
    Manifest {
        current_version: "0.10.29",
        version: "0.10.30",
        platform: Platform::LinuxX64,
        file: "mute-linux-x64.tar.gz",
        bytes: 12345,
        sha256_hex: digest,
        source_hex: "0123456789abcdef0123456789abcdef01234567",
        signing: "none",
        installed_sha256_hex: None,
    }
}

#[test]
fn update_manifest_accepts_a_well_formed_newer_release() {
    let digest = to_hex(&sha256(b"artifact"));
    assert!(verify_manifest(&manifest(&digest)).is_ok());
}

#[test]
fn update_manifest_rejects_downgrade_replay_and_bad_shapes() {
    let digest = to_hex(&sha256(b"artifact"));
    let other = to_hex(&sha256(b"different"));

    let mut m = manifest(&digest);
    m.version = "0.10.28";
    assert_eq!(verify_manifest(&m), Err(Reject::NotNewer));

    let mut m = manifest(&digest);
    m.version = "0.10.29";
    m.installed_sha256_hex = Some(&other);
    assert_eq!(
        verify_manifest(&m),
        Err(Reject::SameVersionDifferentDigest),
        "same version, different bytes = republish"
    );

    for bad in [
        "v0.10.30",
        "0.10",
        "0.10.30.1",
        "00.10.30",
        "0.10.30-rc1",
        "",
    ] {
        let mut m = manifest(&digest);
        m.version = bad;
        assert_eq!(verify_manifest(&m), Err(Reject::BadVersion), "{bad}");
    }
    assert_eq!(parse_version("1.0.0"), Some([1, 0, 0]));
    assert_eq!(parse_version("4294967296.0.0"), None);

    for bad_file in [
        "../mute.tar.gz",
        "a/b.tar.gz",
        ".hidden",
        "-rf",
        "a b.tar.gz",
        "",
    ] {
        let mut m = manifest(&digest);
        m.file = bad_file;
        assert_eq!(verify_manifest(&m), Err(Reject::BadFileName), "{bad_file}");
    }

    let mut m = manifest(&digest);
    m.bytes = 0;
    assert_eq!(verify_manifest(&m), Err(Reject::BadBytes));

    let mut m = manifest(&digest);
    m.signing = "developer-id";
    assert_eq!(
        verify_manifest(&m),
        Err(Reject::BadSigningMode),
        "macOS signing mode on a Linux manifest"
    );

    let mut m = manifest(&digest);
    m.platform = Platform::Win32X64;
    m.signing = "none";
    assert_eq!(verify_manifest(&m), Err(Reject::BadSigningMode));
    m.signing = "unsigned";
    assert!(verify_manifest(&m).is_ok());

    let mut m = manifest(&digest);
    m.source_hex = "xyz";
    assert_eq!(verify_manifest(&m), Err(Reject::BadSource));
}

#[test]
fn update_file_check_streams_and_fails_closed() {
    let dir = std::env::temp_dir().join(format!("mute-core-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("artifact.bin");
    let payload = vec![7u8; 100_000];
    std::fs::write(&path, &payload).unwrap();
    let digest = sha256(&payload);
    assert!(verify_file(&path, payload.len() as u64, &digest).is_ok());
    assert_eq!(
        verify_file(&path, payload.len() as u64 - 1, &digest),
        Err(Reject::FileSizeMismatch)
    );
    assert_eq!(
        verify_file(&path, payload.len() as u64, &sha256(b"nope")),
        Err(Reject::FileDigestMismatch)
    );
    assert_eq!(
        verify_file(&dir.join("missing.bin"), 1, &digest),
        Err(Reject::FileMissing)
    );
    #[cfg(unix)]
    {
        let link = dir.join("link.bin");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert_eq!(
            verify_file(&link, payload.len() as u64, &digest),
            Err(Reject::FileNotRegular),
            "symlink to a valid artifact is still refused"
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn ledger_chain_detects_tamper_reorder_and_truncation() {
    let mut ledger = Ledger::new();
    let payloads: Vec<&[u8]> = vec![b"first", b"second", b"third"];
    let mut hashes = Vec::new();
    for (i, p) in payloads.iter().enumerate() {
        hashes.push(
            ledger
                .append(1_700_000_000_000 + i as i64, Kind::Event, Source::Owner, p)
                .unwrap(),
        );
    }
    let make = |order: [usize; 3]| -> Vec<(i64, &'static [u8], [u8; 32])> {
        let all: [&'static [u8]; 3] = [b"first", b"second", b"third"];
        order
            .iter()
            .map(|&i| (1_700_000_000_000 + i as i64, all[i], hashes[i]))
            .collect()
    };
    let run =
        |rows: Vec<(i64, &'static [u8], [u8; 32])>, len: Option<u64>, head: Option<[u8; 32]>| {
            verify(
                rows.into_iter().map(|(at_ms, payload, hash)| Stored {
                    at_ms,
                    kind: Kind::Event,
                    source: Source::Owner,
                    payload,
                    hash,
                }),
                len,
                head.as_ref(),
            )
        };
    assert_eq!(run(make([0, 1, 2]), Some(3), Some(ledger.head())), None);
    assert_eq!(run(make([0, 2, 1]), None, None), Some(1), "reorder");
    let mut tampered = make([0, 1, 2]);
    tampered[1].1 = b"SECOND";
    assert_eq!(run(tampered, None, None), Some(1), "tamper");
    assert_eq!(
        run(make([0, 1, 2])[..2].to_vec(), Some(3), Some(ledger.head())),
        Some(2),
        "truncation vs recorded head/len"
    );
    // Provenance is inside the hash: relabelling web as owner breaks it.
    let h_owner = entry_hash(&[0u8; 32], 0, 1, Kind::Event, Source::Owner, b"x").unwrap();
    let h_web = entry_hash(&[0u8; 32], 0, 1, Kind::Event, Source::Web, b"x").unwrap();
    assert_ne!(h_owner, h_web);
}

#[test]
fn provenance_policy_matches_the_lane17_table() {
    let s = |text: &str| Sources::parse_list(text).unwrap();
    assert_eq!(
        check_sensitive(Action::classify("read_file"), s("web")),
        Decision::Allow
    );
    assert_eq!(
        check_sensitive(Action::classify("send_email"), s("owner")),
        Decision::Allow
    );
    assert_eq!(
        check_sensitive(Action::classify("send_email"), s("owner,model")),
        Decision::ConfirmWithOwner
    );
    assert_eq!(
        check_sensitive(Action::classify("send_email"), s("owner,web")),
        Decision::Deny,
        "taint never drops: owner+web is web-tainted"
    );
    assert_eq!(
        check_sensitive(Action::classify("pay_invoice"), s("owner")),
        Decision::ConfirmWithOwner,
        "pay is never auto-allowed"
    );
    assert_eq!(
        check_sensitive(Action::classify("delete_file"), s("tool")),
        Decision::Deny
    );
    assert_eq!(
        check_sensitive(Action::classify("read_and_send"), s("web")),
        Decision::Deny,
        "strictest-first classification"
    );
    assert_eq!(check_sensitive(None, s("owner")), Decision::Deny);
    assert_eq!(
        check_sensitive(Action::classify("send_email"), Sources::default()),
        Decision::Deny,
        "empty set = unknown = deny"
    );
    assert!(Sources::parse_list("owner,bogus").is_none());
    assert!(Sources::parse_list("").is_none());
}

#[test]
fn arabic_normalisation_folds_letters_marks_and_digits() {
    assert_eq!(tokenize("المدرسة", 8), vec!["المدرسه"]);
    assert_eq!(tokenize("مُحَمَّد", 8), vec!["محمد"]);
    assert_eq!(tokenize("إبراهيم", 8), vec!["ابراهيم"]);
    assert_eq!(tokenize("مــرحبا", 8), vec!["مرحبا"], "tatweel stripped");
    assert_eq!(tokenize("الساعة ٥", 8), vec!["الساعه", "5"]);
    assert_eq!(tokenize("Café MUTE", 8), vec!["cafe", "mute"]);
    assert_eq!(tokenize("على", 8), vec!["علي"]);
}

#[test]
fn bm25_ranks_arabic_and_mixed_corpus_deterministically() {
    let docs = vec![
        ("a", "اجتماع الفريق غدا في المدرسة"),
        ("b", "المدرسه مغلقة يوم الجمعة"),
        ("c", "team meeting tomorrow about the budget"),
        ("d", "ميزانية الفريق واجتماع الميزانية"),
    ];
    let index = Index::build(docs);
    // Query with ة must hit the doc written with ه, and vice versa.
    let hits = index.search("المدرسة", 10);
    let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
    assert_eq!(ids.len(), 2);
    assert!(ids.contains(&"a") && ids.contains(&"b"));
    // Diacritic-free query hits plain text; rarer term wins.
    let hits = index.search("اِجتماع الميزانية", 10);
    assert_eq!(hits.first().map(|h| h.id.as_str()), Some("d"));
    // English still works; unknown terms and empty queries hit nothing.
    assert_eq!(index.search("budget", 10)[0].id, "c");
    assert!(index.search("غيرموجود", 10).is_empty());
    assert!(index.search("", 10).is_empty());
    assert!(index.search("المدرسة", 0).is_empty());
    // Determinism: same corpus, same order and scores.
    let again = Index::build(vec![
        ("a", "اجتماع الفريق غدا في المدرسة"),
        ("b", "المدرسه مغلقة يوم الجمعة"),
        ("c", "team meeting tomorrow about the budget"),
        ("d", "ميزانية الفريق واجتماع الميزانية"),
    ]);
    assert_eq!(index.search("الفريق", 10), again.search("الفريق", 10));
}

#[test]
fn batch_anchor_matches_sequential_entry_hash_exactly() {
    // Mixed kinds/sources, binary payload (newlines/NULs), empty payload,
    // non-zero starting seq/prev: batch must equal one-by-one anchoring.
    let payloads: Vec<&[u8]> = vec![b"receipt-1", b"line1\nline2\0bin", b"", b"receipt-4"];
    let kinds = [Kind::Receipt, Kind::Receipt, Kind::Event, Kind::Approval];
    let sources = [Source::Tool, Source::Model, Source::Owner, Source::User];
    let entries: Vec<BatchEntry> = payloads
        .iter()
        .enumerate()
        .map(|(i, payload)| BatchEntry {
            at_ms: 1_700_000_000_000 + i as i64,
            kind: kinds[i],
            source: sources[i],
            payload,
        })
        .collect();
    let prev = [9u8; 32];
    let batched = anchor_batch(&prev, 41, &entries).unwrap();
    let mut head = prev;
    for (i, entry) in entries.iter().enumerate() {
        head = entry_hash(
            &head,
            41 + i as u64,
            entry.at_ms,
            entry.kind,
            entry.source,
            entry.payload,
        )
        .unwrap();
        assert_eq!(batched[i], head, "entry {i}");
    }
    // Splitting a batch at any point yields the same head (resume-safe).
    let first = anchor_batch(&prev, 41, &entries[..2]).unwrap();
    let second = anchor_batch(&first[1], 43, &entries[2..]).unwrap();
    assert_eq!(second[1], batched[3]);
    // Tamper, reorder, and provenance relabel all change the head.
    let mut tampered: Vec<BatchEntry> = entries
        .iter()
        .map(|e| BatchEntry {
            at_ms: e.at_ms,
            kind: e.kind,
            source: e.source,
            payload: e.payload,
        })
        .collect();
    tampered[1].payload = b"line1\nline2\0BIN";
    assert_ne!(anchor_batch(&prev, 41, &tampered).unwrap()[3], batched[3]);
    tampered[1].payload = entries[1].payload;
    tampered[1].source = Source::Owner;
    assert_ne!(anchor_batch(&prev, 41, &tampered).unwrap()[3], batched[3]);
    let reordered = vec![
        BatchEntry {
            at_ms: entries[1].at_ms,
            kind: entries[1].kind,
            source: entries[1].source,
            payload: entries[1].payload,
        },
        BatchEntry {
            at_ms: entries[0].at_ms,
            kind: entries[0].kind,
            source: entries[0].source,
            payload: entries[0].payload,
        },
    ];
    assert_ne!(anchor_batch(&prev, 41, &reordered).unwrap()[1], batched[1]);
}

#[test]
fn batch_anchor_rejects_whole_batch_fail_closed() {
    fn one<'a>(payload: &'a [u8]) -> BatchEntry<'a> {
        BatchEntry {
            at_ms: 1,
            kind: Kind::Receipt,
            source: Source::Tool,
            payload,
        }
    }
    assert!(anchor_batch(&[0u8; 32], 0, &[]).is_none(), "empty batch");
    let oversized = vec![7u8; MAX_PAYLOAD + 1];
    assert!(
        anchor_batch(&[0u8; 32], 0, &[one(b"ok"), one(&oversized)]).is_none(),
        "one oversized entry rejects all, no prefix hashes"
    );
    let many: Vec<BatchEntry> = (0..=MAX_BATCH_ENTRIES).map(|_| one(b"x")).collect();
    assert!(anchor_batch(&[0u8; 32], 0, &many).is_none(), "entry cap");
    assert!(
        anchor_batch(&[0u8; 32], u64::MAX, &[one(b"a"), one(b"b")]).is_none(),
        "seq overflow never wraps"
    );
    assert!(anchor_batch(&[0u8; 32], u64::MAX, &[one(b"a")]).is_some());
}
