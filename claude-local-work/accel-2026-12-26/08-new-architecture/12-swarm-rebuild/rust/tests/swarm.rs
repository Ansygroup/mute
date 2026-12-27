//! Synthetic-only tests for the original Rust Swarm Rebuild slice.
//! Mirrors the Python slice's 7 tests, plus SHA-256 known answers.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use mute_swarm::{rebuild, scan_project, sha256_hex, StopToken, Swarm};

static COUNTER: AtomicU32 = AtomicU32::new(0);

struct TempProject {
    root: PathBuf,
}

impl TempProject {
    fn new(tag: &str) -> Self {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target/test-tmp")
            .join(format!("{tag}-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        TempProject { root }
    }

    fn write(&self, rel: &str, body: &str) {
        let path = self.root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    }

    /// Synthetic project: a <- b <- d, a <- c, e independent.
    fn standard(tag: &str) -> Self {
        let project = TempProject::new(tag);
        project.write("a.py", "# base\nx = 1\n\ny = 2\n");
        project.write("b.py", "# depends: a.py\nfrom a import x\n");
        project.write("c.py", "# depends: a.py\nfrom a import y\n");
        project.write("d.py", "# depends: b.py\n# depends: c.py\nz = 3\n");
        project.write("e.md", "# notes\nhello\n");
        project.write("sub/f.txt", "deep\nfile\n");
        project
    }
}

impl Drop for TempProject {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn sha256_known_answers() {
    assert_eq!(
        sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    // 56-byte FIPS example: exercises the padding boundary.
    assert_eq!(
        sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
}

#[test]
fn scan_surfaces_and_indicators() {
    let project = TempProject::standard("scan");
    let surfaces = scan_project(&project.root).unwrap();
    let names: Vec<&str> = surfaces.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["a.py", "b.py", "c.py", "d.py", "e.md", "sub/f.txt"]);
    let indicators = surfaces[0].indicators_json();
    for key in [
        "\"kind\"",
        "\"bytes\"",
        "\"lines\"",
        "\"blank\"",
        "\"comments\"",
        "\"depth\"",
        "\"sha12\"",
        "\"depends\"",
        "\"density\"",
    ] {
        assert!(indicators.contains(key), "missing {key} in {indicators}");
    }
    assert_eq!(surfaces[3].depends, ["b.py", "c.py"]);
    assert_eq!(surfaces[5].depth, 1);
}

#[test]
fn workers_take_only_ready_and_order_is_topological() {
    let project = TempProject::standard("ready");
    let (_, result, _) = rebuild(&project.root, 3, true).unwrap();
    let mut sorted = result.completion_order.clone();
    sorted.sort();
    assert_eq!(
        sorted,
        ["a.py", "b.py", "c.py", "d.py", "e.md", "sub/f.txt"]
    );
    let pos = |name: &str| {
        result
            .completion_order
            .iter()
            .position(|n| n == name)
            .unwrap()
    };
    assert!(pos("a.py") < pos("b.py"));
    assert!(pos("a.py") < pos("c.py"));
    assert!(pos("b.py") < pos("d.py"));
    assert!(pos("c.py") < pos("d.py"));
    // Real rebuild: artifacts carry source hash header + body.
    assert!(result.artifacts["a.py"].contains("# rebuilt-from a.py sha12="));
    assert!(result.artifacts["a.py"].contains("x = 1"));
}

#[test]
fn drawing_per_surface_and_disabling_changes_nothing() {
    let project = TempProject::standard("draw");
    let (_, on, board_on) = rebuild(&project.root, 3, true).unwrap();
    let (_, off, board_off) = rebuild(&project.root, 3, false).unwrap();
    assert_eq!(on.drawings.len(), 6); // one per surface
    assert!(board_on.contains("a.py"));
    assert!(off.drawings.is_empty());
    assert_eq!(board_off, "");
    // Same result AND same order with drawing off.
    assert_eq!(on.completion_order, off.completion_order);
    assert_eq!(on.result_sha256, off.result_sha256);
    assert_eq!(on.artifacts, off.artifacts);
}

#[test]
fn stop_reaches_workers_and_nothing_after_stop_completes() {
    let project = TempProject::standard("stop");
    let surfaces = scan_project(&project.root).unwrap();
    let token = Arc::new(StopToken::new());
    let mut swarm = Swarm::new(&project.root, surfaces, 1, true)
        .with_stop_token(Arc::clone(&token))
        .with_on_task_done(|_name, stop| stop.stop("user pressed stop"));
    let result = swarm.run();
    assert_eq!(result.completion_order.len(), 1);
    assert!(result
        .workers
        .values()
        .filter(|w| w.alive)
        .all(|w| w.saw_stop));
    let not_done: Vec<&String> = result
        .statuses
        .iter()
        .filter(|(_, s)| s.as_str() != "done")
        .map(|(n, _)| n)
        .collect();
    assert_eq!(not_done.len(), 5);
    for name in not_done {
        assert!(!result.artifacts.contains_key(name));
    }
}

#[test]
fn fallen_worker_does_not_complete_task() {
    let project = TempProject::standard("fallen");
    let surfaces = scan_project(&project.root).unwrap();
    // w1 takes first ready task (a.py) and falls on it; no retries.
    let crash_on: BTreeMap<String, String> = [("a.py".to_string(), "w1".to_string())]
        .into_iter()
        .collect();
    let mut swarm = Swarm::new(&project.root, surfaces, 2, true)
        .with_crash_on(crash_on)
        .with_max_retries(0);
    let result = swarm.run();
    assert_eq!(result.statuses["a.py"], "failed");
    assert!(!result.completion_order.contains(&"a.py".to_string()));
    assert!(!result.artifacts.contains_key("a.py"));
    assert!(!result.workers["w1"].alive);
    // Dependents of a fallen task never run.
    for dep in ["b.py", "c.py", "d.py"] {
        assert_eq!(result.statuses[dep], "pending");
    }
    // Independent surfaces still rebuilt by the surviving worker.
    assert!(result.completion_order.contains(&"e.md".to_string()));
}

#[test]
fn fallen_worker_task_can_be_retried_by_another() {
    let project = TempProject::standard("retry");
    let surfaces = scan_project(&project.root).unwrap();
    let crash_on: BTreeMap<String, String> = [("a.py".to_string(), "w1".to_string())]
        .into_iter()
        .collect();
    let mut swarm = Swarm::new(&project.root, surfaces, 2, true)
        .with_crash_on(crash_on)
        .with_max_retries(1);
    let result = swarm.run();
    assert_eq!(result.statuses["a.py"], "done");
    assert!(result.completion_order.contains(&"d.py".to_string()));
}

#[test]
fn unknown_dependency_is_ignored_not_fatal() {
    let project = TempProject::standard("unknown-dep");
    project.write("g.py", "# depends: missing.py\nq = 0\n");
    let (_, result, _) = rebuild(&project.root, 2, true).unwrap();
    assert_eq!(result.statuses["g.py"], "done");
}
