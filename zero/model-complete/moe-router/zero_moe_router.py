#!/usr/bin/env python3
"""zero_moe_router_budget -- original, stdlib-only, local.

Idea only (research note 2026-12-29 item 1, MobileMoE shape): an
always-on shared expert for the instant reply plus at most 8 routed
specialists, INT4 weights. No code, weights, prompts or formats copied
from any paper/project; this is a small budget router written for
Zero / Mute / Mute Phone.

What it does
------------
Given candidate specialist scores (e.g. from zero_graph.route(), whose
derivatives map 1:1 -- see README) and explicit budgets, it picks:

  * the shared expert ("core") -- ALWAYS, first, for instant reply;
  * at most 2 routed specialists, and only while ALL budgets hold:
      - RAM: shared + resident specialists <= ram_budget_mb
      - battery: low battery (not charging) caps/drops specialists
      - thermal: serious caps at 1, critical drops to shared-only
      - energy: per-task energy budget vs synthetic specialist cost
  * LRU residency: loaded specialists stay resident; loading a new one
    evicts the coldest non-selected specialist until it fits. A
    specialist that cannot fit even after evicting everything else is
    dropped (graceful degrade), never forced.
  * prefetch: predicts the next specialist from the current task type
    (synthetic transition table) and loads it ONLY if it fits without
    evicting anything and battery/thermal allow. Prefetch never evicts.
  * never loads all 8 specialists: selection is capped at 2 per task
    and residency is capped by the RAM budget.

Honest limits: every size / energy / transition number below is a
SYNTHETIC planning estimate, labelled as such, NOT a measured model
size and NOT a claim about any real weights. Routing time and
resident-MB accounting in bench.py are measured locally; the MB values
themselves are arithmetic on the synthetic table. No network, no
secrets, no execution of ingested content.
"""
import argparse
import json
import math
import sys
from collections import OrderedDict

# ------------------------------------------------------------ tables
# SYNTHETIC estimates only. params_b is invented for planning;
# int4_mb = params_b * 1000 / 2 (INT4 = 0.5 byte/param, idea from the
# research note); ram_mb adds a synthetic KV-cache + runtime allowance.
# ram_mb intentionally matches zero_graph.DERIVATIVES planning values
# so the two routers agree on budgets until real weights are measured.
SHARED = {"name": "core", "params_b": 0.35, "int4_mb": 175,
          "ram_mb": 256, "energy_units": 1.0}

SPECIALISTS = {  # exactly 8 routed specialists, zero_graph names
    "security": {"params_b": 0.30, "int4_mb": 150, "ram_mb": 384,
                 "energy_units": 1.4},
    "code":     {"params_b": 0.45, "int4_mb": 225, "ram_mb": 512,
                 "energy_units": 1.8},
    "media":    {"params_b": 0.65, "int4_mb": 325, "ram_mb": 768,
                 "energy_units": 2.6},
    "game":     {"params_b": 0.85, "int4_mb": 425, "ram_mb": 1024,
                 "energy_units": 3.2},
    "research": {"params_b": 0.30, "int4_mb": 150, "ram_mb": 384,
                 "energy_units": 1.4},
    "creative": {"params_b": 0.40, "int4_mb": 200, "ram_mb": 512,
                 "energy_units": 1.7},
    "phone":    {"params_b": 0.20, "int4_mb": 100, "ram_mb": 256,
                 "energy_units": 1.0},
    "data":     {"params_b": 0.30, "int4_mb": 150, "ram_mb": 384,
                 "energy_units": 1.4},
}
assert len(SPECIALISTS) == 8
LOAD_ALL_MB = SHARED["ram_mb"] + sum(s["ram_mb"]
                                     for s in SPECIALISTS.values())

