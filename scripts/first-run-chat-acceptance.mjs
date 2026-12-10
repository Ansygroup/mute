#!/usr/bin/env node
// Does a new person reach a chat thread and see an answer?
//
// The first-run report stops short of that: onboarding stalled and no conversation ever opened.
// This drives the browser past the email step into a chat thread, sends one synthetic message,
// And waits for the reply the synthetic model server returns. It is local coverage only: the
// Model is the stub in `scripts/synthetic-model-server.mjs`, so a green run proves the app can
// Carry a message to a compatible endpoint and render the answer. It proves nothing about a real
// Model, a desktop build, or a connected account, and none of those happen here.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { accessKeyFrom, openBrowser, redactor } from './lib/browser-driver.mjs';

const origin = process.env.FIRST_RUN_ORIGIN ?? 'http://127.0.0.1:4310';
const outDir =
  process.env.FIRST_RUN_OUT ?? path.join(process.env.TMPDIR ?? '/tmp', 'first-run-chat');
const logPath = process.env.FIRST_RUN_LOG ?? 'mute.log';
const prompt = process.env.SYNTHETIC_CHAT_PROMPT ?? 'Say hello to prove the first run works.';
const expected = process.env.SYNTHETIC_MODEL_REPLY ?? 'Synthetic local reply: the first run works.';

const key = accessKeyFrom(logPath);
const { redact, carries, encoded } = redactor(key);

mkdirSync(outDir, { recursive: true });
const browser = await openBrowser({ outDir, redact, carries });
const steps = [];
const record = (step, detail) => {
  steps.push({ step, ...detail });
  console.log(JSON.stringify({ step, ...detail }));
};

try {
  await browser.navigate(`${origin}/#access=${key}`);

  // The walk reads the step the page marks itself with and presses whichever footer control moves
  // That step on, so it follows the journey instead of a list of labels that the screens can rename.
  // It stops when the message field is on screen, which is the thread itself.
  const walk = await browser.walkSteps({
    until: async () => Boolean(await browser.evaluate("!!document.querySelector('textarea')")),
    timeoutMs: 120_000,
  });
  if (!walk.reached) {
    await browser.shot('01-no-chat.png');
    record('chat-not-reached', { steps: walk.steps, ...(await browser.diagnostics()) });
    throw new Error(
      `chat thread: no message field after the steps ${walk.steps.join(' -> ') || 'none'}. Visible text: ${
        (await browser.visibleText()).slice(0, 200) || 'nothing on screen'
      }`,
    );
  }
  record('onboarding-walked', { steps: walk.steps });
  const chat = await browser.visibleText();
  await browser.shot('01-chat-thread.png');
  record('chat-opened', { composerVisible: true, text: redact(chat.slice(0, 300)) });

  await browser.fill('textarea', prompt);
  await browser.shot('02-message-typed.png');

  // Send through the composer itself rather than a button label: the field's own form carries the
  // Submit, and a renamed button leaves that path alone.
  const sent = await browser.evaluate(`(() => {
    const field = document.querySelector('textarea');
    if (!field) return 'no-composer';
    const form = field.closest('form');
    if (form) {
      form.requestSubmit();
      return 'form-submit';
    }
    const button = field.parentElement?.querySelector('button:not([disabled])');
    if (!button) return 'no-submit';
    button.click();
    return 'button-click';
  })()`);
  record('message-sent', { via: sent });
  if (sent === 'no-composer' || sent === 'no-submit')
    throw new Error(`the composer could not send: ${sent}`);

  const answered = await browser.waitForText(expected, 'synthetic reply');
  await browser.shot('03-reply-visible.png');
  record('reply-visible', {
    replyVisible: true,
    text: redact(answered.slice(-400)),
  });
} finally {
  browser.close();
  const report = JSON.stringify({ steps }, null, 2);
  if (report.includes(key) || report.includes(encoded))
    throw new Error('the report carries the access key, so nothing is written');
  writeFileSync(path.join(outDir, 'report.json'), report);
}
