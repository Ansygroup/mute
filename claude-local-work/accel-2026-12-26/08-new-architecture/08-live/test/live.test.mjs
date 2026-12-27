import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LiveFeed, validateEvent, swarmCounters, taskStatus, Notifier,
  buildDigest, checkDelivery, bundleApprovals, approvalHash, Control,
} from "../src/live.mjs";
import { planDelivery, isPathOnlyMessage } from "../src/delivery-plan.mjs";

const SHA = "a".repeat(64);
let clock = 1_000_000;
const now = () => clock;
const ev = (over = {}) => ({
  idempotencyKey: `k-${Math.random()}`, taskId: "t1",
  kind: "task.progress", summary: "خطوة", ...over,
});

test("schema: unknown kind, missing summary, bad denominator rejected", () => {
  assert.ok(validateEvent(ev({ kind: "nope" })).length);
  assert.ok(validateEvent(ev({ summary: " " })).length);
  assert.ok(validateEvent(ev({ denominator: { done: 9, total: 8 } })).length);
  assert.equal(validateEvent(ev({ denominator: { done: 3, total: 8 } })).length, 0);
});

test("evidence must carry source + measured flag + label", () => {
  assert.ok(validateEvent(ev({ kind: "evidence.added" })).length);
  assert.equal(validateEvent(ev({
    kind: "evidence.added",
    evidence: { source: "node --test (synthetic)", measured: false, label: "12/12" },
  })).length, 0);
});

test("feed: sequenced, replayed key deduplicated, since() resumes", () => {
  const feed = new LiveFeed(now);
  const a = feed.append(ev({ idempotencyKey: "a", kind: "task.started" }));
  const dup = feed.append(ev({ idempotencyKey: "a", kind: "task.started" }));
  feed.append(ev({ idempotencyKey: "b" }));
  assert.equal(a.event.seq, 1);
  assert.equal(dup.duplicate, true);
  assert.equal(feed.length, 2);
  assert.deepEqual(feed.since(1).map((e) => e.seq), [2]);
});

test("swarm counters always carry the denominator; partial is honest", () => {
  const feed = new LiveFeed(now);
  const put = (kind, sliceId) =>
    feed.append(ev({ kind, sliceId, summary: `${kind} ${sliceId}` }));
  for (const s of ["s1", "s2", "s3", "s4"]) put("slice.started", s);
  put("slice.done", "s1"); put("slice.done", "s2");
  put("slice.failed", "s3"); put("slice.blocked", "s4");
  const c = swarmCounters(feed.all(), 4);
  assert.equal(c.label, "2/4 done · 0 running · 1 blocked · 1 failed · 0 pending");
  assert.equal(taskStatus(c), "partial"); // never reported as finished
  assert.equal(taskStatus(swarmCounters([], 2)), "running");
});

test("notifier: start once, routine coalesced, urgent immediate, no nagging", () => {
  clock = 1_000_000;
  const n = new Notifier({ intervalMs: 600_000, now });
  const feed = new LiveFeed(now);
  const send = (e) => n.consider(feed.append(e).event);
  assert.equal(send(ev({ kind: "task.started", summary: "بدأ" })).action, "send");
  assert.equal(send(ev({ kind: "task.started", summary: "بدأ تاني" })).action, "suppress");
  clock += 60_000; // 1 min later: routine folds into digest, not sent
  const r = send(ev({ summary: "تقدم صغير" }));
  assert.equal(r.action, "digest"); assert.equal(r.digest, null);
  assert.equal(send(ev({ summary: "تقدم صغير" })).action, "suppress"); // duplicate
  clock += 60_000;
  const u = send(ev({ kind: "task.blocked", summary: "محجوب: يحتاج قرار" }));
  assert.equal(u.action, "send");
  assert.equal(u.digest.length, 1); // queued routine rides along, not lost
});

test("notifier: important progress only after the interval", () => {
  clock = 2_000_000;
  const n = new Notifier({ intervalMs: 600_000, now });
  const feed = new LiveFeed(now);
  const send = (e) => n.consider(feed.append(e).event);
  send(ev({ kind: "task.started", summary: "بدأ" }));
  clock += 300_000;
  assert.equal(send(ev({ importance: "important", summary: "نصف الشغل" })).action, "digest");
  clock += 300_001;
  assert.equal(send(ev({ importance: "important", summary: "أكثر من النصف" })).action, "send");
});

test("digest: fixed shape, denominator, labelled evidence, no-evidence honesty", () => {
  const c = { done: 2, total: 4, running: 1, pending: 1, blocked: 0, failed: 0 };
  const d = buildDigest({ counters: c, next: "شريحة 3",
    evidence: [{ label: "اختبارات 12/12", source: "node --test", measured: false }] });
  assert.match(d, /انتهى: 2\/4/);
  assert.match(d, /صناعي\/stand-in/);
  assert.match(buildDigest({ counters: c }), /لا دليل بعد/);
});

