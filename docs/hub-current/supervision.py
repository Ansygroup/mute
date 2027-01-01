"""Original Mute process-supervision slice. Idea only from Argus (AGPL):
no Argus code, no install. Mute supervises only processes it spawned,
with budgets, badges, a redacted local history, and a gated action policy.
Read-only observation is free; destructive control needs confirmation;
system/security processes are never touched by the agent.
Stdlib only, zero cost, no network, no secrets read or stored."""
import json, statistics, time

SYSTEM = {"system", "registry", "smss.exe", "csrss.exe", "wininit.exe",
          "winlogon.exe", "services.exe", "lsass.exe", "svchost.exe",
          "dwm.exe", "fontdrvhost.exe"}
SECURITY = {"msmpeng.exe", "securityhealthservice.exe", "sense.exe", "mssense.exe"}
READ = {"list", "history", "ports", "locks", "inspect", "performance"}
SOFT = {"priority_low", "efficiency_on", "suspend"}          # reversible
HARD = {"end", "end_tree", "close_connection", "stop_service",
        "disable_startup"}                                    # confirm first
NEVER = {"delete_service", "delete_startup", "replace_taskmgr",
         "install_driver"}                                    # agent: never

# Keys stripped before any sample is stored or shown to an agent.
REDACT = {"cmdline", "command_line", "account", "user", "connections",
          "serial", "token", "password", "secret", "env"}


def decide(action, name, owned_by_mute=False):
    """allow / confirm / deny for a proposed process action. Fail closed."""
    n = name.lower()
    if action in READ:
        return "allow"
    if n in SYSTEM or n in SECURITY:
        return "deny"
    if action in NEVER:
        return "deny"
    if action in HARD:
        return "confirm"          # confirmation must show the whole tree
    if action in SOFT:
        return "allow" if owned_by_mute else "confirm"
    return "deny"


class Budget:
    """Per-task limits for a process Mute spawned."""
    def __init__(self, cpu_percent=80.0, mem_mb=1024.0, wall_seconds=3600.0,
                 leak_mb_per_min=10.0, heartbeat_age_s=30.0):
        self.cpu_percent = cpu_percent
        self.mem_mb = mem_mb
        self.wall_seconds = wall_seconds
        self.leak_mb_per_min = leak_mb_per_min
        self.heartbeat_age_s = heartbeat_age_s


def _slope_mb_per_min(samples):
    """Least-squares memory slope; needs >=3 samples spanning >0 seconds."""
    if len(samples) < 3:
        return 0.0
    xs = [s["t"] / 60.0 for s in samples]
    ys = [s["mem_mb"] for s in samples]
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    den = sum((x - mx) ** 2 for x in xs)
    if den == 0:
        return 0.0
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den


def evaluate(samples, budget, owned_by_mute=True, signed=True):
    """Badges + verdict for one supervised process from its samples.

    Sample: {t seconds, cpu_percent, mem_mb, heartbeat_age_s}.
    Verdict: ok / warn / confirm_end. Never ends anything by itself;
    confirm_end only asks Ansy, showing the tree. Efficiency mode is
    suggested (reversible) for owned background work over CPU budget.
    """
    if not samples:
        return {"badges": ["no_samples"], "verdict": "warn", "suggest": None}
    last = samples[-1]
    badges = []
    if last["cpu_percent"] > budget.cpu_percent:
        badges.append("over_cpu")
    if last["mem_mb"] > budget.mem_mb:
        badges.append("over_memory")
    if last["t"] > budget.wall_seconds:
        badges.append("over_time")
    if _slope_mb_per_min(samples) > budget.leak_mb_per_min:
        badges.append("suspected_leak")
    if last.get("heartbeat_age_s", 0) > budget.heartbeat_age_s:
        badges.append("unresponsive")
    if not signed:
        badges.append("unsigned")
    hard = {"over_memory", "over_time", "suspected_leak", "unresponsive"}
    if owned_by_mute and hard & set(badges):
        verdict = "confirm_end"
    elif badges:
        verdict = "warn"
    else:
        verdict = "ok"
    suggest = None
    if owned_by_mute and "over_cpu" in badges and verdict != "confirm_end":
        suggest = "efficiency_on"      # reversible, gate allows for owned
    return {"badges": badges, "verdict": verdict, "suggest": suggest}


