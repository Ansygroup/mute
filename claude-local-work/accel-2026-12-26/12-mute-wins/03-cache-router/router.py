"""Mute cache + small/big model router — original, local-only, stdlib only.

Design (cheapest correct path first):
  1. Content-hash cache      -> 0 model calls on a hit.
  2. Deterministic rules     -> 0 model calls (template / calc / format / lookup).
  3. Small model stand-in    -> simple tasks; batched when independent.
  4. Big model, at most once -> judgment / composition; batched when
     independent and unprotected, never retried, never escalated into.

Hard rules:
  * Protected segments (approvals, evidence, verbatim user text) are NEVER
    compressed, truncated, summarised, or stored in the cache. They are passed
    byte-for-byte, or the request is denied. A task carrying protected
    segments bypasses the cache entirely (neither read nor written).
  * Budget is fail-closed: if the pre-flight estimate would exceed the call,
    big-call, or context-byte budget, no model is called at all. Cache hits
    and rule results cost nothing and remain available when budget is spent.
  * Only non-protected context may be reduced: de-duplication, relevance
    selection (token overlap), and per-snippet byte caps.

The model stand-ins are deterministic local functions. They exist so call
counts and context bytes can be measured on synthetic tasks; they make no
claim about real tokens, latency, quality, or money.
"""
from __future__ import annotations

import ast
import hashlib
import json
import operator
import re
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from string import Template
from typing import Callable, Optional

PROTECTED_KINDS = ("approval", "evidence", "user_text")
LABELS = ("billing", "bug", "feature", "question", "urgent")
_TOKEN_RE = re.compile(r"[a-z0-9]+")
_COMPLEX_MARKERS = (
    "judge", "decide", "compose", "compare", "plan", "why", "tradeoff",
    "trade-off", "recommend", "design", "argue", "evaluate", "strategy",
)
_SIMPLE_MARKERS = (
    "classify", "extract", "label", "summarize", "summarise", "translate",
    "list", "name", "count", "yes or no",
)


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _tokens(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(text.lower()))


# --------------------------------------------------------------------------
# Task / result types
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class Protected:
    """A segment that must travel verbatim and never enter the cache."""
    kind: str  # one of PROTECTED_KINDS
    label: str
    text: str

    def __post_init__(self) -> None:
        if self.kind not in PROTECTED_KINDS:
            raise ValueError(f"unknown protected kind: {self.kind!r}")


@dataclass(frozen=True)
class Task:
    kind: str  # template|calc|format_list|lookup|auto
    text: str
    snippets: tuple[str, ...] = ()
    protected: tuple[Protected, ...] = ()
    fields: tuple[tuple[str, str], ...] = ()       # template fields
    table: tuple[tuple[str, str], ...] = ()        # lookup table
    deps: tuple[tuple[str, str], ...] = ()         # dependency name -> version
    tags: tuple[str, ...] = ()

    def cache_key(self) -> str:
        canonical = json.dumps(
            {
                "kind": self.kind,
                "text": self.text,
                "snippets": [_sha(s) for s in self.snippets],
                "fields": sorted(self.fields),
                "table": sorted(self.table),
                "deps": sorted(self.deps),
            },
            sort_keys=True, separators=(",", ":"),
        )
        return _sha(canonical)


@dataclass
class Result:
    output: Optional[str]
    tier: str            # cache|rule|small|big|denied
    reason: str
    context_bytes: int = 0   # bytes actually sent to a model (0 if none)
    cache_hit: bool = False


# --------------------------------------------------------------------------
# Deterministic model stand-ins (counted, offline, no network)
# --------------------------------------------------------------------------

class MockModel:
    def __init__(self, name: str) -> None:
        self.name = name
        self.calls = 0
        self.context_bytes = 0
        self.contexts: list[str] = []  # kept for tests / verbatim checks

    def __call__(self, context: str) -> str:
        self.calls += 1
        self.context_bytes += len(context.encode("utf-8"))
        self.contexts.append(context)
        if "=== TASK " in context:
            # Batched call: structured per-item output, one line per task,
            # simulating a real model's numbered-list response.
            sections = re.split(r"=== TASK (\d+) ===\n", context)[1:]
            lines = []
            for num, body in zip(sections[::2], sections[1::2]):
                lines.append(f"{num}: {self._respond(body)}")
            return "\n".join(lines)
        return self._respond(context)

    def _respond(self, context: str) -> str:
        digest = _sha(context)[:12]
        if self.name == "small":
            # Deterministic "simple task" behaviour: label by keyword, else
            # return the first sentence of the task line.
            low = context.lower()
            for label in LABELS:
                if label in low:
                    return f"label:{label}"
            first = context.split(".")[0].strip().splitlines()[-1][:80]
            return f"small:{first}"
        return f"judgment[{digest}]: composed from {len(context)} chars of context"


