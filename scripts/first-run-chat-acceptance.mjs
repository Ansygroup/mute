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
  let screen = await browser.waitForText('Skip for now', 'onboarding');
  record('onboarding-opened', { text: redact(screen.slice(0, 300)) });

  // The email step is optional, and linking a real account is out of scope for this check.
  await browser.clickText('Skip for now');
  for (let attempt = 0; attempt < 200; attempt++) {
    screen = await browser.visibleText();
    if (!screen.includes('Skip for now')) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  record('email-skipped', { text: redact(screen.slice(0, 300)) });

  // Whatever the model step offers, the connection is already in `.env`, so the way on is the
  // Control that finishes onboarding.
  for (const label of ['Continue', 'Done', 'Start chatting', 'Finish']) {
    const text = await browser.visibleText();
    if (!text.includes(label)) continue;
    await browser.clickText(label);
    break;
  }

  let composer = false;
  for (let attempt = 0; attempt < 200; attempt++) {
    composer = await browser.evaluate("!!document.querySelector('textarea')");
    if (composer) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const chat = await browser.visibleText();
  if (!composer)
    throw new Error(
      `chat thread: no message field on screen. Visible text: ${redact(chat.slice(0, 500))}`,
    );
  await browser.shot('01-chat-thread.png');
  record('chat-opened', { composerVisible: true, text: redact(chat.slice(0, 300)) });

  await browser.fill('textarea', prompt);
  await browser.shot('02-message-typed.png');
  for (const label of ['Send', 'Send message']) {
    const text = await browser.visibleText();
    if (!text.includes(label)) continue;
    await browser.clickText(label);
    break;
  }
  await browser.evaluate(`(() => {
    const field = document.querySelector('textarea');
    if (!field) return false;
    const form = field.closest('form');
    if (form) { form.requestSubmit(); return true; }
    return false;
  })()`);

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
