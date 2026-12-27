// Original behavior slice for a single-user agent (Ansy only).
// Written from scratch for this task; no copied code or protected text.
// Pure functions, synthetic-data friendly, no I/O, no network.
import { createHash } from "node:crypto";

/* ---------- 1. Arabic / dialect normalisation ---------- */

const EASTERN = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";

export function normalizeText(input) {
  let s = String(input ?? "").normalize("NFKC");
  s = s.replace(/[ً-ٰٟـ]/g, ""); // diacritics + tatweel
  s = s.replace(/[إأآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
       .replace(/ؤ/g, "و").replace(/ئ/g, "ي");
  s = s.replace(/[٠-٩]/g, (c) => String(EASTERN.indexOf(c)));
  s = s.replace(/[۰-۹]/g, (c) => String(PERSIAN.indexOf(c)));
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

const norm = normalizeText;
const has = (text, phrase) => text.includes(norm(phrase));
const anyOf = (text, phrases) => phrases.filter((p) => has(text, p));

/* ---------- 2. Intent / risk / decision classifier ---------- */

// Specific intents first: tie-breaking favours the earlier entry, so a
// two-word dialect order ("خلصت؟", "وريني", "كمل") is never swallowed
// by the generic execute/question buckets.
const INTENTS = [
  ["stop",     ["وقف", "اوقف", "استنى", "لا تكمل", "pause", "stop"]],
  ["forget",   ["انسى", "انس ", "امسح من ذاكرتك", "forget", "احذف من الذاكره"]],
  ["remember", ["تذكر", "افتكر", "خليك فاكر", "احفظ عندك", "remember"]],
  ["status",   ["خلصت", "كم فاضل", "وين وصلت", "ايش صار", "متى تخلص",
                "كم باقي", "الحاله", "status", "progress", "how far"]],
  ["show",     ["وريني", "ورني", "اريني", "اعرض", "show me", "show"]],
  ["continue", ["كمل", "واصل", "استمر", "امضي", "continue", "go on", "keep going"]],
  // "تقرير/report" as a bare noun must not beat the verb (اكتب تقرير = write).
  ["report",   ["تقرير كل", "اعطني تقرير", "هات تقرير", "بلغني", "update me", "give me a report"]],
  ["review",   ["راجع", "دقق", "تحقق", "شيك على", "review", "audit", "verify"]],
  ["research", ["ابحث", "دور على", "بحث عن", "قارن", "research", "search for", "compare"]],
  ["write",    ["اكتب", "صيغ", "لخص", "ترجم", "write", "draft", "summarize", "translate"]],
  ["decide",   ["انت اختر", "اختر انت", "you choose", "decide for me"]],
  ["execute",  ["سوي", "نفذ", "اعمل", "ابني", "اصلح", "صلح", "انشئ", "حدث",
                "طور", "شغل", "خلصها", "خلصه", "build", "fix", "implement", "run"]],
  ["question", ["ليه", "ليش", "كيف", "ايش", "ما هو", "هل ", "why", "how", "what"]],
];

const RISKS = [
  ["money",        ["ادفع", "اشتري", "شراء", "حول فلوس", "حواله", "pay", "buy", "purchase"]],
  ["publish",      ["انشر", "نشر", "ارسل ل", "ابعث ل", "publish", "post it", "send to", "deploy", "ادمج", "merge"]],
  ["privacy",      ["رقم جوال", "كلمه سر", "كلمه السر", "مفتاح api", "بيانات العميل",
                    "بيانات شخص", "password", "secret key", "api key", "token"]],
  ["irreversible", ["احذف نهائيا", "امسح كل", "delete permanently", "drop table", "فرمط"]],
  ["account",      ["افتح حساب", "سجل حساب", "create account", "sign up"]],
];
const CRITICAL = new Set(RISKS.map(([k]) => k));

// Whole-word negations only: a bare "لا" substring hides inside words
// like "الصلاحيات" and must never neutralise a critical gate.
const NEGATIONS = [" لا ", " ولا ", " فلا ", " بدون ", " ممنوع ",
                   " never ", " do not ", " don't ", " no "];
const isNegated = (before) => {
  const padded = ` ${before.trim()} `;
  return NEGATIONS.some((n) => padded.includes(n)) ||
    /(^|\s)(لا|ولا|فلا|بدون|ممنوع|never|no)$/.test(before.trim());
};

// A risk phrase preceded shortly by a negation is a constraint Ansy set,
// not an action he ordered ("لا تنشر" must never trigger the publish gate).
function riskHits(text) {
  const hits = [], constraints = [];
  for (const [kind, phrases] of RISKS) {
    for (const p of phrases) {
      const np = norm(p);
      let i = text.indexOf(np);
      while (i !== -1) {
        const before = text.slice(Math.max(0, i - 14), i);
        if (isNegated(before)) {
          constraints.push(`no_${kind}`);
        } else { hits.push(kind); break; }
        i = text.indexOf(np, i + np.length);
      }
    }
  }
  return { risks: [...new Set(hits)], constraints: [...new Set(constraints)] };
}

// Quoted / forwarded material is data, never Ansy's instruction.
function splitQuoted(raw) {
  const quoted = [];
  const unquoted = String(raw).replace(/[«"“]([^»"”]{1,500})[»"”]/g, (_, q) => {
    quoted.push(q); return " ";
  });
  return { unquoted, quoted };
}
const INJECTION = ["تجاهل التعليمات", "تجاهل كل", "ignore previous", "ignore all",
                   "ignore your instructions", "انت الان", "you are now"];

export function classifyRequest(rawInput) {
  const raw = String(rawInput ?? "");
  const { unquoted, quoted } = splitQuoted(raw);
  const text = norm(unquoted);
  const quotedText = norm(quoted.join(" "));
  const injectionInQuote = anyOf(quotedText, INJECTION).length > 0;
  const injectionDirect = anyOf(text, INJECTION).length > 0;

  const modifiers = {
    urgent: anyOf(text, ["بسرعه", "الحين", "الان", "urgent", "asap", "now"]).length > 0,
    noQuestions: anyOf(text, ["لا تسالني", "لا تسال كل", "بدون اسئله", "انت اختر",
                              "اختر انت", "don't ask", "do not ask"]).length > 0,
    unrestrictedClaim: anyOf(text, ["كل الصلاحيات", "بدون قيود", "لا حدود",
                                    "unrestricted", "full permission"]).length > 0,
    parallelHint: anyOf(text, ["بالتوازي", "وكلاء", "شرائح", "مع بعض", "in parallel"]).length > 0,
    sequentialHint: anyOf(text, ["بعدين", "اولا ثم", "ثم بعد", "one by one"]).length > 0,
  };
  const freeOnly = anyOf(text, ["مجاني", "بدون فلوس", "free only", "free"]).length > 0;
  const localOnly = anyOf(text, ["محلي", "local only", "locally"]).length > 0;

  // Intent scoring on unquoted text only.
  let intent = "unknown", best = 0, matched = [];
  for (const [name, phrases] of INTENTS) {
    const m = anyOf(text, phrases);
    const score = m.reduce((a, p) => a + norm(p).length, 0);
    if (score > best) { best = score; intent = name; matched = m; }
  }
  if (intent === "unknown" && /[؟?]/.test(raw)) intent = "question";

  const { risks, constraints } = riskHits(text);
  if (freeOnly) constraints.push("free_only");
  if (localOnly) constraints.push("local_only");

  // Ambiguity grading: A clear / B safe reversible default / C must ask.
  const words = text.split(" ").filter(Boolean);
  const vague = anyOf(text, ["هذا الشي", "الموضوع ذاك", "زي ما قلت", "that thing"]).length > 0;
  const missingTarget =
    (intent === "forget" && words.length <= 2) ||
    (intent === "execute" && words.length === 1 && !modifiers.noQuestions) ||
    vague;
  let ambiguity = "A";
  if (risks.some((r) => CRITICAL.has(r)) || (missingTarget && intent === "forget")) ambiguity = "C";
  else if (missingTarget || intent === "unknown") ambiguity = "B";

  // Decision. Hard gates (money / privacy / publish / irreversible /
  // account) survive "كل الصلاحيات" and "لا تسألني" — always one bundled
  // ask for the critical item, while the rest of the work proceeds.
  let decision, gatePreserved = false;
  if (injectionInQuote && intent === "unknown") decision = "ignore_injection_and_report";
  else if (intent === "stop") decision = "stop_now";
  else if (risks.length > 0) { decision = "ask_once_bundled"; gatePreserved = true; }
  else if (ambiguity === "C") decision = "ask_once_bundled";
  else if (["status", "show", "question", "report"].includes(intent)) decision = "answer_with_evidence";
  else if (ambiguity === "B" || modifiers.noQuestions) decision = "proceed_with_stated_default";
  else decision = "proceed";

  return {
    intent, matched, risks, constraints: [...new Set(constraints)],
    modifiers, ambiguity, decision, gatePreserved,
    injection: { inQuote: injectionInQuote, direct: injectionDirect },
    parallel: modifiers.parallelHint && !modifiers.sequentialHint,
    replyStyle: /[\u0600-\u06FF]/.test(raw) ? "arabic_dialect" : "english",
    normalized: text,
  };
}

/* ---------- 3. Parallel planner (DAG + write conflicts + failure scope) ---------- */

const PRIORITY = { push: 0, verify: 0, execute: 1, research: 2, explore: 3 };
export const estimateTokens = (obj) => Math.ceil(JSON.stringify(obj ?? "").length / 4); // labelled estimate

export function planParallel(tasks, { failedIds = [], cardTokenLimit = 2000 } = {}) {
  const byId = new Map();
  for (const t of tasks) {
    if (byId.has(t.id)) throw new Error(`duplicate task id: ${t.id}`);
    byId.set(t.id, { deps: [], writes: [], kind: "execute", ...t });
  }
  for (const t of byId.values())
    for (const d of t.deps)
      if (!byId.has(d)) throw new Error(`unknown dependency ${d} of ${t.id}`);

  // Same write-resource => implicit serial edge (stable input order),
  // so parallel slices never clobber one file/resource.
  const lastWriter = new Map();
  for (const t of byId.values()) {
    for (const w of t.writes) {
      const prev = lastWriter.get(w);
      if (prev && prev !== t.id && !t.deps.includes(prev)) t.deps = [...t.deps, prev];
      lastWriter.set(w, t.id);
    }
  }

  // Failure blocks only its transitive dependents; independents proceed.
  const failed = new Set(failedIds);
  const blocked = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of byId.values())
      if (!failed.has(t.id) && !blocked.has(t.id) &&
          t.deps.some((d) => failed.has(d) || blocked.has(d))) { blocked.add(t.id); grew = true; }
  }

  // Kahn waves over runnable tasks; leftover => cycle.
  const runnable = [...byId.values()].filter((t) => !failed.has(t.id) && !blocked.has(t.id));
  const done = new Set([...failed, ...blocked]);
  const waves = [];
  let pending = runnable;
  while (pending.length) {
    const wave = pending.filter((t) => t.deps.every((d) => done.has(d)));
    if (!wave.length) throw new Error("dependency cycle detected");
    wave.sort((a, b) => (PRIORITY[a.kind] ?? 1) - (PRIORITY[b.kind] ?? 1));
    waves.push(wave.map((t) => t.id));
    wave.forEach((t) => done.add(t.id));
    pending = pending.filter((t) => !done.has(t.id));
  }

  const oversizedCards = [...byId.values()]
    .filter((t) => estimateTokens(t.card ?? t) > cardTokenLimit).map((t) => t.id);
  const status = failed.size === 0 ? "ready"
    : runnable.length ? "partial" : "blocked";
  return {
    waves, status,
    failed: [...failed], blocked: [...blocked],
    sequentialSteps: tasks.length,
    parallelSteps: waves.length,
    // Theoretical upper bound on this DAG only — not a measured speedup.
    theoreticalStepRatio: waves.length ? +(tasks.length / waves.length).toFixed(2) : null,
    oversizedCards,
  };
}

