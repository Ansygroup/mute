"""Swarm Rebuild — original slice, idea only, no third-party code.

Model (written from scratch for this task):
  scan a project -> surfaces with visible indicators -> dependency tasks
  -> workers claim READY tasks only -> deterministic rebuild artifacts
  -> optional per-surface drawing that never affects result or order.

Safety semantics:
  * A stop signal is checked by every worker before and during a task;
    an aborted task is never marked done.
  * A fallen (crashed) worker never completes its task; the task stays
    not-done (optionally requeued for a different worker).
  * Drawing is a pure read of state; disabling it changes nothing.
"""
from __future__ import annotations

import hashlib
import os
import re
import threading
import time
from dataclasses import dataclass, field

DEPENDS_RE = re.compile(r"^\s*(?:#|//|--)\s*depends:\s*([A-Za-z0-9_./-]+)\s*$")
KIND_BY_EXT = {".py": "code", ".md": "doc", ".txt": "doc", ".json": "data",
               ".toml": "data", ".rs": "code", ".js": "code", ".ts": "code"}


# ---------------------------------------------------------------- scan
@dataclass
class Surface:
    name: str            # relative path, posix style
    kind: str
    size_bytes: int
    lines: int
    blank_lines: int
    comment_lines: int
    depth: int
    sha12: str
    depends: list = field(default_factory=list)

    def indicators(self) -> dict:
        """Many visible indicators for one surface (cheap, no body)."""
        return {
            "name": self.name, "kind": self.kind, "bytes": self.size_bytes,
            "lines": self.lines, "blank": self.blank_lines,
            "comments": self.comment_lines, "depth": self.depth,
            "sha12": self.sha12, "depends": list(self.depends),
            "density": round(self.lines / max(1, self.size_bytes) * 1000, 2),
        }


def scan_project(root: str) -> list:
    """Walk a project directory and return surfaces sorted by name."""
    surfaces = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for fn in sorted(filenames):
            if fn.startswith("."):
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            with open(full, "rb") as fh:
                raw = fh.read()
            text = raw.decode("utf-8", errors="replace")
            lines = text.splitlines()
            depends = []
            for line in lines:
                m = DEPENDS_RE.match(line)
                if m:
                    depends.append(m.group(1))
            surfaces.append(Surface(
                name=rel,
                kind=KIND_BY_EXT.get(os.path.splitext(fn)[1].lower(), "other"),
                size_bytes=len(raw), lines=len(lines),
                blank_lines=sum(1 for l in lines if not l.strip()),
                comment_lines=sum(1 for l in lines
                                  if l.strip().startswith(("#", "//", "--"))),
                depth=rel.count("/"),
                sha12=hashlib.sha256(raw).hexdigest()[:12],
                depends=sorted(set(depends)),
            ))
    return sorted(surfaces, key=lambda s: s.name)


# ---------------------------------------------------------------- tasks
PENDING, RUNNING, DONE, ABORTED, FAILED = (
    "pending", "running", "done", "aborted", "failed")


@dataclass
class Task:
    name: str
    depends: list
    status: str = PENDING
    attempts: int = 0
    completed_by: str | None = None
    artifact: str | None = None


class StopToken:
    """Stop signal shared by all workers."""
    def __init__(self):
        self._event = threading.Event()
        self.reason = ""

    def stop(self, reason="stop requested"):
        self.reason = reason
        self._event.set()

    @property
    def stopped(self) -> bool:
        return self._event.is_set()


class WorkerFell(Exception):
    pass


@dataclass
class Worker:
    wid: str
    alive: bool = True
    done_count: int = 0
    saw_stop: bool = False