# --------------------------------------------------------------------------
# Content-hash cache with invalidation
# --------------------------------------------------------------------------

@dataclass
class _Entry:
    output: str
    tier: str
    stored_at: float
    tags: frozenset[str]
    deps: frozenset[str]
    size: int


class ContentCache:
    """LRU cache keyed by content hash.

    Invalidation paths: TTL expiry, explicit key/tag/dependency invalidation,
    and dependency-version change (the version is inside the key, so a bump
    is a natural miss). Bounded by entry count and total stored bytes.
    """

    def __init__(self, max_entries: int = 512, max_bytes: int = 1 << 20,
                 ttl_seconds: Optional[float] = None,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self.ttl = ttl_seconds
        self._clock = clock
        self._store: OrderedDict[str, _Entry] = OrderedDict()
        self._bytes = 0
        self.hits = self.misses = self.evictions = self.invalidations = 0

    def get(self, key: str) -> Optional[_Entry]:
        entry = self._store.get(key)
        if entry is None:
            self.misses += 1
            return None
        if self.ttl is not None and self._clock() - entry.stored_at > self.ttl:
            self._drop(key)
            self.invalidations += 1
            self.misses += 1
            return None
        self._store.move_to_end(key)
        self.hits += 1
        return entry

    def put(self, key: str, output: str, tier: str,
            tags: frozenset[str], deps: frozenset[str]) -> None:
        size = len(output.encode("utf-8"))
        if size > self.max_bytes:
            return  # never store an entry that alone busts the bound
        if key in self._store:
            self._drop(key)
        self._store[key] = _Entry(output, tier, self._clock(), tags, deps, size)
        self._bytes += size
        while len(self._store) > self.max_entries or self._bytes > self.max_bytes:
            self._drop(next(iter(self._store)))  # LRU eviction
            self.evictions += 1

    def _drop(self, key: str) -> None:
        self._bytes -= self._store.pop(key).size

    def invalidate_key(self, key: str) -> bool:
        if key in self._store:
            self._drop(key)
            self.invalidations += 1
            return True
        return False

    def invalidate_tag(self, tag: str) -> int:
        return self._invalidate(lambda e: tag in e.tags)

    def invalidate_dep(self, dep: str) -> int:
        return self._invalidate(lambda e: dep in e.deps)

    def _invalidate(self, pred: Callable[[_Entry], bool]) -> int:
        keys = [k for k, e in self._store.items() if pred(e)]
        for k in keys:
            self._drop(k)
        self.invalidations += len(keys)
        return len(keys)

    def __len__(self) -> int:
        return len(self._store)

    def dump_outputs(self) -> list[str]:
        """Stored outputs only — used by tests to prove protected text absent."""
        return [e.output for e in self._store.values()]


# --------------------------------------------------------------------------
# Rules (no model)
# --------------------------------------------------------------------------

_OPS = {ast.Add: operator.add, ast.Sub: operator.sub,
        ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.USub: operator.neg, ast.UAdd: operator.pos}


def _safe_calc(expr: str) -> float:
    """Arithmetic over numbers only, via AST whitelist. No names, no calls."""
    def ev(node: ast.AST) -> float:
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.left), ev(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.operand))
        raise ValueError(f"disallowed expression element: {type(node).__name__}")
    return ev(ast.parse(expr, mode="eval"))


