import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';

import { moneyGate } from '../src/server/gates.ts';
import { commandApproval, commandApprovalAction } from '../src/shared/command-approval.ts';
import { missingEvidence } from '../scripts/pr-evidence.ts';
// @ts-expect-error plain .mjs with no declarations
import { appLogFiles, appLogText } from '../scripts/lib/app-logs.mjs';

/*
 * One case per gate that read a proxy for the fact it promised to check, and whose failure path
 * returned the passing answer. Each case runs the gate on the input it must be red on - the empty,
 * absent or renamed one rather than a realistic failure - and asserts the red. Every case asserts
 * the accepting case beside the refusing one, so a gate that refuses everything fails here too.
 *
 * Two rows of the table are not in this file:
 *
 *   The readiness signal (a server that lists its model and refuses the completion). There is no
 *   seam to drive it on this tree: the decision is inside createLocalModel's state machine, which
 *   sets `state = 'ready'` the moment `startLocalServer` returns, and nothing exported maps a probe
 *   result to a phase. #1665 adds that probe; the case belongs here the moment it lands.
 *
 *   release-verify's tag resolution (a dispatch on a branch whose code differs from the tag). That
 *   one is not a test: it is scripts/verify-tag-commit.mjs, run as a step inside the workflow,
 *   which fails when the tag the run resolves is not the commit the run is checking.
 *
 * A case that passes here and fails after a change to its gate is the point. A case that passes
 * because the gate refuses everything is not.
 */

test('the money gate is red when a money action is renamed by one character', () => {
  // The incident: the gate was a list of names, the list held NOD_ prefixed names, and a rename to
  // MUTE_ made every money action invisible to it. One character is enough, and the words in the
  // name are the check that does not depend on anybody remembering to extend the list.
  for (const renamed of [
    'MUTE_pay_invoice',
    'MOD_pay_invoice',
    'NOD_pay_invoic',
    'NOD_paying_now',
  ]) {
    const hit = moneyGate(renamed, {});
    assert.ok(hit, `${renamed} spends money and the gate must say so`);
    assert.equal(hit?.gate, 'money');
  }
  // The accepting case: a read that moves no money must not be refused.
  assert.equal(moneyGate('NOD_read_file', { path: 'notes.md' }), undefined);
});

test('the money gate is red on a money action whose words the list does not know', () => {
  // The words are a list too, and the case that fails is the one nobody added. `charge` and
  // `settle` were missing, which made NOD_charge_card - the most ordinary money action there is -
  // pass a gate whose whole job is "this moves money".
  for (const missed of [
    'NOD_charge_card',
    'NOD_settle_invoice',
    'NOD_debit_account',
    'NOD_invoice_client',
    'NOD_charging_now',
    'NOD_settlement_run',
    'NOD_withdrawal',
  ]) {
    assert.ok(moneyGate(missed, {}), `${missed} moves money and the gate does not see it`);
  }
  // And the words the list already had still work, so widening it replaced nothing.
  for (const known of ['NOD_pay_invoice', 'NOD_transfer_funds', 'NOD_refund_order']) {
    assert.ok(moneyGate(known, {}), `${known} was in the list before and must stay in it`);
  }
});

test('the approval card is red when the command carries a newline the card cannot show', () => {
  // The incident: the composite check ran on the whitespace-collapsed line, so `ls -la\nrm -rf x`
  // collapsed to one harmless-looking command while the shell ran two. An approval for the collapsed
  // form must not cover the line that actually runs.
  const collapsed = 'ls -la rm -rf /tmp/x';
  const approval = {
    id: 'approval-1',
    action: commandApprovalAction,
    turnId: 'turn-1',
    command: collapsed,
    status: 'approved',
    consumedAt: null,
  };
  const covered = commandApproval({
    turnId: 'turn-1',
    command: 'ls -la\nrm -rf /tmp/x',
    approvals: [approval],
  });
  assert.equal(covered, undefined, 'a two-line command is not the line the card approved');

  // The accepting case: the same approval does cover the command it was granted for.
  const single = commandApproval({
    turnId: 'turn-1',
    command: 'ls -la',
    approvals: [{ ...approval, command: 'ls -la' }],
  });
  assert.equal(single?.id, 'approval-1');
});

test('the evidence gate is red on an untouched pull request template', () => {
  // The incident: the template showed the two required lines inside a fenced example, the gate read
  // the example as the evidence, and an untouched template returned [].
  const template = readFileSync(
    new URL('../.github/pull_request_template.md', import.meta.url),
    'utf8',
  );
  const missing = missingEvidence(template);
  assert.ok(missing.length > 0, 'an untouched template carries no evidence and must be refused');
  assert.ok(
    missing.some((line) => line.startsWith('Verification:')),
    'the refusal must name the Verification line it did not find',
  );

  // The accepting case: a body that carries both lines is not refused.
  const filled = [
    'Verification: `npx tsx --test tests/gate-adversarial.test.ts` printed `# pass 6`.',
    'Adversarial: tried an empty body, a bare heading and a fenced example; all three were refused.',
  ].join('\n\n');
  assert.deepEqual(missingEvidence(filled), []);
});

test('the app-log reader is red when it is given no root, rather than reporting silence', () => {
  // The incident: readdirSync(undefined) threw, the walk swallowed it, and the caller was handed an
  // empty string that read as "the app logged nothing" - a claim about the app made by a reader that
  // had never looked. The fix is on ready/means-answered and reaches main with #1665; this row is
  // red until then, and it stays red rather than being skipped.
  // Asserted as the fact, not the sentence: the reader throws, the throw carries a message, and the
  // message names the thing it could not read. The wording on ready/means-answered (18451385e) is
  // "appLogFiles/appLogText need the app data directory: a reader with no root reports silence for
  // every app." - pinning that verbatim would fail on an improvement to it, which is the defect this
  // table exists to catch in other people's assertions.
  const saysWhatItNeeded = (error: unknown) =>
    error instanceof Error &&
    error.message.trim().length > 0 &&
    /app data directory/i.test(error.message);
  assert.throws(() => appLogText(), saysWhatItNeeded);
  assert.throws(() => appLogFiles(undefined), saysWhatItNeeded);

  // The accepting case: a real root returns a string, including when it holds no logs.
  assert.equal(typeof appLogText(tmpdir()), 'string');
});

test('a tool result index that holds nothing is a harness gap, not a product answer', () => {
  // The incident: a case asserted on the first tool result while the refusal it was looking for was
  // the second, and the empty string it read was reported as a product defect.
  const toolResultAt = (results: readonly string[], index: number): string => {
    if (index < 0 || index >= results.length)
      throw new Error(
        `the harness recorded ${results.length} tool result(s), so index ${index} is a harness gap and not an answer`,
      );
    return results[index]!;
  };
  assert.throws(() => toolResultAt([], 0), /harness gap/);
  assert.throws(() => toolResultAt(['refused'], 1), /harness gap/);

  // The accepting case: an index that holds a result returns it.
  assert.equal(toolResultAt(['refused'], 0), 'refused');
});
