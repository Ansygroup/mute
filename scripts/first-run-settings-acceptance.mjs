// Capture the settings page from a booted Mute, so the drive and its effect are shown rather than
// asserted: Mute opens Settings on the section it was asked for, and a preference written from the
// page reaches the date and time example line without a reload.
//
// NOT RUN YET. This file has never executed. It was written on a Linux box with no display, and its
// first run is the dispatch that produces the frames. Treat it as unproven until then; the header
// says so on purpose, because an unrun capture that claims to work is worse than no capture.
//
// What it proves when it runs green: that the self-open ask moves the window from General to
// Voice & audio, that the page draws at the size it was asked for, and that the hour-cycle
// preference written from the page reaches the example line. What it does not prove: the microphone
// path. The ask here is injected over the server's own self-open route, not spoken, so nothing in
// these frames exercises speech recognition.
//
// One deliberate difference from the product path: the hour cycle is set by pressing the page's own
// control, not by the agent tool, because the tool routes a sentence through a model and this job
// has none. Same write, same effect; the sentence-to-tool hop is the part this cannot show.
//
// Usage, on a stack this repository already boots (`pnpm start`, UI on 127.0.0.1:4310):
//   FIRST_RUN_LOG=mute.log FIRST_RUN_ORIGIN=http://127.0.0.1:4310 \
//   FIRST_RUN_OUT=first-run-evidence node scripts/first-run-settings-acceptance.mjs --size 1440x900
// Run it twice, once per size. Chrome is launched at that size, so no window is resized and no
// frame is mislabelled; the script still refuses a viewport that is not the size it asked for.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { accessKeyFrom, openBrowser, redactor } from './lib/browser-driver.mjs';

const argOf = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : process.argv[at + 1];
};

const origin = process.env.FIRST_RUN_ORIGIN ?? 'http://127.0.0.1:4310';
const logPath = process.env.FIRST_RUN_LOG ?? 'mute.log';
const outDir = path.resolve(process.env.FIRST_RUN_OUT ?? 'first-run-settings-evidence');
const size = argOf('size', '1440x900');
const [width, height] = size.split('x').map(Number);

if (!width || !height) {
  console.error(`--size wants WIDTHxHEIGHT, got ${size}`);
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const key = accessKeyFrom(logPath);
const { redact } = redactor(key);
const carries = (text) =>
  Boolean(text) && (text.includes(key) || text.includes(encodeURIComponent(key)));

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The viewport is the driver's to report, so a frame at the wrong width fails instead of carrying a
// name that lies about it.
async function requireSize(page) {
  const seen = await page.evaluate('({ width: window.innerWidth, height: window.innerHeight })');
  if (seen.width !== width || seen.height !== height)
    throw new Error(
      `this page is ${seen.width}x${seen.height}, not the ${width}x${height} asked for; ` +
        'Chrome was launched at the wrong size',
    );
}

async function openSection(page, section) {
  const answer = await page.evaluate(`(async () => {
    const res = await fetch('/api/computer-use/self-open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: ${JSON.stringify(section)} }),
    });
    return { status: res.status, body: await res.text() };
  })()`);
  if (answer.status !== 200)
    throw new Error(
      `the self-open ask for "${section}" was refused with ${answer.status}: ${redact(answer.body)}`,
    );
  return answer.body;
}

// Wait for the heading, never for a timeout: a fixed sleep is how a capture lands on the wrong
// section and nobody notices until someone reads the picture.
async function waitForHeading(page, wanted, forbidden) {
  const deadline = Date.now() + 30_000;
  let seen = '';
  while (Date.now() < deadline) {
    seen = (await page.evaluate('document.body.innerText').catch(() => '')) || '';
    if (seen.includes(wanted)) return seen;
    if (forbidden && seen.includes(forbidden))
      throw new Error(
        `the window stayed on "${forbidden}" instead of opening "${wanted}"; ` +
          'this frame would show the wrong section',
      );
    await settle(150);
  }
  throw new Error(`"${wanted}" never appeared; the page said: ${redact(seen.slice(0, 400))}`);
}

const browser = await openBrowser({ outDir, redact, carries, width, height });
try {
  // Land on General first, so the ask has somewhere to move from and the frame proves the move
  // rather than a page that happened to open on Voice & audio.
  await browser.navigate(`${origin}/settings#access=${key}`);
  await waitForHeading(browser, 'Date & time', undefined);
  await requireSize(browser);

  // 1. The ask: General to Voice & audio, at this width. Staying on General is the bug this frame
  //    exists to catch, so it fails the job rather than asking a reader to notice.
  await openSection(browser, 'voice');
  await waitForHeading(browser, 'Voice & audio', 'Date & time');
  await settle(400);
  await browser.shot(`settings-voice-${width}x${height}.png`);

  // 2. The hour cycle, back in General, where the example line sits.
  await openSection(browser, 'general');
  const before = await waitForHeading(browser, 'Date & time', 'Voice & audio');
  if (!/\b\d{1,2}:\d{2}\s?(AM|PM)\b/.test(before))
    throw new Error(
      'no 12-hour time on General before the change, so there is nothing for the refresh to be ' +
        'measured against; the runner may already be on 24-hour',
    );

  // The Clock row is a three-way control. A loose match over the whole page can hit a label that
  // wraps the row and contains the text, which presses nothing and looks exactly like a refresh
  // that did not happen - so the search is scoped to the row and the segment has to BE the name.
  const pressed = await browser.evaluate(`(() => {
    const name = (el) =>
      (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ');
    const label = [...document.querySelectorAll('*')].find(
      (el) => el.children.length === 0 && /^Clock$/i.test(name(el)),
    );
    const scope = label ? label.parentElement : null;
    const segment =
      scope &&
      [...scope.querySelectorAll('button,[role="radio"],[role="option"]')].find((el) =>
        /^24[\\s-]?hour$/i.test(name(el)),
      );
    if (!segment) return 'no 24-hour segment beside the Clock label';
    segment.click();
    return true;
  })()`);
  if (pressed !== true)
    throw new Error(`the 24-hour segment was not pressed: ${redact(String(pressed))}`);

  // Written before the wait, so a failure leaves the page as it was rather than only a sentence.
  await browser.shot(`settings-hourcycle-${width}x${height}-pressed.png`);

  const deadline = Date.now() + 20_000;
  let after = '';
  while (Date.now() < deadline) {
    after = (await browser.evaluate('document.body.innerText').catch(() => '')) || '';
    if (/\b(1[3-9]|2[0-3]):\d{2}\b/.test(after)) break;
    await settle(200);
  }
  if (/\b\d{1,2}:\d{2}\s?(AM|PM)\b/.test(after))
    throw new Error(
      'the example line still reads a 12-hour time after the change; the refresh did not happen',
    );
  if (!/\b(1[3-9]|2[0-3]):\d{2}\b/.test(after))
    throw new Error(
      `no 24-hour time after the change; the page said: ${redact(after.slice(0, 400))}`,
    );

  await browser.shot(`settings-hourcycle-${width}x${height}.png`);
  console.log(`captured ${width}x${height} into ${outDir}`);
} finally {
  browser.close();
}