# Device profiles. ram_budget_mb is the slice Zero may use, NOT total
# device RAM (the OS + foreground app keep the rest). Synthetic policy.
DEVICES = {
    # iPhone 11 class: 4 GB total. Zero budget kept well under half so
    # the phone stays responsive; shared+game+code = 1792 > 1400, so
    # the heaviest pair degrades to one specialist here by design.
    "iphone11_4gb":  {"total_ram_mb": 4096,  "ram_budget_mb": 1400},
    "low_phone_2gb": {"total_ram_mb": 2048,  "ram_budget_mb": 700},
    "modern_phone":  {"total_ram_mb": 8192,  "ram_budget_mb": 2600},
    "laptop":        {"total_ram_mb": 16384, "ram_budget_mb": 4096},
    "big_zero":      {"total_ram_mb": 1 << 20, "ram_budget_mb": 1 << 20},
}

THERMAL = ("nominal", "fair", "serious", "critical")

# SYNTHETIC next-task transition guesses: task_type -> [(specialist,
# probability)] most likely first. Planning placeholders to be replaced
# by measured on-device counts; never uploaded anywhere.
TRANSITIONS = {
    "chat":     [("phone", 0.25), ("research", 0.20)],
    "code":     [("code", 0.62), ("security", 0.18), ("data", 0.10)],
    "security": [("security", 0.55), ("code", 0.25)],
    "media":    [("media", 0.58), ("creative", 0.22)],
    "game":     [("game", 0.60), ("media", 0.15), ("creative", 0.12)],
    "research": [("research", 0.50), ("data", 0.22)],
    "creative": [("creative", 0.52), ("media", 0.25)],
    "phone":    [("phone", 0.55), ("core", 0.30)],
    "data":     [("data", 0.55), ("research", 0.18), ("code", 0.12)],
}

# Policy thresholds (synthetic, tunable).
MIN_SCORE = 0.35          # below this a specialist is not worth loading
RESIDENT_BONUS = 1.15     # ranking only: prefer an already-resident
                          # specialist over a marginally higher-scored
                          # cold one -- a flash load costs far more
                          # than a 15% score gap (load cost itself is
                          # NOT measured here, see README gaps)
SECOND_RATIO = 0.55       # 2nd needs score >= ratio * 1st score
SECOND_COMPLEXITY = 0.45  # ...and a task complex enough to use it
PREFETCH_MIN_PROB = 0.50
MAX_RESIDENT = 4          # hard cap: residency never approaches all 8,
                          # even on laptop/big-Zero RAM budgets
BATTERY_SHARED_ONLY = 10  # % (not charging): shared expert only
BATTERY_MAX_ONE = 25      # % (not charging): at most 1 specialist
# Synthetic flash-load energy: loading weights is not free. Charged to
# energy_units in the turn the load happens (incl. prefetch), so the
# reported number is spent energy, not compute-only. NOT measured.
LOAD_ENERGY_PER_MB = 0.0005
# Anti-thrash: a specialist evicted within this many turns is not
# reloaded on a single alternating demand (game/media/code rotation
# would otherwise load+evict every turn). Consecutive repeat demand
# (a real switch) or waiting out the cooldown re-admits it.
RELOAD_COOLDOWN_TURNS = 8


def _finite(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) \
        and math.isfinite(x)


def _load_energy(name):
    return SPECIALISTS[name]["ram_mb"] * LOAD_ENERGY_PER_MB


def _cap(battery_pct, charging, thermal, battery_unknown=False):
    """Max routed specialists the power/thermal state allows + why.
    battery_pct here is already sanitised: unknown reads as critical."""
    if thermal == "critical":
        return 0, "thermal_critical"
    cap, why = 2, None
    if thermal == "serious":
        cap, why = 1, "thermal_serious"
    if not charging:
        if battery_pct <= BATTERY_SHARED_ONLY:
            return 0, ("battery_unknown" if battery_unknown
                       else "battery_critical")
        if battery_pct <= BATTERY_MAX_ONE and cap > 1:
            cap, why = 1, "battery_low"
    return cap, why