def run_rule(task: Task) -> Optional[str]:
    """Return a deterministic result, or None to fall through to a model."""
    if task.kind == "template":
        return Template(task.text).safe_substitute(dict(task.fields))
    if task.kind == "calc":
        value = _safe_calc(task.text)
        return str(int(value)) if value == int(value) else repr(value)
    if task.kind == "format_list":
        items = [ln.strip() for ln in task.text.splitlines() if ln.strip()]
        return "\n".join(f"- {item}" for item in items)
    if task.kind == "lookup":
        return dict(task.table).get(task.text)  # miss -> fall through
    if task.kind == "auto":
        # Abstaining keyword classifier: fires ONLY when exactly one known
        # label is present. Zero or several labels = ambiguous -> the small
        # model decides. A rule that guesses is worse than a model call.
        low = task.text.lower()
        if low.startswith(("classify", "label")):
            found = [lbl for lbl in LABELS if lbl in _tokens(low)]
            if len(found) == 1:
                return f"label:{found[0]}"
    return None


# --------------------------------------------------------------------------
# Routing + context assembly + budget
# --------------------------------------------------------------------------

@dataclass
class Budget:
    """Cumulative, fail-closed. Checked before any model call is made."""
    max_calls: int = 100
    max_big_calls: int = 20
    max_context_bytes: int = 200_000
    calls: int = 0
    big_calls: int = 0
    context_bytes: int = 0

    def check(self, tier: str, est_bytes: int) -> Optional[str]:
        if self.calls + 1 > self.max_calls:
            return "call budget exhausted"
        if tier == "big" and self.big_calls + 1 > self.max_big_calls:
            return "big-call budget exhausted"
        if self.context_bytes + est_bytes > self.max_context_bytes:
            return "context-byte budget would be exceeded"
        return None

    def charge(self, tier: str, n_bytes: int) -> None:
        self.calls += 1
        self.context_bytes += n_bytes
        if tier == "big":
            self.big_calls += 1


def classify(task: Task) -> tuple[str, str]:
    """Deterministic small/big decision with an explainable reason."""
    low = task.text.lower()
    complex_hits = [m for m in _COMPLEX_MARKERS if m in low]
    simple_hits = [m for m in _SIMPLE_MARKERS if m in low]
    if complex_hits:
        return "big", f"complex marker(s): {','.join(complex_hits)}"
    if simple_hits and len(task.text) <= 280:
        return "small", f"simple marker(s): {','.join(simple_hits)}"
    if len(task.text) > 600:
        return "big", "long task text (>600 chars)"
    return "small", "default: short, no complex marker"


def assemble_context(task: Task, tier: str,
                     snippet_cap_bytes: int = 400) -> str:
    """Minimal context: relevant snippets only, protected segments verbatim.

    Non-protected snippets are de-duplicated, ranked by token overlap with
    the task, capped in count (small: 2, big: 4) and per-snippet bytes.
    Protected segments are appended exactly as given — never capped.
    """
    top_k = 2 if tier == "small" else 4
    task_tokens = _tokens(task.text)
    seen: set[str] = set()
    scored: list[tuple[int, int, str]] = []
    for idx, snippet in enumerate(task.snippets):
        h = _sha(snippet)
        if h in seen:
            continue
        seen.add(h)
        overlap = len(task_tokens & _tokens(snippet))
        scored.append((overlap, -idx, snippet))
    scored.sort(reverse=True)
    kept = [s for overlap, _, s in scored[:top_k] if overlap > 0]
    if not kept and scored:
        kept = [scored[0][2]]  # never send a model zero grounding if we have any

    parts = [f"TASK: {task.text}"]
    for snippet in kept:
        raw = snippet.encode("utf-8")
        if len(raw) > snippet_cap_bytes:
            snippet = raw[:snippet_cap_bytes].decode("utf-8", "ignore") + "…[truncated]"
        parts.append(f"CONTEXT: {snippet}")
    for seg in task.protected:
        parts.append(f"[{seg.kind}:{seg.label}]\n{seg.text}\n[/{seg.kind}]")
    return "\n".join(parts)


