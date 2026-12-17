import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { usesLitePrompt } from '../src/providers/pi/index.ts';
import { liteSystemPrompt, standardPromptPrefix } from '../src/shared/prompt-profile.ts';
import { MEASURED_REQUEST_CHARACTERS } from '../src/shared/request-budget.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';

const standard = { systemPrompt: `${standardPromptPrefix} and the rest` };

test('a free-tier endpoint answers under the lite prompt', () => {
  assert.equal(usesLitePrompt(standard, 'http://127.0.0.1:3000/v1/free-tier'), true);
  assert.equal(usesLitePrompt(standard, 'http://localhost/v1/free-tier/'), true);
  // The app's own origin serving the OpenAI-compatible rail, which is the same free endpoint.
  assert.equal(usesLitePrompt(standard, 'https://mute.example/v1', 'https://mute.example'), true);
});

test('a keyed provider keeps the full prompt', () => {
  assert.equal(usesLitePrompt(standard, 'https://api.openai.com/v1'), false);
  assert.equal(usesLitePrompt(standard, undefined), false);
});

test('an attempt the caller marked lite still gets the lite prompt', () => {
  assert.equal(
    usesLitePrompt({ ...standard, litePrompt: true }, 'https://api.openai.com/v1'),
    true,
  );
});

test('a task or proactive prompt is never replaced', () => {
  const task = { systemPrompt: 'Work only on this saved task.' };
  assert.equal(usesLitePrompt(task, 'https://mute.example/v1/free-tier/'), false);
  assert.equal(usesLitePrompt({ ...task, litePrompt: true }, undefined), false);
});

test('the lite prompt is smaller than the standard one, measured', () => {
  const full = systemPrompt({} as never);
  const lite = liteSystemPrompt();
  assert.ok(lite.length < full.length);
  // The numbers this change was justified with, re-measured rather than quoted.
  assert.ok(full.length > 4_000, `the standard prompt is ${full.length} characters`);
  assert.ok(lite.length < 1_500, `the lite prompt is ${lite.length} characters`);
  assert.ok(
    full.length + lite.length < MEASURED_REQUEST_CHARACTERS,
    'both prompts fit the request budget on their own',
  );
  assert.ok(
    MEASURED_REQUEST_CHARACTERS - lite.length > MEASURED_REQUEST_CHARACTERS - full.length,
    'the lite prompt leaves more of the budget for the owner',
  );
});

test('the free-tier choice is wired where the system prompt is built, not only defined', () => {
  // The helper is only worth anything if the call site uses it. This reads the file the agent
  // Builds its system prompt in, because that code runs inside a factory no unit test reaches.
  const source = readFileSync(new URL('../src/providers/pi/index.ts', import.meta.url), 'utf8');
  assert.ok(
    /const basePrompt = usesLitePrompt\(/.test(source),
    'the base prompt is chosen by usesLitePrompt',
  );
  assert.ok(
    !/input\.litePrompt === true && isStandardSystemPrompt/.test(source),
    'the old two-way check is gone from the call site',
  );
});