class MoeRouter:
    """Stateful LRU-residency router for one device. One instance per
    Zero process; route() is the only entry point. The shared expert
    is always resident and is never evicted or counted as routed."""

    def __init__(self, device="iphone11_4gb", ram_budget_mb=None):
        if device not in DEVICES:
            raise ValueError(f"unknown device: {device} "
                             f"(have {sorted(DEVICES)})")
        self.device = device
        self.ram_budget_mb = (ram_budget_mb if ram_budget_mb is not None
                              else DEVICES[device]["ram_budget_mb"])
        if not _finite(self.ram_budget_mb):
            raise ValueError("ram_budget_mb must be a finite number; "
                             "NaN/inf would silently mean unlimited")
        if self.ram_budget_mb < SHARED["ram_mb"]:
            raise ValueError("ram_budget_mb below shared expert size; "
                             "shared expert must always fit")
        self.resident = OrderedDict()   # name -> True, LRU..MRU order
        self.loads = self.evictions = self.prefetches = 0
        self.prefetch_used = 0
        self._prefetched = set()        # loaded by prefetch, not yet used
        self.peak_resident_mb = SHARED["ram_mb"]
        self._turn = 0
        self._evicted_at = {}           # name -> turn evicted (cooldown)
        self._prev_wanted = set()       # last turn's wanted specialists

    # ------------------------------------------------------ internals
    def resident_mb(self):
        return SHARED["ram_mb"] + sum(SPECIALISTS[n]["ram_mb"]
                                       for n in self.resident)

    def _touch(self, name):
        self.resident.move_to_end(name)

    def _load(self, name, protected, evicted):
        """Load `name`, evicting coldest non-protected residents until
        it fits. Returns True if resident afterwards. Never evicts a
        protected (selected-for-this-task) specialist."""
        if name in self.resident:
            self._touch(name)
            return True
        need = SPECIALISTS[name]["ram_mb"]
        while (self.resident_mb() + need > self.ram_budget_mb
               or len(self.resident) >= MAX_RESIDENT):
            victim = next((n for n in self.resident
                           if n not in protected), None)
            if victim is None:
                return False        # cannot fit: degrade, don't force
            del self.resident[victim]
            self._prefetched.discard(victim)
            self._evicted_at[victim] = self._turn
            self.evictions += 1
            evicted.append(victim)
        self.resident[name] = True
        self.loads += 1
        self.peak_resident_mb = max(self.peak_resident_mb,
                                    self.resident_mb())
        return True

    def _prefetch(self, task_type, battery_pct, charging, thermal,
                  energy_remaining=None):
        """Predict next specialist; load only into free headroom.
        Returns the prefetched name or None. Never evicts, never runs
        on low/unknown battery / serious+ thermal, never spends past
        the per-task energy budget (its load energy is charged)."""
        if thermal in ("serious", "critical"):
            return None
        if not charging and battery_pct <= BATTERY_MAX_ONE:
            return None
        for name, prob in TRANSITIONS.get(task_type, ()):
            if name == "core" or prob < PREFETCH_MIN_PROB:
                continue
            if name in self.resident:
                return None         # prediction already resident
            if self._in_cooldown(name):
                return None
            if energy_remaining is not None \
                    and _load_energy(name) > energy_remaining:
                return None         # load would bust the energy budget
            if (len(self.resident) < MAX_RESIDENT
                    and self.resident_mb() + SPECIALISTS[name]["ram_mb"]
                    <= self.ram_budget_mb):
                self.resident[name] = True
                self.loads += 1
                self.prefetches += 1
                self._prefetched.add(name)
                self.peak_resident_mb = max(self.peak_resident_mb,
                                            self.resident_mb())
                return name
            return None             # no headroom: skip, do not evict
        return None

    def _in_cooldown(self, name):
        at = self._evicted_at.get(name)
        return at is not None and self._turn - at <= RELOAD_COOLDOWN_TURNS

    def _set_fits(self, names):
        """Can this exact set co-reside (evicting everything else)?
        Checked BEFORE any eviction so a pair that cannot fit never
        wastes evictions on a load that then fails."""
        return (len(names) <= MAX_RESIDENT
                and SHARED["ram_mb"] + sum(SPECIALISTS[n]["ram_mb"]
                                           for n in names)
                <= self.ram_budget_mb)

    # ---------------------------------------------------------- route
    def route(self, task_type="chat", scores=None, complexity=0.5,
              battery_pct=100, charging=False, thermal="nominal",
              energy_budget_units=None, prefetch=True):
        """Pick shared + <=2 specialists under the budgets.

        scores: {specialist: 0..1} candidate evidence, e.g. normalised
        zero_graph scores. Unknown names are ignored and reported.
        Invalid inputs fail conservative, never unlimited: unknown/NaN
        battery reads as critical, non-finite scores are dropped,
        NaN complexity means simple, a non-finite energy budget means
        shared-only. Returns a plain dict; `shared` is always "core"
        and always first (instant reply), `specialists` is 0..2."""
        if thermal not in THERMAL:
            raise ValueError(f"unknown thermal state: {thermal}")
        self._turn += 1
        warnings = []
        # --- sanitise inputs (finite/range, fail conservative) ---
        if _finite(battery_pct):
            battery = max(0.0, min(100.0, float(battery_pct)))
            battery_unknown = False
        else:
            battery, battery_unknown = 0.0, True
            warnings.append("battery_unknown_treated_as_critical")
        if _finite(complexity):
            complexity = max(0.0, min(1.0, float(complexity)))
        else:
            complexity = 0.0
            warnings.append("complexity_invalid_treated_as_simple")
        if energy_budget_units is not None and not _finite(
                energy_budget_units):
            energy_budget_units = SHARED["energy_units"]
            warnings.append("energy_budget_invalid_treated_as_shared_only")
        scores = dict(scores or {})
        unknown = sorted(n for n in scores if n not in SPECIALISTS)
        invalid_scores = sorted(
            n for n, v in scores.items()
            if n in SPECIALISTS and not _finite(v))
        if invalid_scores:
            warnings.append("invalid_scores_ignored")
        clean = {n: max(0.0, min(1.0, float(v)))
                 for n, v in scores.items()
                 if n in SPECIALISTS and _finite(v)}
        ranked = sorted(
            ((n, v * (RESIDENT_BONUS if n in self.resident else 1.0))
             for n, v in clean.items() if v >= MIN_SCORE),
            key=lambda kv: (-kv[1], kv[0]))
        cap, cap_why = _cap(battery, charging, thermal, battery_unknown)
        uncapped = []
        if ranked:
            uncapped.append(ranked[0][0])
            if (len(ranked) > 1
                    and ranked[1][1] >= SECOND_RATIO * ranked[0][1]
                    and complexity >= SECOND_COMPLEXITY):
                uncapped.append(ranked[1][0])
        wanted = uncapped[:cap]
        degraded = []
        if cap_why and len(wanted) < len(uncapped):
            degraded.append(cap_why)   # only if something was lost
        # Fit-check the whole wanted set BEFORE evicting anything:
        # a pair that cannot co-reside loses its tail here, so no
        # resident is evicted for a load that then fails.
        while wanted and not self._set_fits(wanted):
            degraded.append(f"ram_budget:{wanted.pop()}")
        # Energy budget: compute + load energy for non-resident wanted.
        def est_energy(names):
            return (SHARED["energy_units"]
                    + sum(SPECIALISTS[n]["energy_units"] for n in names)
                    + sum(_load_energy(n) for n in names
                          if n not in self.resident))
        if energy_budget_units is not None:
            while wanted and est_energy(wanted) > energy_budget_units:
                degraded.append(f"energy_budget:{wanted.pop()}")
        # Anti-thrash admission: no reload of a just-evicted specialist
        # on alternating demand; consecutive repeat demand re-admits.
        admitted = []
        for n in wanted:
            if (n not in self.resident and self._in_cooldown(n)
                    and n not in self._prev_wanted):
                degraded.append(f"anti_thrash:{n}")
            else:
                admitted.append(n)
        self._prev_wanted = set(wanted)
        wanted = admitted
        # Residency: cache hits first (touch = MRU), then load the
        # rest, evicting coldest non-selected.
        hits = [n for n in wanted if n in self.resident]
        for n in hits:
            if n in self._prefetched:
                self.prefetch_used += 1
                self._prefetched.discard(n)
            self._touch(n)
        evicted, selected = [], []
        for n in wanted:
            if self._load(n, protected=set(wanted), evicted=evicted):
                selected.append(n)
            else:
                degraded.append(f"ram_budget:{n}")
        # Honest energy: recomputed from SELECTED (a dropped specialist
        # costs nothing), plus load energy actually spent this turn.
        compute_energy = SHARED["energy_units"] + sum(
            SPECIALISTS[n]["energy_units"] for n in selected)
        load_energy = sum(_load_energy(n) for n in selected
                          if n not in hits)
        remaining = (None if energy_budget_units is None else
                     energy_budget_units - compute_energy - load_energy)
        prefetched = (self._prefetch(task_type, battery, charging,
                                     thermal, remaining)
                      if prefetch else None)
        if prefetched:
            load_energy += _load_energy(prefetched)
        return {
            "shared": "core",                    # always, instant reply
            "specialists": selected,             # 0..2, never all 8
            "task_type": task_type,
            "device": self.device,
            "resident": list(self.resident),     # LRU -> MRU
            "resident_mb": self.resident_mb(),
            "ram_budget_mb": self.ram_budget_mb,
            "load_all_mb": LOAD_ALL_MB,
            "cache_hits": hits,
            "loaded": [n for n in selected if n not in hits],
            "evicted": evicted,
            "prefetched": prefetched,
            # energy_units = compute + load energy spent this turn
            # (synthetic units; see LOAD_ENERGY_PER_MB, not measured)
            "energy_units": round(compute_energy + load_energy, 3),
            "compute_energy_units": round(compute_energy, 3),
            "load_energy_units": round(load_energy, 3),
            "degraded": degraded,                # [] = full service
            "unknown_ignored": unknown,
            "invalid_scores_ignored": invalid_scores,
            "battery_unknown": battery_unknown,
            "input_warnings": warnings,
            "size_basis": "synthetic estimates, not measured weights",
        }

    def stats(self):
        return {"device": self.device,
                "ram_budget_mb": self.ram_budget_mb,
                "resident": list(self.resident),
                "resident_mb": self.resident_mb(),
                "peak_resident_mb": self.peak_resident_mb,
                "load_all_mb": LOAD_ALL_MB,
                "loads": self.loads, "evictions": self.evictions,
                "prefetches": self.prefetches,
                "prefetch_used": self.prefetch_used}


