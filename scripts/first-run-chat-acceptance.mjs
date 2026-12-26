#!/usr/bin/env node
// Does a new person reach a chat thread and see an answer?
//
// The first-run report stops short of that: onboarding stalled and no conversation ever opened.
// This drives the browser past the email step into a chat thread, sends one synthetic message,
// And waits for the reply the synthetic model server returns. It is local coverage only: the
// Model is the stub in `scripts/synthetic-model-server.mjs`, so a green run proves the app can
// Carry a message to a compatible endpoint and render the answer. It proves nothing about a real
// Model, a desktop build, or a connected account, and none of those happen here.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { accessKeyFrom, openBrowser, redactor } from './lib/browser-driver.mjs';

const origin = process.env.FIRST_RUN_ORIGIN ?? 'http://127.0.0.1:4310';
const outDir =
  process.env.FIRST_RUN_OUT ?? path.join(process.env.TMPDIR ?? '/tmp', 'first-run-chat');
const logPath = process.env.FIRST_RUN_LOG ?? 'mute.log';
const prompt = process.env.SYNTHETIC_CHAT_PROMPT ?? 'Say hello to prove the first run works.';
const expected = process.env.SYNTHETIC_MODEL_REPLY ?? 'Synthetic local reply: the first run works.';

// Two ways to run this: against the stub, whose sentence is known in advance, and against a real
// Provider on a registered key, whose words are not. The live run is the number that matters for
// Speed, so it names the provider and the model it measured beside the number.
// A mode, not a probe. This is the run this script was asked to make, not a reading of the app or
// of the model: the chat job never sets FIRST_RUN_LIVE, so `live:false` is what every run of that
// job records, and on 2026-12-23 it was read as "the synthetic model was not reachable". The counts
// from the stub below are what answer that question.
const live = process.env.FIRST_RUN_LIVE === '1';
const provider = process.env.FIRST_RUN_PROVIDER ?? 'synthetic';
const model = process.env.FIRST_RUN_MODEL ?? 'synthetic-local';

