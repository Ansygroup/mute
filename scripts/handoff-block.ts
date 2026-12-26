#!/usr/bin/env node
// Prints the handoff block for a pull request body, projected from the envelope the work was done
// under, and refuses a body whose block has drifted from it.
//
// The block used to be typed into the body by the lane that opened the pull request, and three
// bodies in one night named a tree that was not the one under review. A projection cannot drift:
// the status is derived, the approvals are filtered to the hash they name, and --check compares the
// body against the envelope field by field instead of trusting the writer.
//
// Usage:
//   node --experimental-transform-types scripts/handoff-block.ts --envelope envelope.json \
//     --diff-hash <head sha> [--phase planning|implementation|audit|fix|decision] \
//     [--status open|needs-fix|approved|blocked] [--approval <lane>=<hash>]... \
//     [--open-question <text>]...
//   node --experimental-transform-types scripts/handoff-block.ts --envelope envelope.json \
//     --diff-hash <head sha> --check --body body.md
//
// Exits 0 when the block is printed or the body matches, 1 when the body has drifted, and 2 when
// the arguments or the envelope cannot produce a block.

import { readFileSync } from 'node:fs';
import type { Envelope } from '../src/shared/agent-protocol.ts';
import {
  handoffBlock,
  handoffDrift,
  handoffPhases,
  handoffStatuses,
  renderHandoff,
  type HandoffApproval,
  type HandoffPhase,
  type HandoffStatus,
} from '../src/shared/handoff-block.ts';

export interface Args {
  envelope?: string;
  diffHash?: string;
  phase?: HandoffPhase;
  status?: HandoffStatus;
  approvals: HandoffApproval[];
  openQuestions: string[];
  check: boolean;
  body?: string;
}

/** An approval is `lane=hash`, and an approval without a hash is not one. */
export function parseApproval(value: string): HandoffApproval {
  const at = value.lastIndexOf('=');
  const by = at > 0 ? value.slice(0, at).trim() : '';
  const hash = at > 0 ? value.slice(at + 1).trim() : '';
  if (!by || !hash) throw new Error(`--approval wants <lane>=<hash>, not "${value}"`);
  return { by, hash };
}

export function parseArgs(argv: string[]): Args {
  const args: Args = { approvals: [], openQuestions: [], check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    const next = () => argv[++index] ?? '';
    if (flag === '--envelope') args.envelope = next();
    else if (flag === '--diff-hash') args.diffHash = next();
    else if (flag === '--body') args.body = next();
    else if (flag === '--check') args.check = true;
    else if (flag === '--approval') args.approvals.push(parseApproval(next()));
    else if (flag === '--open-question') args.openQuestions.push(next());
    else if (flag === '--phase') {
      const phase = next() as HandoffPhase;
      if (!handoffPhases.includes(phase))
        throw new Error(`--phase wants one of ${handoffPhases.join(', ')}`);
      args.phase = phase;
    } else if (flag === '--status') {
      const status = next() as HandoffStatus;
      if (!handoffStatuses.includes(status))
        throw new Error(`--status wants one of ${handoffStatuses.join(', ')}`);
      args.status = status;
    } else throw new Error(`unknown flag ${flag}`);
  }
  return args;
}

export function main(argv: string[]): number {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(`handoff-block: ${(error as Error).message}`);
    return 2;
  }
  if (!args.envelope || !args.diffHash) {
    console.error('handoff-block: --envelope and --diff-hash are required');
    return 2;
  }
  let block;
  try {
    const envelope = JSON.parse(readFileSync(args.envelope, 'utf8')) as Envelope;
    block = handoffBlock(envelope, {
      diffHash: args.diffHash,
      phase: args.phase,
      status: args.status,
      approvals: args.approvals,
      openQuestions: args.openQuestions,
    });
  } catch (error) {
    console.error(`handoff-block: ${(error as Error).message}`);
    return 2;
  }
  if (!args.check) {
    console.log(renderHandoff(block));
    return 0;
  }
  if (!args.body) {
    console.error('handoff-block: --check needs --body');
    return 2;
  }
  const drift = handoffDrift(readFileSync(args.body, 'utf8'), block);
  if (drift.length) {
    console.error('handoff-block: the body has drifted from the envelope:');
    for (const line of drift) console.error(`  - ${line}`);
    return 1;
  }
  console.log(`handoff-block: the body matches ${block.handoff} at ${block.diffHash}.`);
  return 0;
}

if (process.argv[1]?.endsWith('handoff-block.ts')) process.exit(main(process.argv.slice(2)));
