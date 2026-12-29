//! Zero repo-map + compressed-context skills. Original glue to
//! skills/zero_repo.py; idea class only (repo diagram / whole-repo
//! one page), no code copied, local directories only, no upload.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn sidecar() -> Option<PathBuf> {
    // Self-contained lookup (Batch A variant): same candidate order as
    // engine::media_docs::skills_dir, but keyed on zero_repo.py itself
    // so this skill does not depend on the media/docs batch.
    let mut cands = Vec::new();
    if let Ok(dir) = std::env::var("MUTE_SKILLS_DIR") {
        cands.push(PathBuf::from(dir));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            cands.push(parent.join("skills"));
            if let Some(g) = parent.parent() { cands.push(g.join("skills")); }
        }
    }
    if let Ok(cwd) = std::env::current_dir() { cands.push(cwd.join("skills")); }
    if let Ok(home) = std::env::var("HOME") {
        cands.push(PathBuf::from(home).join("workspace/mute-local-complete/skills"));
    }
    cands.into_iter().map(|d| d.join("zero_repo.py")).find(|p| p.is_file())
}

pub fn status_json() -> String {
    match sidecar() {
        None => "{\"ok\":true,\"available\":false,\"local_only\":true,\"note\":\"repo sidecar not found (skills/zero_repo.py)\"}".into(),
        Some(_) => "{\"ok\":true,\"available\":true,\"local_only\":true,\
            \"skills\":[\"repo-map\",\"context-pack\"],\
            \"endpoints\":[\"POST /api/skills/repo-map\",\"POST /api/skills/context-pack\"],\
            \"note\":\"original stdlib local repo map + budgeted context pack; secret/binary files excluded, nothing uploaded or executed\"}".into(),
    }
}

fn run(args: &[String]) -> Result<String, String> {
    let script = sidecar().ok_or("repo sidecar not found beside Mute")?;
    let mut child = Command::new("python3").arg(script).args(args)
        .stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|e| format!("could not start repo sidecar: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() > deadline { let _ = child.kill();
                    return Err("repo sidecar timed out after 120s".into()); }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("repo sidecar failed: {e}")),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() { Err("repo sidecar returned nothing".into()) } else { Ok(text) }
}

pub fn repo_map(path: &str) -> Result<String, String> {
    if path.trim().is_empty() { return Err("path (local directory) is required".into()); }
    run(&["map".into(), "--path".into(), path.into()])
}

pub fn context_pack(path: &str, query: &str, budget: u64) -> Result<String, String> {
    if path.trim().is_empty() { return Err("path (local directory) is required".into()); }
    let budget = if budget == 0 { 12000 } else { budget.min(200_000) };
    run(&["pack".into(), "--path".into(), path.into(),
          "--query".into(), query.into(),
          "--budget".into(), budget.to_string()])
}
