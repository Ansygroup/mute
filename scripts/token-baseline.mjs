#!/usr/bin/env node
// Token baseline: measures the prompt-token cost of the current stack over a fixed conversation corpus.
// Measurement only; changes no behavior.
//
// Ruler: chars/4, a documented estimate.
// The same ruler is used before and after any token-saving change, so deltas are honest.
// Absolute values stay estimates; against a live model use the provider's usage field and label it measured.
//
// Usage: npx tsx scripts/token-baseline.mjs [--json out.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { systemPrompt } from '../src/runtime/prompt.ts';

const corpus = JSON.parse(
  readFileSync(new URL('../evals/token-baseline/conversations.json', import.meta.url), 'utf8'),
);

const CHARS_PER_TOKEN = 4;
const tokens = (text) => Math.ceil(text.length / CHARS_PER_TOKEN);

const workspace = { instructions: 'Workspace instructions (fixed baseline value).' };
const task = { id: 'task-baseline' };

const prompts = {
  'chat/full': systemPrompt(workspace, undefined, undefined, false, false),
  'chat/compact': systemPrompt(workspace, undefined, undefined, false, true),
  'task/full': systemPrompt(workspace, undefined, task, false, false),
  'task/compact': systemPrompt(workspace, undefined, task, false, true),
  'background/full': systemPrompt(workspace, undefined, undefined, true, false),
  'background/compact': systemPrompt(workspace, undefined, undefined, true, true),
};

const promptTokens = Object.fromEntries(
  Object.entries(prompts).map(([name, text]) => [name, tokens(text)]),
);

// A turn packet: system prompt + the rolling recentConversation JSON, in the shape requestDataGuide describes.
// No memory packet is simulated; the report names that omission.
const turns = [];
for (const conversation of corpus.conversations) {
  const variant = conversation.mode === 'task' ? 'task/full' : 'chat/full';
  const history = [];
  for (const [index, text] of conversation.turns.entries()) {
    history.push({ role: 'user', text });
    const packet =
      prompts[variant] +
      JSON.stringify({ recentConversation: history.slice(-10) }) +
      JSON.stringify({ currentInstruction: text });
    turns.push({
      conversation: conversation.id,
      turn: index + 1,
      variant,
      packetChars: packet.length,
      packetTokens: tokens(packet),
      systemTokens: promptTokens[variant],
    });
  }
}

const sorted = turns.map((turn) => turn.packetTokens).sort((a, b) => a - b);
const percentile = (p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
const total = turns.reduce((sum, turn) => sum + turn.packetTokens, 0);

const report = {
  ruler: `chars/${CHARS_PER_TOKEN} (estimate; use provider usage fields for measured runs)`,
  corpus: { conversations: corpus.conversations.length, turns: turns.length },
  systemPromptTokens: promptTokens,
  perTurnPacketTokens: {
    min: sorted[0],
    p50: percentile(50),
    p95: percentile(95),
    max: sorted.at(-1),
    totalAllTurns: total,
  },
  systemShareOfTotal: +(turns.reduce((sum, turn) => sum + turn.systemTokens, 0) / total).toFixed(3),
  omissions: ['memory packet', 'tool schemas', 'skills and guides loaded on demand'],
};

const jsonFlag = process.argv.indexOf('--json');
if (jsonFlag >= 0) writeFileSync(process.argv[jsonFlag + 1], JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
