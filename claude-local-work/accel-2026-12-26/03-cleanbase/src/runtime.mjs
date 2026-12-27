// Original clean-base wiring (2026-12-26): connects the four in-memory
// slices into one durable, testable core over FileStore transactions:
//   storage  -> every state change below is one CAS transaction on disk
//   memory   -> versioned entries with mandatory source, tombstone forget
//   cost     -> one hard-cap budget: reserve before start, settle from actual
//   approvals-> hash-bound, single-use, consumed inside the transaction
//   kernel   -> DAG run: reserve -> stand-in executor -> evidence -> receipt
// Executors are injected stand-ins; no real provider/driver is called here.
import { FileStore, hashOf } from "./store.mjs";

const initial = () => ({
  memory: {}, // id -> {versions:[{v,text,source,classification,at}], forgotten}
  budget: { cap: null, spent: 0, reservations: {} }, // id -> {amount,status,actual?,overrun?}
  approvals: {}, // id -> {hash, action, status, expiresAt}
  runs: {}, // runId -> {status, nodes:{id:{status,evidence,actualCost,reason}}}
  receipts: [], // append-only {kind, ref, at, detail}
});

const now = () => new Date().toISOString();
const normalize = (s) =>
  s.toLowerCase().replace(/[ً-ٰٟ]/g, "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const hasEvidence = (e) =>
  (typeof e === "string" && e.length > 0) ||
  (Array.isArray(e) && e.length > 0 && e.every(hasEvidence)) ||
  (!!e && typeof e === "object" && typeof e.ref === "string" && e.ref.length > 0);

export class CleanBaseRuntime {
  constructor(filePath) {
    this.store = new FileStore(filePath, initial());
  }
  async open() {
    await this.store.open();
    return this;
  }
  async snapshot() {
    return (await this.store.read()).data;
  }

  // ---- budget (unified hard cap, persisted) ----
  async setBudgetCap(cap) {
    if (!Number.isFinite(cap) || cap < 0) throw new TypeError("cap must be >= 0");
    await this.store.transact((d) => {
      const active = Object.values(d.budget.reservations)
        .filter((r) => r.status === "active")
        .reduce((s, r) => s + r.amount, 0);
      if (cap < d.budget.spent + active)
        throw new Error("cap below already spent+reserved; refusing");
      d.budget.cap = cap;
    });
  }
  async reserve(id, amount) {
    if (!(amount > 0)) throw new TypeError("reserve amount must be > 0");
    await this.store.transact((d) => {
      if (d.budget.cap === null) throw new Error("no budget cap set; fail-closed");
      if (d.budget.reservations[id]) throw new Error(`reservation exists: ${id}`);
      const active = Object.values(d.budget.reservations)
        .filter((r) => r.status === "active")
        .reduce((s, r) => s + r.amount, 0);
      if (d.budget.spent + active + amount > d.budget.cap)
        throw new Error("budget hard cap would be exceeded; not started");
      d.budget.reservations[id] = { amount, status: "active" };
    });
  }
  async settle(id, actual) {
    if (!(actual >= 0)) throw new TypeError("actual must be >= 0");
    let out;
    await this.store.transact((d) => {
      const r = d.budget.reservations[id];
      if (!r || r.status !== "active") throw new Error(`no active reservation: ${id}`);
      const activeOthers = Object.entries(d.budget.reservations)
        .filter(([k, v]) => k !== id && v.status === "active")
        .reduce((s, [, v]) => s + v.amount, 0);
      const headroom = d.budget.cap - d.budget.spent - activeOthers;
      const charged = Math.min(actual, headroom);
      d.budget.spent += charged;
      r.status = actual > r.amount ? "settled-overrun" : "settled";
      r.actual = actual;
      r.charged = charged;
      r.overrun = Math.max(0, actual - r.amount);
      r.unpaid = actual - charged; // honest: cap held, excess not silently spent
      out = { ...r };
    });
    return out;
  }

  // ---- memory (versioned, sourced, forgettable) ----
  async putMemory(id, { text, source, classification = "internal" }) {
    if (!text || !source?.kind || !source?.ref)
      throw new TypeError("memory needs text and source {kind, ref}");
    let version;
    await this.store.transact((d) => {
      const entry = d.memory[id] ?? { versions: [], forgotten: false };
      version = entry.versions.length + 1;
      entry.versions.push({ v: version, text, source, classification, at: now() });
      entry.forgotten = false;
      d.memory[id] = entry;
    });
    return version;
  }
  async forgetMemory(id) {
    await this.store.transact((d) => {
      const entry = d.memory[id];
      if (!entry) throw new Error(`unknown memory: ${id}`);
      entry.versions = entry.versions.map(({ v, at }) => ({ v, at, tombstone: true }));
      entry.forgotten = true;
    });
  }
  async recall(query, { limit = 5 } = {}) {
    const { data } = await this.store.read();
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const hits = [];
    for (const [id, entry] of Object.entries(data.memory)) {
      if (entry.forgotten) continue;
      const latest = entry.versions[entry.versions.length - 1];
      if (!latest?.text) continue;
      const hay = normalize(latest.text);
      if (terms.every((t) => hay.includes(t)))
        hits.push({ id, version: latest.v, text: latest.text, source: latest.source });
    }
    return hits.slice(0, limit);
  }

  // ---- approvals (hash-bound, single-use, atomic consume) ----
  async requestApproval(id, action, { ttlMs = 5 * 60_000 } = {}) {
    const hash = hashOf(action); // canonical; undefined fields refused in hashOf
    await this.store.transact((d) => {
      if (d.approvals[id]) throw new Error(`approval exists: ${id}`);
      d.approvals[id] = { hash, action, status: "pending", expiresAt: Date.now() + ttlMs };
    });
    return hash;
  }
  async decideApproval(id, approved) {
    await this.store.transact((d) => {
      const a = d.approvals[id];
      if (!a || a.status !== "pending") throw new Error(`not pending: ${id}`);
      a.status = approved ? "approved" : "denied";
    });
  }
  /** Consume inside one transaction: drift, expiry, or reuse all fail closed. */
  async consumeApproval(id, action) {
    // Void/expire must persist even though the consume fails, so the
    // failure is raised after the transaction commits, not inside it.
    let failure = null;
    await this.store.transact((d) => {
      const a = d.approvals[id];
      if (!a) return void (failure = `unknown approval: ${id}`);
      if (a.status !== "approved") return void (failure = `approval not usable: ${a.status}`);
      if (Date.now() > a.expiresAt) {
        a.status = "expired";
        return void (failure = "approval expired");
      }
      if (hashOf(action) !== a.hash) {
        a.status = "void-drift";
        return void (failure = "action drifted from approved hash; voided");
      }
      a.status = "consumed";
      d.receipts.push({ kind: "approval-consumed", ref: id, at: now(), detail: a.hash });
    });
    if (failure) throw new Error(failure);
  }

  // ---- kernel DAG wired to budget + evidence + persisted receipts ----
  async runDag(runId, nodes, executor, { parallelism = 4, signal } = {}) {
    const ids = new Set();
    for (const n of nodes) {
      if (ids.has(n.id)) throw new Error(`duplicate node: ${n.id}`);
      ids.add(n.id);
      if (!(n.cost > 0)) throw new TypeError(`node ${n.id} needs cost > 0`);
    }
    for (const n of nodes)
      for (const dep of n.deps ?? [])
        if (!ids.has(dep)) throw new Error(`unknown dep ${dep} of ${n.id}`);
    // cycle check (DFS)
    const state = new Map();
    const visit = (id) => {
      if (state.get(id) === 1) throw new Error(`cycle at ${id}`);
      if (state.get(id) === 2) return;
      state.set(id, 1);
      for (const dep of nodes.find((n) => n.id === id).deps ?? []) visit(dep);
      state.set(id, 2);
    };
    nodes.forEach((n) => visit(n.id));

    await this.store.transact((d) => {
      if (d.runs[runId]) throw new Error(`run exists (no double-spend on retry): ${runId}`);
      d.runs[runId] = {
        status: "running",
        nodes: Object.fromEntries(nodes.map((n) => [n.id, { status: "pending" }])),
      };
    });

    const status = new Map(nodes.map((n) => [n.id, "pending"]));
    const record = async (nodeId, patch) => {
      status.set(nodeId, patch.status);
      await this.store.transact((d) => {
        Object.assign(d.runs[runId].nodes[nodeId], patch);
        d.receipts.push({ kind: "node", ref: `${runId}:${nodeId}`, at: now(), detail: patch.status });
      });
    };

    const pending = new Set(ids);
    while (pending.size) {
      let progressed = false;
      const ready = [];
      for (const id of [...pending]) {
        const node = nodes.find((n) => n.id === id);
        const deps = node.deps ?? [];
        if (deps.some((dep) => ["failed", "blocked", "cancelled"].includes(status.get(dep)))) {
          pending.delete(id);
          progressed = true;
          await record(id, { status: "blocked", reason: "dependency did not complete" });
        } else if (deps.every((dep) => status.get(dep) === "done")) ready.push(node);
      }
      if (ready.length) {
        progressed = true;
        const batch = ready.slice(0, Math.max(1, parallelism));
        await Promise.all(
          batch.map(async (node) => {
            pending.delete(node.id);
            if (signal?.aborted)
              return record(node.id, { status: "cancelled", reason: "aborted before start" });
            try {
              await this.reserve(`${runId}:${node.id}`, node.cost);
            } catch (e) {
              return record(node.id, { status: "failed", reason: String(e.message) });
            }
            let result;
            try {
              result = await executor(node, { signal });
            } catch (e) {
              await this.settle(`${runId}:${node.id}`, node.cost);
              return record(node.id, { status: "failed", reason: String(e.message ?? e) });
            }
            const actual = result?.actualCost ?? node.cost;
            const settled = await this.settle(`${runId}:${node.id}`, actual);
            if (!hasEvidence(result?.evidence))
              return record(node.id, {
                status: "failed",
                reason: "no evidence; not done",
                actualCost: actual,
                overrun: settled.overrun,
              });
            return record(node.id, {
              status: "done",
              evidence: result.evidence,
              actualCost: actual,
              overrun: settled.overrun,
            });
          }),
        );
      }
      if (!progressed) throw new Error("DAG made no progress (should be unreachable)");
    }

    const final = [...status.values()];
    const runStatus = final.every((s) => s === "done")
      ? "done"
      : final.some((s) => s === "done")
        ? "partial"
        : "failed";
    await this.store.transact((d) => {
      d.runs[runId].status = runStatus;
    });
    return { runId, status: runStatus, nodes: Object.fromEntries(status) };
  }
}
