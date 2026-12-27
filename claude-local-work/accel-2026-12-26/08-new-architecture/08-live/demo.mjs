// Synthetic demo only — nothing is sent anywhere.
import { LiveFeed, swarmCounters, taskStatus, Notifier, buildDigest,
         checkDelivery } from "./src/live.mjs";
import { planDelivery } from "./src/delivery-plan.mjs";

let clock = 1_000_000;
const now = () => clock;
const feed = new LiveFeed(now);
const notifier = new Notifier({ intervalMs: 600_000, now });
const emit = (e) => {
  const { event, duplicate } = feed.append(e);
  const verdict = duplicate ? { action: "suppress", reason: "replay" }
                            : notifier.consider(event);
  console.log(`#${event.seq} ${event.kind} — ${event.summary}` +
              `  [notify: ${verdict.action} · ${verdict.reason}]`);
  return verdict;
};

emit({ idempotencyKey: "d1", taskId: "demo", kind: "task.started",
       summary: "بدأت مهمة صناعية من 4 شرائح" });
for (const s of ["s1", "s2", "s3", "s4"])
  emit({ idempotencyKey: `start-${s}`, taskId: "demo", kind: "slice.started",
         sliceId: s, summary: `بدأت ${s}` });
clock += 120_000;
emit({ idempotencyKey: "done-s1", taskId: "demo", kind: "slice.done",
       sliceId: "s1", summary: "انتهت s1", denominator: { done: 1, total: 4 } });
emit({ idempotencyKey: "done-s1", taskId: "demo", kind: "slice.done",
       sliceId: "s1", summary: "انتهت s1" }); // replay: deduplicated
emit({ idempotencyKey: "fail-s3", taskId: "demo", kind: "slice.failed",
       sliceId: "s3", summary: "فشلت s3 (عمدًا في العرض الصناعي)" });
emit({ idempotencyKey: "done-s2", taskId: "demo", kind: "slice.done",
       sliceId: "s2", summary: "انتهت s2", denominator: { done: 2, total: 4 } });
emit({ idempotencyKey: "block-s4", taskId: "demo", kind: "slice.blocked",
       sliceId: "s4", summary: "s4 محجوبة بانتظار قرار" });

const counters = swarmCounters(feed.all(), 4);
console.log("\nSwarm:", counters.label);
console.log("Status (honest):", taskStatus(counters));
console.log("\n" + buildDigest({
  counters, next: "قرار أنسي في s4",
  evidence: [{ label: "عرض صناعي", source: "demo.mjs", measured: false }],
}));

const artifact = { name: "REPORT.md", bytes: 2048, sha256: "b".repeat(64),
                   previewable: true };
console.log("\nDelivery gate:", checkDelivery(
  { recipient: "ansy", channel: "whatsapp", kind: "report",
    attachments: [artifact] }, now()));
console.log("Delivery plan:", planDelivery(artifact, {}, now()).plan);
console.log("Path-only fallback refused:",
  planDelivery(artifact, { attachmentOk: false }, now()).reasons[0]);