test("delivery gate: Ansy only, attachments need bytes+sha256, evidence labelled", () => {
  const base = { recipient: "ansy", channel: "whatsapp", kind: "report" };
  assert.equal(checkDelivery(base, now()).allowed, true);
  assert.equal(checkDelivery({ ...base, recipient: "someone-else" }, now()).allowed, false);
  assert.equal(checkDelivery({ ...base,
    attachments: [{ name: "r.md", bytes: 10 }] }, now()).allowed, false);
  assert.equal(checkDelivery({ ...base,
    attachments: [{ name: "r.md", bytes: 10, sha256: SHA }] }, now()).allowed, true);
  assert.equal(checkDelivery({ ...base,
    evidence: [{ label: "x" }] }, now()).allowed, false);
});

test("critical delivery: approval bound to payload, single-use, expiring", () => {
  const payload = { recipient: "ansy", channel: "whatsapp",
                    kind: "publish", payload: "نص" };
  assert.equal(checkDelivery(payload, now()).allowed, false); // no approval
  const approval = { hash: approvalHash(payload), expiresAt: now() + 60_000, used: false };
  assert.equal(checkDelivery({ ...payload, approval }, now()).allowed, true);
  assert.equal(checkDelivery({ ...payload, payload: "نص معدّل", approval }, now()).allowed, false);
  assert.equal(checkDelivery({ ...payload, approval: { ...approval, used: true } }, now()).allowed, false);
  assert.equal(checkDelivery({ ...payload, approval }, now() + 120_000).allowed, false);
});

test("approvals bundle ordinary actions, never critical ones", () => {
  const cards = bundleApprovals([
    { kind: "report", recipient: "ansy", payload: "a" },
    { kind: "report", recipient: "ansy", payload: "b" },
    { kind: "money", recipient: "ansy", payload: "c", amount: 5 },
    { kind: "publish", recipient: "ansy", payload: "d" },
  ]);
  assert.equal(cards.length, 3); // 1 batch + 2 critical, each its own card
  assert.equal(cards[0].actions.length, 2);
});

test("control: pause/takeover block the agent; handback lands paused; stop terminal", () => {
  const c = new Control();
  assert.equal(c.agentMayAct, true);
  c.pause(); assert.equal(c.agentMayAct, false);
  c.resume(); c.takeover(); assert.equal(c.state, "user-control");
  assert.equal(c.agentMayAct, false);
  c.handback(); assert.equal(c.state, "paused"); // no surprise auto-resume
  c.resume(); c.stop();
  assert.throws(() => c.resume());
});

test("delivery plan: openable attachment/preview first, caption has bytes+sha256", () => {
  const art = { name: "REPORT.md", bytes: 1234, sha256: SHA, previewable: true,
                localPath: "~/workspace/x/REPORT.md" };
  const p = planDelivery(art, {}, now());
  assert.equal(p.allowed, true);
  assert.equal(p.plan.mode, "preview");
  assert.match(p.plan.caption, /1234 bytes/);
  assert.match(p.plan.caption, new RegExp(SHA));
  assert.equal(p.plan.localPathShown, false);
});

test("delivery plan: failed attachment -> expiring own-storage link only", () => {
  const art = { name: "big.zip", bytes: 99, sha256: SHA };
  // No link: refused rather than sending a path Ansy cannot open.
  assert.equal(planDelivery(art, { attachmentOk: false }, now()).allowed, false);
  // Third-party host: refused.
  assert.equal(planDelivery(art, { attachmentOk: false,
    ownStorageLink: { url: "https://example.invalid/x", storage: "third-party",
                      expiresAt: now() + 1000 } }, now()).allowed, false);
  // Non-expiring / expired: refused.
  assert.equal(planDelivery(art, { attachmentOk: false,
    ownStorageLink: { url: "https://mute.invalid/x", storage: "mute-own",
                      expiresAt: now() - 1 } }, now()).allowed, false);
  // Own storage + future expiry: allowed, with anyone-with-link warning.
  const ok = planDelivery(art, { attachmentOk: false,
    ownStorageLink: { url: "https://mute.invalid/x", storage: "mute-own",
                      expiresAt: now() + 86_400_000 } }, now());
  assert.equal(ok.allowed, true);
  assert.equal(ok.plan.mode, "expiring-link");
  assert.match(ok.plan.warning, /anyone with this link/);
});

test("delivery plan: missing bytes/sha256 refused; path-only message detected", () => {
  assert.equal(planDelivery({ name: "x.md" }, {}, now()).allowed, false);
  assert.equal(isPathOnlyMessage("~/workspace/x/REPORT.md"), true);
  assert.equal(isPathOnlyMessage("خلصت، التقرير مرفق"), false);
});
