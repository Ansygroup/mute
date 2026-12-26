#!/usr/bin/env node
// Does a keyless install answer a real message with the model Mute downloads for itself?
//
// Every other first-run check either uses a stub model or stops before the road matters. This one
// waits for the road the product actually builds - the model on this computer - and then sends one
// message and requires the reply to come back from it. It is the only check that can say the
// keyless path works rather than that it worked once on somebody's machine.
//
// One line per phase, in the order the server reported them, so the log reads top to bottom without
// a parser:
//   phase not-installed at 0 ms
//   phase downloading at 1204 ms - Downloading the model Mute runs on this computer: 0.4 GB of 2.5 GB (16%)
//   phase starting at 903112 ms - Starting Qwen3 4B Instruct on this computer.
//   phase ready at 908455 ms
//   reply from mute-local-4b in 2310 ms: "Done. Hello!"
//
// It fails with a named reason, never a timeout: a phase that stops trying (cannot-run, failed,
// unsupported) is reported with the server's own sentence, because that sentence is the person's
// only clue and the check's job is to carry it, not to summarise it.
//
// Usage, on a stack this repository already boots with no provider configured (which is what starts
// the road; an install with a key of its own never prepares it):
//   FIRST_RUN_LOG=mute.log FIRST_RUN_ORIGIN=http://127.0.0.1:4310 \
//   FIRST_RUN_OUT=first-run-local-model node scripts/first-run-local-model.mjs
// The download is about 2.5 GB on a cold machine, so the default budget is 30 minutes and
// --budget-seconds lowers or raises it.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { accessKeyFrom, openBrowser, redactor } from './lib/browser-driver.mjs';
import { servedModelProblem } from './lib/local-model-answer.mjs';

const argOf = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
};

const origin = process.env.FIRST_RUN_ORIGIN ?? 'http://127.0.0.1:4310';
const logPath = process.env.FIRST_RUN_LOG ?? 'mute.log';
const outDir = path.resolve(process.env.FIRST_RUN_OUT ?? 'first-run-local-model');
const prompt = process.env.LOCAL_MODEL_PROMPT ?? 'Say hello, in one short sentence.';
const budgetSeconds = Number(argOf('budget-seconds', process.env.LOCAL_MODEL_BUDGET ?? 1800));
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

mkdirSync(outDir, { recursive: true });
const key = accessKeyFrom(logPath);
const { redact } = redactor(key);
const carries = (text) =>
  Boolean(text) && (text.includes(key) || text.includes(encodeURIComponent(key)));

const started = Date.now();
const lines = [];
const say = (line) => {
  lines.push(line);
  console.log(redact(line));
};