class Router:
    def __init__(self, cache: Optional[ContentCache] = None,
                 budget: Optional[Budget] = None,
                 small: Optional[MockModel] = None,
                 big: Optional[MockModel] = None) -> None:
        # NB: `cache or ...` would be a bug — an empty cache is falsy
        # (len 0) and would silently be replaced. Test caught this.
        self.cache = cache if cache is not None else ContentCache()
        self.budget = budget if budget is not None else Budget()
        self.small = small if small is not None else MockModel("small")
        self.big = big if big is not None else MockModel("big")

    def _pre_model(self, task: Task) -> Optional[Result]:
        """Layers 1-2: cache, then rules. None means a model is needed.

        Cache is skipped entirely when protected segments are present;
        protected tasks may still get a rule result, never stored.
        """
        has_protected = bool(task.protected)
        if not has_protected:
            entry = self.cache.get(task.cache_key())
            if entry is not None:
                return Result(entry.output, "cache", "content-hash hit",
                              cache_hit=True)
        try:
            ruled = run_rule(task)
        except (ValueError, SyntaxError, ZeroDivisionError) as exc:
            return Result(None, "denied", f"rule rejected input: {exc}")
        if ruled is not None:
            if not has_protected:
                self._store(task.cache_key(), ruled, "rule", task)
            return Result(ruled, "rule", f"deterministic rule: {task.kind}")
        return None

    def route(self, task: Task) -> Result:
        pre = self._pre_model(task)
        if pre is not None:
            return pre
        # Small once, or big exactly once. No retries, no escalation
        # chain: the tier is chosen up front and called at most once.
        tier, reason = classify(task)
        context = assemble_context(task, tier)
        est = len(context.encode("utf-8"))
        denial = self.budget.check(tier, est)
        if denial is not None:
            return Result(None, "denied", f"fail-closed: {denial}")
        model = self.small if tier == "small" else self.big
        output = model(context)
        self.budget.charge(tier, est)
        if not task.protected:
            self._store(task.cache_key(), output, tier, task)
        return Result(output, tier, reason, context_bytes=est)

    def route_batch(self, tasks: list[Task],
                    batch_size: int = 4) -> list[Result]:
        """Amortise independent model tasks into shared calls.

        Contract:
          * Cache/rule layers run per task first (free).
          * Identical tasks inside one batch are de-duplicated by content
            hash — routed once, copies reported as cache hits.
          * Protected tasks are NEVER batched (verbatim isolation) and
            never de-duplicated; each routes individually.
          * Remaining tasks group by tier; each chunk of <= batch_size is
            ONE model call with numbered sections and structured output.
            Every task is in at most one chunk, so big involvement per
            task stays <= 1.
          * Budget is checked per chunk before the call; a denied chunk
            denies all its tasks and calls nothing (all-or-nothing).
        """
        results: list[Optional[Result]] = [None] * len(tasks)
        pending: dict[str, tuple[Task, list[int]]] = {}
        for idx, task in enumerate(tasks):
            if task.protected:
                results[idx] = self.route(task)
                continue
            key = task.cache_key()
            if key in pending:
                pending[key][1].append(idx)
                continue
            pre = self._pre_model(task)
            if pre is not None:
                results[idx] = pre
            else:
                pending[key] = (task, [idx])

        by_tier: dict[str, list[tuple[str, Task, list[int]]]] = {}
        for key, (task, idxs) in pending.items():
            tier, _ = classify(task)
            by_tier.setdefault(tier, []).append((key, task, idxs))

        for tier, items in by_tier.items():
            model = self.small if tier == "small" else self.big
            for start in range(0, len(items), batch_size):
                chunk = items[start:start + batch_size]
                context = "\n".join(
                    f"=== TASK {n} ===\n{assemble_context(task, tier)}"
                    for n, (_, task, _) in enumerate(chunk))
                est = len(context.encode("utf-8"))
                denial = self.budget.check(tier, est)
                if denial is not None:
                    for _, _, idxs in chunk:
                        for idx in idxs:
                            results[idx] = Result(
                                None, "denied", f"fail-closed: {denial}")
                    continue
                raw = model(context)
                self.budget.charge(tier, est)  # one call for the chunk
                outputs = dict(re.findall(r"^(\d+): (.*)$", raw, re.M))
                share, extra = divmod(est, len(chunk))
                for n, (key, task, idxs) in enumerate(chunk):
                    output = outputs.get(str(n), "")
                    self._store(key, output, tier, task)
                    results[idxs[0]] = Result(
                        output, tier,
                        f"batched x{len(chunk)} ({classify(task)[1]})",
                        context_bytes=share + (extra if n == 0 else 0))
                    for idx in idxs[1:]:
                        results[idx] = Result(output, "cache",
                                              "intra-batch dedupe",
                                              cache_hit=True)
        return [r for r in results if r is not None]

    def _store(self, key: str, output: str, tier: str, task: Task) -> None:
        self.cache.put(key, output, tier,
                       frozenset(task.tags),
                       frozenset(name for name, _ in task.deps))
