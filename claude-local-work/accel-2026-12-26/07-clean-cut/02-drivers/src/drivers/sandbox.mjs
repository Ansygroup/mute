// Original local file/shell sandbox (2026-12-26), single-user local app.
// Everything is confined to one work directory:
//  - relative paths only; absolute, "..", NUL and symlink escapes refused
//  - size caps on read/write/output; writes are temp-file + rename
//  - shell = execFile (never a shell string), fixed command allowlist,
//    cwd pinned to the work dir, scrubbed env, timeout + output cap
// This is path confinement, not OS isolation (no namespaces/seccomp here).
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export class SandboxError extends Error {}

// Read-only-ish local commands. No interpreters, no network tools, no rm/mv.
const ALLOWED = {
  echo: { maxArgs: 8, pathArgs: false },
  ls: { maxArgs: 2, pathArgs: true },
  cat: { maxArgs: 4, pathArgs: true },
  wc: { maxArgs: 5, pathArgs: true },
};

export class LocalSandbox {
  #rootReal = null;
  constructor(workDir, { maxFileBytes = 262_144, maxOutputBytes = 65_536, timeoutMs = 5_000 } = {}) {
    if (!workDir || typeof workDir !== "string") throw new TypeError("workDir required");
    this.root = resolve(workDir);
    this.maxFileBytes = maxFileBytes;
    this.maxOutputBytes = maxOutputBytes;
    this.timeoutMs = timeoutMs;
  }

  async open() {
    await mkdir(this.root, { recursive: true });
    this.#rootReal = await realpath(this.root);
    return this;
  }

  #checkRel(rel) {
    if (typeof rel !== "string" || rel.length === 0 || rel.includes("\0"))
      throw new SandboxError(`bad path: ${JSON.stringify(rel)}`);
    if (isAbsolute(rel)) throw new SandboxError(`absolute path refused: ${rel}`);
    const abs = resolve(this.root, rel);
    const back = relative(this.root, abs);
    if (back === ".." || back.startsWith(`..${sep}`) || isAbsolute(back))
      throw new SandboxError(`path escapes work dir: ${rel}`);
    return abs;
  }

  /** Resolve and verify the real (symlink-free) location stays inside. */
  async #confined(rel, { mustExist = true } = {}) {
    if (!this.#rootReal) throw new Error("sandbox not open");
    const abs = this.#checkRel(rel);
    // Walk up to the deepest existing ancestor and check its real path,
    // so a symlinked parent cannot smuggle writes outside.
    let probe = abs;
    for (;;) {
      try {
        const real = await realpath(probe);
        const back = relative(this.#rootReal, real);
        if (back === ".." || back.startsWith(`..${sep}`) || isAbsolute(back))
          throw new SandboxError(`symlink escapes work dir: ${rel}`);
        break;
      } catch (e) {
        if (e instanceof SandboxError) throw e;
        if (e.code !== "ENOENT") throw e;
        if (mustExist && probe === abs) throw new SandboxError(`not found: ${rel}`);
        const parent = dirname(probe);
        if (parent === probe) throw new SandboxError(`not found: ${rel}`);
        probe = parent;
      }
    }
    return abs;
  }

  async writeText(rel, text) {
    if (typeof text !== "string") throw new TypeError("text must be a string");
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > this.maxFileBytes) throw new SandboxError(`write over ${this.maxFileBytes} bytes refused`);
    const abs = await this.#confined(rel, { mustExist: false });
    await mkdir(dirname(abs), { recursive: true });
    // Re-check after mkdir: a parent created meanwhile must still be inside.
    await this.#confined(rel, { mustExist: false });
    const tmp = join(dirname(abs), `.tmp-${randomUUID()}`);
    await writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, abs);
    return { path: rel, bytes, sha256: sha256(text), evidence: { ref: `file-write:${rel}:${sha256(text).slice(0, 16)}` } };
  }

  async readText(rel) {
    const abs = await this.#confined(rel);
    const st = await lstat(abs);
    if (!st.isFile()) throw new SandboxError(`not a file: ${rel}`);
    if (st.size > this.maxFileBytes) throw new SandboxError(`read over ${this.maxFileBytes} bytes refused`);
    const text = await readFile(abs, "utf8");
    return { path: rel, text, bytes: st.size, sha256: sha256(text), evidence: { ref: `file-read:${rel}:${sha256(text).slice(0, 16)}` } };
  }

  async list(rel = ".") {
    const abs = rel === "." ? this.root : await this.#confined(rel);
    const names = (await readdir(abs)).filter((n) => !n.startsWith(".tmp-")).sort();
    return { path: rel, names, evidence: { ref: `file-list:${rel}:${names.length}` } };
  }

  /**
   * Run one allowlisted command with literal args (no shell parsing).
   * Path-looking args for ls/cat/wc must stay inside the work dir;
   * flags are refused except wc -l/-c/-w and ls -a is not needed.
   */
  async run(command, args = []) {
    const spec = ALLOWED[command];
    if (!spec) throw new SandboxError(`command not allowed: ${command} (allowed: ${Object.keys(ALLOWED).join(", ")})`);
    if (!Array.isArray(args) || args.length > spec.maxArgs)
      throw new SandboxError(`too many args for ${command}`);
    for (const a of args) {
      if (typeof a !== "string" || a.includes("\0")) throw new SandboxError("bad arg");
      if (a.startsWith("-")) {
        if (!(command === "wc" && ["-l", "-c", "-w"].includes(a)))
          throw new SandboxError(`flag refused: ${a}`);
      } else if (spec.pathArgs) {
        await this.#confined(a); // must exist and stay inside
      }
    }
    const started = Date.now();
    const { stdout, stderr, code } = await new Promise((resolveP) => {
      execFile(
        command,
        args,
        {
          cwd: this.root,
          timeout: this.timeoutMs,
          maxBuffer: this.maxOutputBytes,
          shell: false,
          env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, // scrubbed: no inherited secrets
        },
        (err, stdout, stderr) => {
          resolveP({
            stdout: stdout ?? "",
            stderr: stderr ?? "",
            code: err ? (typeof err.code === "number" ? err.code : 1) : 0,
            err,
          });
        },
      );
    });
    const out = {
      command, args, code,
      stdout: stdout.slice(0, this.maxOutputBytes),
      stderr: stderr.slice(0, 4096),
      ms: Date.now() - started,
    };
    out.evidence = { ref: `shell:${command}:${code}:${sha256(out.stdout).slice(0, 16)}` };
    if (code !== 0) throw Object.assign(new SandboxError(`${command} exited ${code}: ${out.stderr.trim()}`), { result: out });
    return out;
  }
}