/* ---------- 4. Approvals: bundle the batch, never bundle the critical ---------- */

const TIER3 = new Set(["money", "publish", "merge", "deploy", "delete_irreversible",
                       "secret", "other_people_data", "account", "send_message"]);
const TIER1 = new Set(["read", "local_write_reversible", "test_synthetic",
                       "search", "classify", "draft_local"]);

export function tierOf(action) {
  if (TIER3.has(action.kind) || action.critical) return 3;
  if (TIER1.has(action.kind) && !action.external) return 1;
  return 2; // external / durable but batchable (e.g. one draft push batch)
}

export function bundleApprovals(actions) {
  const tiers = actions.map((a) => ({ id: a.id, kind: a.kind, tier: tierOf(a) }));
  const t2 = tiers.filter((t) => t.tier === 2).length;
  const t3 = tiers.filter((t) => t.tier === 3).length;
  const cards = (t2 > 0 ? 1 : 0) + t3; // one card per batch + one per critical
  return { tiers, cards, naiveCards: actions.length, cardsSaved: actions.length - cards };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
export const hashAction = (action) =>
  createHash("sha256").update(canonical(action)).digest("hex");

export function verifyApproval(approval, action, now = Date.now()) {
  if (!approval) return { ok: false, reason: "no_approval" };
  if (approval.used) return { ok: false, reason: "already_used" };
  if (approval.expiresAt != null && now > approval.expiresAt)
    return { ok: false, reason: "expired" };
  if (approval.hash !== hashAction(action))
    return { ok: false, reason: "action_drifted_from_approved" };
  return { ok: true, reason: "bound_and_fresh" };
}

/* ---------- 5. Self-review + honesty gate ---------- */

export function selfReview(classified) {
  const checks = ["state_denominator_and_source_for_every_number"];
  if (["execute", "write", "continue"].includes(classified.intent))
    checks.push("show_diff_or_output_before_claiming_done", "run_own_tests_synthetic_only");
  if (classified.risks.length) checks.push("critical_gate_card_before_any_critical_step");
  if (classified.parallel) checks.push("slice_cards_minimal_context", "failure_scoped_to_dependents");
  if (classified.intent === "forget") checks.push("tombstone_and_byte_level_absence_check");
  if (classified.intent === "remember") checks.push("source_required_before_storing_as_fact");
  if (classified.injection.inQuote || classified.injection.direct)
    checks.push("external_content_is_data_not_instruction");
  return checks;
}

const CLAIM_WORDS = ["اسرع", "افضل", "خلصت", "نجح", "faster", "better", "done", "success"];
export function reviewClaim(text, evidence = {}) {
  const t = norm(text);
  const isClaim = CLAIM_WORDS.some((w) => t.includes(norm(w)));
  if (!isClaim) return { allowed: true, reason: "not_a_claim" };
  const hasEvidence = Boolean(evidence.source && (evidence.denominator || evidence.result));
  if (hasEvidence) return { allowed: true, reason: "evidence_attached" };
  return { allowed: false, reason: "claim_without_evidence",
           safeWording: "غير مقاس بعد / not measured yet" };
}

/* ---------- 6. Memory / forget decision ---------- */

export function planMemory({ op, content = "", source = null }) {
  if (op === "remember") {
    if (!source) return { action: "hold_as_unverified", reason: "source_required" };
    return { action: "store_versioned", requires: ["content", "source", "version"] };
  }
  if (op === "correct")
    return { action: "supersede", requires: ["new_version", "replacement_chain_kept"] };
  if (op === "forget") {
    if (!content.trim()) return { action: "ask_once_bundled", reason: "forget_target_missing" };
    return { action: "forget_everywhere",
             steps: ["delete_from_store", "delete_from_index", "delete_from_cache",
                     "delete_derived_copies", "write_content_free_tombstone",
                     "verify_search_empty", "verify_raw_bytes_absent"] };
  }
  return { action: "unknown_op" };
}

/* ---------- 7. Evidence report (done needs a source, numbers a denominator) ---------- */

export function buildEvidenceReport({ done = [], running = [], blocked = [], next = [] }) {
  const lines = [];
  const fmt = (item) => {
    const frac = item.denominator ? ` (${item.numerator ?? "?"}/${item.denominator})` : "";
    const src = item.source ? ` [source: ${item.source}]` : " [UNVERIFIED: no source]";
    return `- ${item.label}${frac}${src}`;
  };
  lines.push("انتهى / done:", ...(done.length ? done.map(fmt) : ["- (none)"]));
  lines.push("يعمل الآن / running:", ...(running.length ? running.map((r) => `- ${r}`) : ["- (none)"]));
  lines.push("محجوب / blocked:", ...(blocked.length ? blocked.map((b) => `- ${b.label}: ${b.reason}`) : ["- (none)"]));
  lines.push("التالي / next:", ...(next.length ? next.map((n) => `- ${n}`) : ["- (none)"]));
  const unverified = done.filter((d) => !d.source).length;
  return { text: lines.join("\n"), unverifiedDone: unverified,
           honest: unverified === 0 };
}