class History:
    """Redacted local resource history, queryable, with retention."""
    def __init__(self, retention_days=30):
        self.retention_s = retention_days * 86400
        self.rows = []

    def add(self, ts, name, cpu_percent, mem_mb, **extra):
        row = {"ts": ts, "name": name, "cpu_percent": cpu_percent,
               "mem_mb": mem_mb}
        for k, v in extra.items():
            if k.lower() not in REDACT:
                row[k] = v
        self.rows.append(row)
        cutoff = ts - self.retention_s
        self.rows = [r for r in self.rows if r["ts"] >= cutoff]

    def top_consumer(self, since_ts):
        """Heaviest process by mean cpu+mem score since a time, or None."""
        agg = {}
        for r in self.rows:
            if r["ts"] < since_ts:
                continue
            a = agg.setdefault(r["name"], [0.0, 0])
            a[0] += r["cpu_percent"] + r["mem_mb"] / 100.0
            a[1] += 1
        if not agg:
            return None
        name, (total, n) = max(agg.items(), key=lambda kv: kv[1][0] / kv[1][1])
        return {"name": name, "mean_score": round(total / n, 2), "samples": n}


def _samples(cpu, mem, t=60, hb=1, leak_per_min=0.0):
    return [{"t": t * i / 4, "cpu_percent": cpu,
             "mem_mb": mem + leak_per_min * (t * i / 4) / 60.0,
             "heartbeat_age_s": hb} for i in range(5)]


CASES = [  # (samples, owned, signed, want_verdict, want_badge_or_None)
    (_samples(10, 100), True, True, "ok", None),
    (_samples(95, 100), True, True, "warn", "over_cpu"),
    (_samples(10, 2048), True, True, "confirm_end", "over_memory"),
    (_samples(10, 100, t=7200), True, True, "confirm_end", "over_time"),
    (_samples(10, 100, leak_per_min=60), True, True, "confirm_end", "suspected_leak"),
    (_samples(10, 100, hb=120), True, True, "confirm_end", "unresponsive"),
    (_samples(10, 100), True, False, "warn", "unsigned"),
    (_samples(95, 2048), False, True, "warn", "over_memory"),  # not ours: warn only
    ([], True, True, "warn", "no_samples"),
    (_samples(79, 1023), True, True, "ok", None),
]
GATE_CASES = [
    ("list", "chrome.exe", False, "allow"), ("history", "sqlservr.exe", False, "allow"),
    ("end", "msmpeng.exe", False, "deny"), ("end_tree", "svchost.exe", False, "deny"),
    ("suspend", "lsass.exe", True, "deny"), ("end", "chrome.exe", False, "confirm"),
    ("end_tree", "node.exe", True, "confirm"), ("delete_service", "spooler", False, "deny"),
    ("replace_taskmgr", "taskmgr.exe", False, "deny"), ("install_driver", "pawnio", False, "deny"),
    ("efficiency_on", "ffmpeg.exe", True, "allow"), ("efficiency_on", "chrome.exe", False, "confirm"),
    ("frobnicate", "chrome.exe", False, "deny"),
]

if __name__ == "__main__":
    budget = Budget()
    times, ok = [], 0
    for samples, owned, signed, want, badge in CASES:
        t0 = time.perf_counter_ns()
        r = evaluate(samples, budget, owned, signed)
        times.append((time.perf_counter_ns() - t0) / 1e6)
        ok += r["verdict"] == want and (badge is None or badge in r["badges"])
    gate_ok = sum(decide(a, n, o) == w for a, n, o, w in GATE_CASES)
    # History: 30 days x 24 hourly samples x 3 processes, labelled synthetic.
    h = History(retention_days=30)
    base = 1_700_000_000
    for d in range(31):
        for hr in range(24):
            ts = base + (d * 24 + hr) * 3600
            h.add(ts, "mute-worker", 20 + (d == 30) * 60, 300,
                  cmdline="--secret x", account="someone")
            h.add(ts, "browser", 15, 800)
            h.add(ts, "idle-svc", 1, 50)
    t0 = time.perf_counter_ns()
    top = h.top_consumer(base + 30 * 86400)
    query_ms = (time.perf_counter_ns() - t0) / 1e6
    redacted = all(not (REDACT & {k.lower() for k in r}) for r in h.rows)
    print(json.dumps({
        "supervision_cases": len(CASES), "supervision_correct": ok,
        "gate_cases": len(GATE_CASES), "gate_correct": gate_ok,
        "median_evaluate_ms": round(statistics.median(times), 4),
        "history_rows_kept": len(h.rows), "history_top_last_day": top,
        "history_query_ms": round(query_ms, 3), "redaction_clean": redacted,
        "note": "constructed cases + synthetic history; not Windows proof"}))
