//! CLI for the original std-only Rust Swarm Rebuild slice.
//!
//!   mute-swarm rebuild <root> [workers] [draw|nodraw]
//!   mute-swarm bench [files] [lines] [workers]   (synthetic only)

use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use mute_swarm::{rebuild, scan_project};

fn cmd_rebuild(args: &[String]) -> ExitCode {
    let Some(root) = args.first() else {
        eprintln!("usage: mute-swarm rebuild <root> [workers] [draw|nodraw]");
        return ExitCode::FAILURE;
    };
    let workers: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(3);
    let draw = args.get(2).map(|s| s != "nodraw").unwrap_or(true);
    match rebuild(Path::new(root), workers, draw) {
        Ok((surfaces, result, board)) => {
            for surface in &surfaces {
                println!("{}", surface.indicators_json());
            }
            if draw {
                println!("{board}");
            }
            println!("completion_order={:?}", result.completion_order);
            println!("result_sha256={}", result.result_sha256);
            println!("elapsed_s={:.6}", result.elapsed_s);
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("rebuild failed: {e}");
            ExitCode::FAILURE
        }
    }
}

/// Synthetic measurement only — no production claim. Generates the same
/// fake project shape as the Python slice's bench.py (200 files x 40
/// lines by default, dependency chains broken every 5 files) so the
/// before/after numbers and result hashes are directly comparable.
fn cmd_bench(args: &[String]) -> ExitCode {
    let n_files: usize = args.first().and_then(|s| s.parse().ok()).unwrap_or(200);
    let lines: usize = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(40);
    let workers: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(4);

    let root: PathBuf = std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("target/bench-project");
    let _ = fs::remove_dir_all(&root);
    if fs::create_dir_all(&root).is_err() {
        eprintln!("cannot create {}", root.display());
        return ExitCode::FAILURE;
    }
    let mut body_bytes: u64 = 0;
    for i in 0..n_files {
        let dep = if i > 0 && i % 5 != 0 {
            format!("# depends: f{:03}.py\n", i - 1)
        } else {
            String::new()
        };
        let mut body = dep;
        for j in 0..lines {
            body.push_str(&format!("value_{i}_{j} = {j}\n"));
        }
        body_bytes += body.len() as u64;
        if fs::write(root.join(format!("f{i:03}.py")), body).is_err() {
            eprintln!("cannot write synthetic file {i}");
            return ExitCode::FAILURE;
        }
    }

    let t0 = Instant::now();
    let surfaces = match scan_project(&root) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("scan failed: {e}");
            return ExitCode::FAILURE;
        }
    };
    let scan_s = t0.elapsed().as_secs_f64();
    let indicator_bytes = {
        let items: Vec<String> = surfaces.iter().map(|s| s.indicators_json()).collect();
        format!("[{}]", items.join(", ")).len()
    };

    for draw in [true, false] {
        let t0 = Instant::now();
        match rebuild(&root, workers, draw) {
            Ok((_, result, _)) => println!(
                "draw={} tasks_done={}/{} rebuild_s={:.4} result_sha256={}",
                if draw { "True" } else { "False" },
                result.completion_order.len(),
                n_files,
                t0.elapsed().as_secs_f64(),
                result.result_sha256
            ),
            Err(e) => {
                eprintln!("rebuild failed: {e}");
                return ExitCode::FAILURE;
            }
        }
    }
    println!(
        "scan_s={:.4} surfaces={} body_bytes={} indicator_bytes={} \
         context_proxy_ratio={:.3}",
        scan_s,
        surfaces.len(),
        body_bytes,
        indicator_bytes,
        indicator_bytes as f64 / body_bytes as f64
    );
    println!(
        "NOTE: synthetic local measurement only; not production, \
         not a speed claim about any real system."
    );
    ExitCode::SUCCESS
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(|s| s.as_str()) {
        Some("rebuild") => cmd_rebuild(&args[1..]),
        Some("bench") => cmd_bench(&args[1..]),
        _ => {
            eprintln!("usage: mute-swarm <rebuild|bench> ...");
            ExitCode::FAILURE
        }
    }
}