const key = accessKeyFrom(logPath);
// What the stub has served so far, or undefined when it is not running in this job. The stub counts
// its own requests, so "the app called the model" is measured rather than inferred from a bubble.
const stubServed = async () => {
  const port = process.env.SYNTHETIC_MODEL_PORT ?? '4315';
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/health`);
    return await answer.json();
  } catch {
    return undefined;
  }
};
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

  // The walk reads the step the page marks itself with and presses whichever control moves that
  // Step on, so it follows the journey instead of a list of labels that the screens can rename. It
  // Stops when the composer is on screen, which is the thread itself.
  const walk = await browser.walkSteps({
    until: async () => Boolean(await browser.composer()),
    timeoutMs: 120_000,
  });
  if (!walk.reached) {
    await browser.shot('01-no-chat.png');
    record('chat-not-reached', {
      steps: walk.steps,
      presses: walk.presses,
      ...(await browser.diagnostics()),
    });
    throw new Error(
      `chat thread: no composer after the steps ${walk.steps.join(' -> ') || 'none'}. Visible text: ${
        (await browser.visibleText()).slice(0, 200) || 'nothing on screen'
      }`,
    );
  }
  record('onboarding-walked', { steps: walk.steps, presses: walk.presses });
  const chat = await browser.visibleText();
  await browser.shot('01-chat-thread.png');
  record('chat-opened', { composerVisible: true, text: redact(chat.slice(0, 300)) });

  // The composer's resting state is one circle, and the bar is the expanded state the owner asks
  // For by voice or by a tap. A person taps it before typing, so this does too; without the tap the
  // Bar is not in the DOM at all and this run would be typing into nothing.
  const expanded = await browser.evaluate(
    "(() => { const circle = document.querySelector('.composer-circle'); if (!circle) return false; circle.click(); return true; })()",
  );
  record('composer-expanded', { tapped: expanded });
  if (!expanded)
    throw new Error('the composer has no resting circle to tap, so the bar cannot open');
  // The bar is a lazy module behind Suspense, so the tap starts a load: wait for the real editor
  // Rather than for a fixed number of milliseconds, or the run types into a skeleton.
  let bar = '';
  for (let attempt = 0; attempt < 100 && !bar; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    bar = await browser.evaluate(
      'document.querySelector(\'[contenteditable="true"], textarea\') ? "ready" : ""',
    );
  }
  record('composer-bar', { ready: Boolean(bar) });
  if (!bar) throw new Error('the bar never appeared after tapping the resting circle');

  // The composer is a contenteditable element on this build, so typing goes in as browser text
  // Input after focusing it, and the message goes out on Enter: both are what a person does, and
  // Neither depends on a button label.
  const composer = await browser.typeMessage(prompt);
  await browser.shot('02-message-typed.png');
  const typed = await browser.evaluate(
    "document.querySelector('[contenteditable=\"true\"], textarea')?.innerText?.slice(0, 120) ?? ''",
  );
  record('message-typed', { composer, typed: redact(typed) });
  const sent = await browser.submitMessage();
  record('message-sent', { via: sent });

  // Does the reply stay on screen, and is it a visible bubble? Sampled rather than assumed: each
  // Sample records whether the sentence is in the DOM, whether its element has a real box, and the
  // Background of the nearest element that paints one (the bubble). The check waits for the page to
  // Settle, meaning the reply is present, visible, in a painted bubble, and unchanged across three
  // Samples, and only then takes the picture. Run 48657686800 passed on a read of `innerText` while
  // Its screenshot showed `Picking a path...` instead of the reply, so the read and the picture are
  // Now both recorded with their times and the timeline between them.
  const sentAt = Date.now();
  const timeline = [];
  let firstSeenAt = null;
  let settledAt = null;
  let previous = null;
  let stable = 0;
  const deadline = Date.now() + 60_000;
  const sampleReply = () =>
    browser.evaluate(`(() => {
      const live = ${JSON.stringify(live)};
      const needle = ${JSON.stringify(expected)};
      const nodes = live
        ? [...document.querySelectorAll('.message-assistant')].filter(
            (item) => (item.textContent || '').trim() !== '',
          )
        : [...document.querySelectorAll('body *')].filter(
            (item) =>
              (item.textContent || '').includes(needle) &&
              ![...item.children].some((child) => (child.textContent || '').includes(needle)),
          );
      const node = nodes.at(-1);
      const box = node?.getBoundingClientRect();
      let bubble = null;
      for (let current = node; current && current !== document.body; current = current.parentElement) {
        const background = getComputedStyle(current).backgroundColor;
        if (background && background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') {
          bubble = background;
          break;
        }
      }
      return {
        count: nodes.length,
        inDom: Boolean(node),
        visible: Boolean(node) && box.width > 0 && box.height > 0,
        box: box ? [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)] : null,
        bubble,
        text: node ? (node.textContent || '').trim().slice(0, 300) : '',
      };
    })()`);

  // The welcome block is an assistant bubble too, so a live run counts the assistant bubbles
  // Before it sends and only accepts one that arrived after the count.
  const assistantBefore = live
    ? await browser.evaluate("document.querySelectorAll('.message-assistant').length")
    : 0;
  const stubBefore = await stubServed();
  record('model', {
    mode: live ? 'live' : 'stub',
    live,
    provider,
    model,
    assistantBefore,
    stubBefore: stubBefore?.served,
  });

  let sample = null;
  while (Date.now() < deadline) {
    sample = await sampleReply();
    const reached = live ? sample.count > assistantBefore : sample.inDom;
    sample = { ...sample, inDom: reached };
    const at = Date.now() - sentAt;
    const shaped = `${sample.inDom}|${sample.visible}|${sample.bubble}|${JSON.stringify(sample.box)}`;
    if (shaped !== previous) {
      timeline.push({ at, ...sample });
      previous = shaped;
    }
    if (sample.inDom && firstSeenAt === null) firstSeenAt = at;
    const ready = sample.inDom && sample.visible && Boolean(sample.bubble);
    stable = ready ? stable + 1 : 0;
    if (stable >= 3) {
      settledAt = at;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const readAt = Date.now();
  await browser.shot('03-reply-visible.png');

  // The owner asked for pictures of the pages a person opens, so the run leaves with them beside
  // The chat: the board, the settings page and the memory page, each a real page from this run.
  const pages = [
    ['04-tasks.png', '/tasks'],
    ['05-settings.png', '/settings'],
    ['06-memory.png', '/memory'],
  ];
  for (const [file, route] of pages) {
    if (route === '/memory') {
      // The cheapest discriminator there is, taken right before the navigation that hangs. If the
      // page answers after five seconds, the renderer was healthy and the failure is the navigation
      // or the session; if it does not answer, the page took the renderer down and this picture is
      // the last thing it did.
      await new Promise((done) => setTimeout(done, 5000));
      const answered = await browser
        .evaluate(
          "(() => ({ readyState: document.readyState, text: (document.body?.innerText ?? '').slice(0, 200) }))()",
        )
        .catch((error) => ({ error: String(error?.message ?? error) }));
      const shot = await browser
        .shot('05b-before-memory.png')
        .then(() => 'taken')
        .catch((error) => `failed: ${String(error?.message ?? error)}`);
      record('before-memory', { ...answered, shot });
    }
    try {
      await browser.navigate(`${origin}${route}#access=${key}`);
    } catch (cause) {
      // A navigation that never answers leaves the run with one line and no screen. Say what the
      // page met before the wait began: a dialog blocks the renderer, and the console and the
      // requests say whether the page was doing anything at all.
      record('page-navigate-failed', { route, ...browser.met() });
      throw cause;
    }
    await new Promise((done) => setTimeout(done, 2500));
    await browser.shot(file);
    record('page-shot', { file, route });
  }
  const shotAt = Date.now();

  // Keep watching after the picture: if the reply is taken off the screen and replaced by a working
  // State, the timeline says so, and that is a defect in the app rather than a picture taken early.
  const afterShotUntil = Date.now() + 2_500;
  while (Date.now() < afterShotUntil) {
    const later = await sampleReply();
    const at = Date.now() - sentAt;
    const shaped = `after:${later.inDom}|${later.visible}|${JSON.stringify(later.box)}`;
    if (shaped !== previous) {
      timeline.push({ at, afterShot: true, ...later });
      previous = shaped;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const stubAfter = await stubServed();
  record('stub', { before: stubBefore?.served, after: stubAfter?.served });
  record('reply-timeline', {
    firstSeenMs: firstSeenAt,
    settledMs: settledAt,
    readAtMs: readAt - sentAt,
    shotAtMs: shotAt - sentAt,
    samples: timeline,
  });
  if (settledAt === null)
    throw new Error(
      `the reply never settled as a visible bubble (stub served ${JSON.stringify(stubAfter?.served ?? 'nothing')}): ${JSON.stringify(timeline).slice(0, 600)}`,
    );
  record('reply-visible', {
    replyVisible: true,
    settledMs: settledAt,
    bubble: sample.bubble,
    box: sample.box,
    text: redact(sample.text || expected),
  });

  // One answer is a sample, not a number. The same message is sent again on request, so three
  // Answers and three call counts come from one tree and "stable" is shown rather than claimed.
  const repeats = Math.max(1, Number(process.env.FIRST_RUN_TURNS ?? '1'));
  // A bubble is not an answer. The app draws its own failures and its own notices in the same bubble
  // A real reply uses, so the run says which one it got: an error, the "no tool ran" draft notice
  // With nothing beside it, an empty bubble, or an answer to the greeting.
  const realAnswer = (text) => {
    const cleaned = String(text ?? '')
      .replace(/No tool ran in this turn[\s\S]*?Treat it as a draft, not a receipt\./i, '')
      .replace(/\d{1,2}:\d{2}\s?(?:AM|PM)/gi, '')
      .trim();
    if (!cleaned) return { answer: false, why: 'the bubble carries only the app notice' };
    if (/^(I couldn't finish this|The model request failed|Nothing was answered)/i.test(cleaned))
      return { answer: false, why: 'the bubble is the app reporting a failed turn' };
    return { answer: true, why: '' };
  };
  const first = realAnswer(sample.text);
  const turns = [
    {
      turn: 1,
      firstSeenMs: firstSeenAt,
      settledMs: settledAt,
      text: sample.text,
      realAnswer: first.answer,
      why: first.why,
    },
  ];
  for (let turn = 2; turn <= repeats; turn += 1) {
    /*
     * The page pictures above leave the browser on /memory. The chat route stays mounted while
     * another page is on screen, so its composer is in the DOM at zero size and a turn typed from
     * there is typed into a hidden page - measured 2026-12-24, two of three repeats failed that way
     * and it read as a composer defect. Come back to the chat before every repeat, so each turn is
     * sent from the page a person would be looking at.
     */
    /*
     * The walk above leaves the browser on /memory, and the page it left can also be a document the
     * driver is no longer attached to. Take the app's own page again before asking it anything, so
     * every repeat starts from a session the driver holds rather than one the walk replaced.
     */
    await browser.reattach();
    await browser.navigate(`${origin}/#access=${key}`);
    await new Promise((done) => setTimeout(done, 1000));
    // The route is read from the page, not asserted: a literal here recorded `/` on a run that was
    // on /memory, and the composer check below then failed for a reason the log did not name.
    const here = await browser
      .evaluate('({ path: location.pathname, ready: document.readyState })')
      .catch(() => null);
    record('turn-route', { turn, route: here?.path ?? null, url: browser.url?.() ?? null });
    if (!here || here.path !== '/')
      throw new Error(
        `the chat is not the page on screen on turn ${turn}: the driver holds ` +
          `${here?.path ?? 'no document'} (${browser.url?.() || 'no URL'}), and the chat is the page at /`,
      );
    // "/clear" is the app's own way to start a fresh conversation, so every repeat is a first turn
    // In a cleared thread rather than a continuation that is easy to answer.
    //
    // Two things have to be true before the count means anything, and counting alone cannot tell
    // them apart. Measured 2026-12-25 on the booted app: /clear moves chatClearedAt and leaves
    // exactly one assistant bubble ("Started a fresh chat..."), because every transcript read
    // filters created_at >= chat_cleared_at (src/server/app.ts:867) - so `count <= 1` is the right
    // assertion. But a send that never happened leaves the count exactly where it was, and ten
    // seconds later that reads the same as a clear that did nothing. So: wait until the chat's own
    // composer is the visible one (the chat route stays mounted behind other pages, and a composer
    // on a hidden page swallows the text), submit, and require chatClearedAt to have moved before
    // trusting the count.
    // What has to be on screen is the chat's composer, and it has two states: the resting circle
    // (`.composer-circle`, rendered while `composerOpen` is false) and the open bar with its editor.
    // Once opened, the page keeps it open for the rest of the session - `setComposerOpen(true)` is
    // the only thing that moves it and the only `false` is the Escape key (chat.tsx:532, 545, 904) -
    // so after turn 1 there is no circle to find and never will be again. Requiring the circle on
    // turn 2 asked the page to close a composer it deliberately leaves open; that is the failure
    // this replaces. Either state counts, and the driver types into whichever is there.
    const visibleComposer = `(() => {
      const shown = (node) => {
        if (!node) return false;
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return (
          box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        );
      };
      const circle = shown(document.querySelector('.composer-circle'));
      const editor = shown(document.querySelector('[contenteditable="true"]'));
      return JSON.stringify({ circle, editor });
    })()`;
    let visible = { circle: false, editor: false };
    for (let attempt = 0; attempt < 100 && !visible.circle && !visible.editor; attempt += 1) {
      visible = JSON.parse(await browser.evaluate(visibleComposer));
      if (!visible.circle && !visible.editor)
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    /*
     * Waiting is not enough on its own: the chat stays mounted behind another page with its composer
     * at zero size, so a page on /settings or /memory never grows one however long the wait. Ask for
     * the chat once, take the app's page again, and wait a second time before calling it a failure -
     * and record the recovery, because a check that heals itself silently hides the route it was on.
     */
    if (!visible.circle && !visible.editor) {
      await browser.reattach();
      await browser.navigate(`${origin}/#access=${key}`).catch(() => {});
      for (let attempt = 0; attempt < 100 && !visible.circle && !visible.editor; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        visible = JSON.parse(await browser.evaluate(visibleComposer));
      }
      record('clear-composer-recovered', { turn, ...visible });
    }
    record('clear-composer', { turn, ...visible });
    if (!visible.circle && !visible.editor)
      throw new Error(
        `the chat is not on screen to send /clear from on turn ${turn}: neither the composer nor ` +
          'its resting circle is visible',
      );
    const clearedAtBefore = await browser.evaluate(
      `(async () => (await (await fetch('/api/state')).json()).chatClearedAt ?? null)()`,
    );
    await browser.typeMessage('/clear');
    await browser.submitMessage();
    let cleared = false;
    let landed = false;
    for (let attempt = 0; attempt < 100 && !cleared; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const seen = await browser.evaluate(`(async () => {
        const state = await (await fetch('/api/state')).json().catch(() => null);
        return JSON.stringify({
          at: state?.chatClearedAt ?? null,
          count: document.querySelectorAll('.message-assistant').length,
        });
      })()`);
      const { at, count } = JSON.parse(seen);
      if (at && at !== clearedAtBefore) landed = true;
      cleared = landed && count <= 1;
    }
    record('cleared', { turn, cleared, landed, clearedAtBefore });
    if (!cleared && !landed)
      throw new Error(`the /clear never reached the server before turn ${turn} - nothing was sent`);
    if (!cleared) throw new Error(`the conversation did not clear before turn ${turn}`);
    const before = await browser.evaluate("document.querySelectorAll('.message-assistant').length");
    await browser.typeMessage(prompt);
    const startedAt = Date.now();
    await browser.submitMessage();
    let seenAt = null;
    let doneAt = null;
    let last = '';
    let stable = 0;
    let answer = '';
    while (Date.now() - startedAt < 60_000) {
      const now = await sampleReply();
      const reached = now.count > before;
      if (reached && now.visible && now.bubble) {
        if (seenAt === null) seenAt = Date.now() - startedAt;
        const shaped = JSON.stringify(now);
        stable = shaped === last ? stable + 1 : 0;
        last = shaped;
        answer = now.text;
        if (stable >= 2) {
          doneAt = Date.now() - startedAt;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const judged = realAnswer(answer);
    turns.push({
      turn,
      firstSeenMs: seenAt,
      settledMs: doneAt,
      text: answer,
      realAnswer: judged.answer,
      why: judged.why,
    });
    if (doneAt === null)
      throw new Error(`turn ${turn} never settled as a visible bubble after ${60_000} ms`);
  }
  record('turns', { turns: turns.map((entry) => ({ ...entry, text: redact(entry.text) })) });

  // Which road answered: the provider's own host and model on the last calls, the way the map asks
  // For it, so a keyed run cannot be read as a keyless one.
  const callLines = readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.includes('[call]'))
    .slice(-10)
    .map((line) => redact(line));
  record('call-lines', { lines: callLines });
  const callCounts = readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.includes('[calls]'))
    .slice(-40)
    .map((line) => redact(line));
  record('call-counts', { lines: callCounts });

  // The counts are written before the run is judged: a failed run is the one whose numbers are
  // Needed most, and the first version threw before writing them.
  const notAnswers = turns.filter((entry) => !entry.realAnswer);
  if (notAnswers.length)
    throw new Error(
      `turn${notAnswers.length === 1 ? '' : 's'} ${notAnswers.map((entry) => entry.turn).join(', ')} did not answer the greeting: ${notAnswers.map((entry) => `turn ${entry.turn} ${entry.why}`).join('; ')}`,
    );
} finally {
  browser.close();
  const report = JSON.stringify({ steps }, null, 2);
  if (report.includes(key) || report.includes(encoded))
    throw new Error('the report carries the access key, so nothing is written');
  writeFileSync(path.join(outDir, 'report.json'), report);
}
