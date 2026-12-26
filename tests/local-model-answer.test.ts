import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const { servedModelProblem, LOCAL_MODEL_ID } =
  (await import("../scripts/lib/local-model-answer.mjs")) as {
    servedModelProblem: (servedId: unknown) => string | null;
    LOCAL_MODEL_ID: string;
  };

// The hole the review gate named: `if (served.id && !/mute-local/.test(served.id)) throw` is false
// for a missing id, so a reply the server never attributed counted as proven.
test("a reply the server attributed to no model is a failure, not a pass", () => {
  const problem = servedModelProblem(null);
  assert.match(String(problem), /the server named no model for the reply/);
  assert.match(
    String(problem),
    /cannot say the model on this computer answered/,
  );
  assert.match(String(servedModelProblem(undefined)), /named no model/);
  assert.match(String(servedModelProblem("   ")), /named no model/);
});

test("the model on this computer passes", () => {
  assert.equal(servedModelProblem(LOCAL_MODEL_ID), null);
  assert.equal(servedModelProblem("mute-local-4b"), null);
});

// Exact, not a prefix: a keyed provider that happens to carry the name would have passed the old
// regex, and so would a typo.
test("anything that is not exactly that id is refused, and the message names both", () => {
  const problem = servedModelProblem("mute-local-4b-typo");
  assert.match(
    String(problem),
    /the reply came from mute-local-4b-typo, not mute-local-4b/,
  );
  assert.match(
    String(servedModelProblem("openai-fast")),
    /came from openai-fast/,
  );
});

// The body, the example line and the code used to disagree three ways. The code now enforces the
// constant; this holds it to the contract it copies, and holds the example to the constant.
test("the id is the one the port declares, and the example line uses it", () => {
  const port = readFileSync("src/ports/local-model.ts", "utf8");
  const declared = /export const localModelId = '([^']+)'/.exec(port)?.[1];
  assert.equal(
    declared,
    LOCAL_MODEL_ID,
    "src/ports/local-model.ts and the runner must name one id",
  );
  const runner = readFileSync("scripts/first-run-local-model.mjs", "utf8");
  assert.match(
    runner,
    new RegExp(`reply from ${LOCAL_MODEL_ID} in`),
    "the example line names the id",
  );
});

// The unit cases prove the rule; this proves the runner uses it and no longer passes on absence.
test("the runner asks the rule, and has no guard that passes when the id is missing", () => {
  const runner = readFileSync("scripts/first-run-local-model.mjs", "utf8");
  assert.match(runner, /const answeredBy = servedModelProblem\(served\.id\);/);
  assert.match(runner, /if \(answeredBy\) throw new Error\(answeredBy\);/);
  assert.doesNotMatch(runner, /served\.id && !\//);
});