def status():
    return {"ok": True, "skill": "zero_moe_router_budget",
            "model": "Zero", "shared_expert": SHARED,
            "routed_specialists": SPECIALISTS,
            "devices": DEVICES, "load_all_mb": LOAD_ALL_MB,
            "max_routed_per_task": 2,
            "size_basis": "ALL sizes/energy/transitions are synthetic "
                          "planning estimates, not measured weights",
            "note": "original stdlib budget router; shared expert "
                    "always on, <=2 of 8 specialists, LRU residency, "
                    "prefetch into free headroom only, never load-all"}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    r = sub.add_parser("route")
    r.add_argument("--device", default="iphone11_4gb")
    r.add_argument("--task", default="code")
    r.add_argument("--scores", default="code:0.9,security:0.6",
                   help="name:score,... e.g. code:0.9,security:0.6")
    r.add_argument("--complexity", type=float, default=0.7)
    r.add_argument("--battery", type=float, default=100)
    r.add_argument("--charging", action="store_true")
    r.add_argument("--thermal", default="nominal", choices=THERMAL)
    args = ap.parse_args(argv)
    if args.cmd == "status":
        print(json.dumps(status(), indent=1))
        return 0
    scores = {}
    for part in args.scores.split(","):
        name, _, val = part.strip().partition(":")
        if name:
            scores[name] = float(val or 0)
    router = MoeRouter(args.device)
    print(json.dumps(router.route(
        task_type=args.task, scores=scores,
        complexity=args.complexity, battery_pct=args.battery,
        charging=args.charging, thermal=args.thermal), indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