class Swarm:
    """Deterministic wave scheduler.

    Each wave: ready tasks (all deps DONE) sorted by name are assigned to
    alive workers sorted by id. Results are recorded in assignment order,
    so completion order is reproducible and drawing cannot perturb it.
    """

    def __init__(self, root, surfaces, workers=3, draw=True,
                 stop_token=None, crash_on=None, max_retries=0,
                 on_task_done=None):
        self.root = root
        self.surfaces = {s.name: s for s in surfaces}
        known = set(self.surfaces)
        self.tasks = {
            s.name: Task(s.name, [d for d in s.depends if d in known])
            for s in surfaces
        }
        self.workers = [Worker(f"w{i+1}") for i in range(max(1, workers))]
        self.draw_enabled = draw
        self.stop = stop_token or StopToken()
        self.crash_on = dict(crash_on or {})   # task name -> worker id that falls
        self.max_retries = max_retries
        self.on_task_done = on_task_done
        self.completion_order: list = []
        self.drawings: dict = {}
        self.log: list = []

    # -- readiness: workers take ONLY ready tasks ---------------------
    def ready_tasks(self):
        ready = [t for t in self.tasks.values()
                 if t.status == PENDING
                 and all(self.tasks[d].status == DONE for d in t.depends)]
        return sorted(ready, key=lambda t: t.name)

    def blocked_tasks(self):
        return sorted(t.name for t in self.tasks.values()
                      if t.status == PENDING and t not in self.ready_tasks())

    # -- drawing: pure read, per surface ------------------------------
    def draw_surface(self, surface: Surface, status: str) -> str:
        bar_len = min(40, surface.lines)
        bar = "█" * bar_len + "░" * (40 - bar_len)
        glyph = {DONE: "✓", RUNNING: "▶", PENDING: "·",
                 ABORTED: "■", FAILED: "✗"}.get(status, "?")
        return (f"{glyph} {surface.name:<28} [{bar}] "
                f"L={surface.lines} B={surface.size_bytes} "
                f"sha={surface.sha12} deps={len(surface.depends)} {status}")

    def draw_all(self) -> str:
        if not self.draw_enabled:
            return ""
        lines = [self.draw_surface(self.surfaces[n], self.tasks[n].status)
                 for n in sorted(self.surfaces)]
        return "\n".join(lines)

    # -- one worker executing one task --------------------------------
    def _execute(self, worker: Worker, task: Task) -> str:
        """Returns DONE / ABORTED / FAILED. Never fakes completion."""
        if self.stop.stopped:            # stop reaches the worker
            worker.saw_stop = True
            return ABORTED
        if self.crash_on.get(task.name) == worker.wid:
            worker.alive = False          # worker fell mid-task
            raise WorkerFell(f"{worker.wid} fell on {task.name}")
        path = os.path.join(self.root, task.name)
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            src_lines = fh.read().splitlines()
        out = [f"# rebuilt-from {task.name} sha12={self.surfaces[task.name].sha12}"]
        for line in src_lines:            # chunked: stop checked per line
            if self.stop.stopped:
                worker.saw_stop = True
                return ABORTED            # partial work discarded
            out.append(line.rstrip())
        out.append(f"# end {task.name}")
        task.artifact = "\n".join(out) + "\n"
        return DONE

    def run(self) -> dict:
        started = time.perf_counter()
        while True:
            if self.stop.stopped:
                for w in self.workers:
                    if w.alive:
                        w.saw_stop = True
                self.log.append(f"stop: {self.stop.reason}")
                break
            ready = self.ready_tasks()
            alive = [w for w in self.workers if w.alive]
            if not ready or not alive:
                break
            wave = list(zip(alive, ready))     # deterministic assignment
            for worker, task in wave:
                if self.stop.stopped:
                    worker.saw_stop = True
                    self.log.append(f"{worker.wid} saw stop before {task.name}")
                    continue                    # task stays PENDING
                task.status = RUNNING
                task.attempts += 1
                if self.draw_enabled:           # drawing is read-only
                    self.drawings[task.name] = self.draw_surface(
                        self.surfaces[task.name], RUNNING)
                try:
                    outcome = self._execute(worker, task)
                except WorkerFell as exc:
                    # Fallen worker does NOT complete the task.
                    task.artifact = None
                    task.completed_by = None
                    task.status = (PENDING if task.attempts <= self.max_retries
                                   else FAILED)
                    self.log.append(f"{exc}; task {task.status}, not done")
                    continue
                if outcome == DONE:
                    task.status = DONE
                    task.completed_by = worker.wid
                    worker.done_count += 1
                    self.completion_order.append(task.name)
                    if self.on_task_done:
                        self.on_task_done(task.name, self)
                else:                           # ABORTED by stop
                    task.status = ABORTED
                    task.artifact = None
                    self.log.append(f"{task.name} aborted, not done")
            # loop: recompute readiness; dependents unlock only on DONE
        elapsed = time.perf_counter() - started
        return self.result(elapsed)

    def result(self, elapsed=0.0) -> dict:
        artifacts = {n: t.artifact for n, t in sorted(self.tasks.items())
                     if t.status == DONE and t.artifact is not None}
        digest = hashlib.sha256()
        for name in self.completion_order:      # order is part of result
            digest.update(name.encode())
            digest.update(artifacts[name].encode())
        return {
            "completion_order": list(self.completion_order),
            "artifacts": artifacts,
            "result_sha256": digest.hexdigest(),
            "statuses": {n: t.status for n, t in sorted(self.tasks.items())},
            "workers": {w.wid: {"alive": w.alive, "done": w.done_count,
                                "saw_stop": w.saw_stop}
                        for w in self.workers},
            "drawings": dict(self.drawings),
            "log": list(self.log),
            "elapsed_s": round(elapsed, 6),
        }


def rebuild(root, workers=3, draw=True, **kw):
    surfaces = scan_project(root)
    swarm = Swarm(root, surfaces, workers=workers, draw=draw, **kw)
    result = swarm.run()
    result["surfaces"] = [s.indicators() for s in surfaces]
    result["board"] = swarm.draw_all()
    return result
