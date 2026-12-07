#!/usr/bin/env node
// Watches one real turn trace and the capability catalog, and attests to what it saw.
// Every claim is a number or an id from the inputs. A claim it cannot compute is missing,
// And a missing claim never yields a pass.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const started = Date.now();
const arg = (name, fallback) => {
  const index = process.argv.indexOf('--' + name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const session = arg('session');
const repo = resolve(arg('repo', process.cwd()));
const out = arg('out');
const commit = arg('commit', '');
if (!session || !existsSync(session)) {
  console.error('workflow-watcher: --session is required and must exist');
  process.exit(2);
}

const bytes = readFileSync(session);
const lines = bytes
  .toString('utf8')
  .split('\n')
  .filter((line) => line.trim());
const entries = [];
let brokenLines = 0;
for (const line of lines) {
  try {
    entries.push(JSON.parse(line));
  } catch {
    brokenLines += 1;
  }
}

const ofType = (type) => entries.filter((entry) => entry.type === type);
const messages = ofType('message')
  .map((entry) => entry.message)
  .filter(Boolean);
const roles = messages.reduce((counts, message) => {
  counts[message.role] = (counts[message.role] ?? 0) + 1;
  return counts;
}, {});
const models = [
  ...new Set(entries.map((entry) => entry.modelId).filter((id) => typeof id === 'string')),
];
const errors = messages.filter((message) => message.stopReason === 'error' || message.errorMessage);
const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');
const replyCommitted = Boolean(lastAssistant && lastAssistant.stopReason !== 'error');
// Did the turn actually reply? This is the field that found the turns of
// 2026-12-07 that ended with no answer at all. Two facts, kept apart because
// They fail differently: the model committed an answer (replyCommitted), and
// The owner was sent one (replySent, a send_message call). A turn can commit
// An empty answer and send nothing.
const toolCalls = messages.flatMap((message) =>
  Array.isArray(message.content)
    ? message.content.filter((part) => part && part.type === 'toolCall')
    : [],
);
const replySent = toolCalls.some((call) => call.name === 'send_message');
const replyText =
  typeof lastAssistant?.content === 'string'
    ? lastAssistant.content
    : Array.isArray(lastAssistant?.content)
      ? lastAssistant.content
          .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('')
      : '';
const replied = replyCommitted && (replySent || replyText.trim().length > 0);

let catalog = null;
try {
  const output = execFileSync('node', ['scripts/capability-check.mjs'], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 120000,
  });
  const match = /capability-check: (\d+) specs, (\d+) capabilities, (.+)/.exec(output);
  if (match)
    catalog = {
      specs: Number(match[1]),
      capabilities: Number(match[2]),
      page: match[3].trim(),
    };
  else catalog = { error: 'catalog summary line not recognised' };
} catch (error) {
  catalog = { error: String(error.message).slice(0, 200) };
}

const claims = {
  session,
  entries: entries.length,
  brokenLines,
  userMessages: roles.user ?? 0,
  assistantMessages: roles.assistant ?? 0,
  models,
  modelChanges: ofType('model_change').length,
  contextEdits: ofType('context_edit').length,
  errors: errors.length,
  firstError: errors[0]?.errorMessage ? String(errors[0].errorMessage).slice(0, 200) : null,
  replyCommitted,
  replySent,
  replyCharacters: replyText.length,
  replied,
  catalog,
};
const inputsHash = createHash('sha256')
  .update(bytes)
  .update(JSON.stringify(catalog))
  .update(commit)
  .digest('hex')
  .slice(0, 16);

const missing = [];
if (brokenLines > 0) missing.push('unparsable trace lines: ' + brokenLines);
if (!catalog || catalog.error) missing.push('capability catalog unreadable');
if (claims.userMessages < 1) missing.push('no user message in the trace');

const verdict = missing.length ? 'blocked' : replied && claims.errors === 0 ? 'pass' : 'fail';

const record = {
  agent: 'workflow-watcher',
  commitSha: commit || null,
  inputsHash,
  verdict,
  claims,
  evidence: { session, bytes: bytes.length },
  missing,
  cost: { requests: 0, tokens: 0, runtimeMs: 0 },
  startedAt: new Date(started).toISOString(),
  finishedAt: new Date().toISOString(),
};
record.cost.runtimeMs = Date.now() - started;
const target = out ?? '/tmp/agent-runs/workflow-watcher-' + inputsHash + '.json';
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(record, null, 2) + '\n');
console.log(JSON.stringify(record, null, 2));