const terminal = new Set(['cannot-run', 'failed', 'unsupported']);
const browser = await openBrowser({ outDir, redact, carries, width: 1280, height: 800 });
try {
  await browser.navigate(`${origin}/#access=${key}`);
  await settle(6_000);

  // A fresh install opens onboarding, not the chat: the road prepares behind it, but the composer
  // this check types into only exists once the walk has pressed through to the thread. Four runs on
  // three heads failed here by construction - the model reached ready and the composer never
  // existed, because the page was the welcome screen. The same walk the first-run chat check uses,
  // so the two cannot disagree about what "the chat" is; it clicks the control itself rather than
  // its position, so a button below the fold is still pressed.
  // A composer that exists with no box is not a chat: the app keeps the chat mounted at zero size
  // behind other routes, so asking whether the element exists answers true on a page nobody can type
  // into. The stricter question is the one worth asking - a run that passes on a zero-size element on
  // the wrong page would report a keyless answer that never happened.
  const chatComposer = async () => {
    const shape = await browser.evaluate(`(() => {
      const node =
        document.querySelector('[contenteditable="true"]') ||
        document.querySelector('textarea') ||
        document.querySelector('.composer-circle');
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        route: (location.hash || location.pathname || '').slice(0, 80),
      };
    })()`);
    return shape && shape.width > 0 && shape.height > 0 ? shape : null;
  };
  const walk = await browser.walkSteps({
    until: async () => Boolean(await chatComposer()),
    timeoutMs: 240_000,
  });
  const shape = await chatComposer();
  if (!shape)
    throw new Error(
      `the chat never opened: steps ${JSON.stringify(walk.steps)} presses ` +
        `${JSON.stringify(walk.presses)}, and the page has no composer with a box on it`,
    );
  say(
    `walked ${walk.presses.length} onboarding step(s): ` +
      `${walk.presses.map((press) => press.label).join(' -> ') || '(none needed)'}`,
  );

  // The road's own report, read from the page so the session is the person's and the answer is the
  // server's. `phase` is the only thing this waits on; the message rides along for the log.
  const report = async () =>
    JSON.parse(
      await browser.evaluate(`(async () => {
        const res = await fetch('/api/models', { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        const local = body.localModel ?? null;
        return JSON.stringify({
          phase: local?.phase ?? null,
          message: local?.message ?? null,
          id: local?.model?.id ?? null,
        });
      })()`),
    );

  let last = null;
  let seen = null;
  while (Date.now() - started < budgetSeconds * 1000) {
    seen = await report().catch(() => last);
    if (!seen || seen.phase === null)
      throw new Error(
        'the server reported no local model at all, so this install is not on the keyless road; ' +
          'start it with no provider configured and no key in the environment',
      );
    if (seen.phase !== last) {
      const at = Date.now() - started;
      say(`phase ${seen.phase} at ${at} ms${seen.message ? ` - ${seen.message}` : ''}`);
      last = seen.phase;
      if (terminal.has(seen.phase))
        throw new Error(
          `the road stopped at ${seen.phase}: ${seen.message ?? '(no sentence)'} - this machine ` +
            'cannot run the model, and that sentence is what a person would see',
        );
    }
    if (seen.phase === 'ready') break;
    await settle(1_000);
  }
  if (seen?.phase !== 'ready')
    throw new Error(
      `the road did not reach ready within ${budgetSeconds}s; last phase ${seen?.phase ?? 'none'}`,
    );

  // One message, from the composer a person uses, and the reply has to be the road's own model.
  //
  // Ready is a fact about the model, not about the page: the first run on a clean runner printed
  // ready at 27,697 ms and then threw "no composer on screen", so the composer is not there the
  // instant the model is. Waiting for it here separates the two questions - whether the composer
  // arrives, and how long it takes - from whether the model answers, which is what this runner is
  // for. The wait is bounded and it reports which one it was.
  const typedAt = Date.now();
  const composerBudgetMs = Number(process.env.FIRST_RUN_COMPOSER_WAIT_MS ?? 60_000);
  let waitedForComposer = 0;
  for (;;) {
    try {
      await browser.typeMessage(prompt);
      break;
    } catch (error) {
      if (!/no composer on screen/.test(String(error?.message))) throw error;
      if (Date.now() - typedAt > composerBudgetMs)
        throw new Error(
          `the composer was still absent ${Math.round((Date.now() - typedAt) / 1000)}s after the model was ready; ` +
            'that is the page, not the model',
        );
      waitedForComposer = Date.now() - typedAt;
      await settle(500);
    }
  }
  if (waitedForComposer > 0) say(`composer appeared ${waitedForComposer} ms after ready`);
  await browser.submitMessage();
  let bubble = null;
  while (Date.now() - typedAt < 120_000) {
    await settle(500);
    const answer = JSON.parse(
      await browser.evaluate(`(() => {
        const nodes = [...document.querySelectorAll('.message-assistant')];
        const last = nodes[nodes.length - 1];
        return JSON.stringify({
          count: nodes.length,
          text: (last?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200),
        });
      })()`),
    );
    if (answer.count > 0 && answer.text) bubble = answer;
    if (bubble && bubble.text.length > 0) break;
  }
  if (!bubble) throw new Error('the message was sent and no reply bubble appeared within 120s');
  const repliedAt = Date.now() - typedAt;

  // The provider that answered, from the server's own call log: the local road's id, not a stub and
  // not a keyed provider.
  const served = await report();
  say(
    `reply from ${served.id ?? '(no model named)'} in ${repliedAt} ms: ${JSON.stringify(bubble.text)}`,
  );
  // A missing id is a failure, not a pass: the run has to be able to say which provider answered.
  const answeredBy = servedModelProblem(served.id);
  if (answeredBy) throw new Error(answeredBy);

  writeFileSync(
    path.join(outDir, 'report.json'),
    JSON.stringify(
      { lines, phase: served.phase, model: served.id, reply: bubble.text, repliedAt },
      null,
      2,
    ),
  );
  console.log(`keyless first answer proven in ${Date.now() - started} ms`);
} finally {
  await browser.close?.();
}
