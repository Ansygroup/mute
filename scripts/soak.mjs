#!/usr/bin/env node
// One leg of the 24-hour conversation soak: talk to a running Mute the way a person would, and
// Record every exchange so an interruption is a row with a reason rather than a gap.
//
// Usage: node scripts/soak.mjs --base http://127.0.0.1:4310 --token TOKEN --minutes 345 \
//     --out soak/leg-1.jsonl [--every 300] [--capabilities]
//
// The server is booted by the workflow; this script only speaks HTTP to it, so a leg that dies
// Leaves the rows it already wrote and the next leg starts a fresh server on the same artifact.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] !== undefined ? argv[at + 1] : fallback;
};
const base = option('base', 'http://127.0.0.1:4310').replace(/\/$/, '');
const token = option('token', process.env.MUTE_AUTH_TOKEN ?? '');
const minutes = Number(option('minutes', '345'));
const every = Number(option('every', '300')) * 1000;
const out = option('out', 'soak/leg.jsonl');
// The leg job boots the server and keeps its log beside the artifact, so the quota refusals the
// Provider wrote there are the one place a leg can learn it was blocked rather than broken.
const serverLog = option('log', '');
const withCapabilities = argv.includes('--capabilities');
const turnLimitMs = 180_000;

const headers = { authorization: `Bearer ${token}` };
const record = (row) => {
  mkdirSync(dirname(out), { recursive: true });
  appendFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`);
};

async function json(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...headers, ...init.headers },
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : undefined;
}

// `/api/state` returns the id at the top level. Reading `state.thread.id` gave undefined, and every
// Exchange then asked for `?threadId=undefined`, which the server refused with a 400. The leg ran
// Five hours and forty-five minutes that way, sent nothing, and still reported success.
export const threadIdFrom = (state) => state?.threadId;

// How many exchanges the leg was meant to make in the time it was given.
export const plannedExchanges = (minutes, everyMs) =>
  Math.max(1, Math.floor((minutes * 60_000) / everyMs));

// The leg fails for one of two reasons, and they are not the same reason: fewer exchanges than it
// Planned means the measurement is invalid (the tool broke), while a leg that made its exchanges and
// Mostly failed means the measurement is valid and the product broke. Both exit 1; the message says
// Which, because a green job for either one hides the wrong story.
export const answerFloor = 0.9;

/**
 * What a capability row is allowed to claim.
 *
 * A reply that says it could not finish is not a pass: the first version marked any text at all as
 * `pass`, so three rows carried "The model request failed: 503 ... cooling" and read as three
 * passes. A provider refusing is not the product breaking either - the leg was blocked before Mute
 * could answer - so that row is `not tested` with the refusal in it. A row slower than the leg's own
 * interval is a pass marked `slow` with its number, so a capability that only works after four
 * minutes cannot hide inside a five minute cadence.
 */
/**
 * What a thrown error says, with the cause kept.
 *
 * `String(error)` on a `TypeError: fetch failed` drops the reason it failed: the browser row of the
 * First leg is 16 characters of nothing to act on. Node puts the real code on `error.cause.code`.
 */
export const errorDetail = (error) =>
  `${error?.message ?? String(error)}${error?.cause?.code ? ` (${error.cause.code})` : error?.cause?.message ? ` (${error.cause.message})` : ''}`.slice(
    0,
    200,
  );

export const MODEL_FAILURE = /couldn't finish this|model request failed|no provider can serve/i;
export const PROVIDER_REFUSAL =
  /service_unavailable|\bcooling\b|busy right now|no provider can serve|quota|rate.?limit|\b429\b|\b50[234]\b/i;

export function capabilityOutcome({ answer, error, ms, intervalMs, expect } = {}) {
  if (error) return { outcome: 'fail', error: errorDetail(error) };
  const text = String(answer ?? '');
  if (MODEL_FAILURE.test(text)) {
    if (PROVIDER_REFUSAL.test(text))
      return {
        outcome: 'not tested',
        reason: 'provider refused before Mute could answer',
        // The text is capped for the row, so the code is carried on its own: a capped answer lost
        // The word that says which refusal it was.
        code:
          /"code"\s*:\s*"([a-z_]+)"/i.exec(text)?.[1] ??
          /cooling|service_unavailable|\b50[234]\b|\b429\b/i.exec(text)?.[0] ??
          '',
        answer: text.slice(0, 200),
      };
    return { outcome: 'fail', reason: 'the model failed', answer: text.slice(0, 200) };
  }
  if (expect instanceof RegExp && !expect.test(text))
    return {
      outcome: 'fail',
      reason: 'the reply did not show the result the row asked for',
      answer: text.slice(0, 200),
    };
  const row = { outcome: 'pass', answer: text.slice(0, 200) };
  if (Number.isFinite(ms) && Number.isFinite(intervalMs) && ms > intervalMs) {
    row.slow = true;
    row.ms = ms;
  }
  return row;
}

// A provider that refused the calls is not a product failure: the leg was blocked before Mute could
// Answer, so it gets its own reason and its own message. Quota has to account for at least as many
// Exchanges as the leg lost (unsent or unanswered) before it can explain the shortfall.
export const legVerdict = (planned, sent, ok, quota = 0) => {
  const lost = Math.max(planned - sent, sent - ok);
  if (lost > 0 && quota > 0 && quota >= lost) return { code: 1, reason: 'quota' };
  if (sent < planned) return { code: 1, reason: 'invalid' };
  if (sent === 0 || ok / sent < answerFloor) return { code: 1, reason: 'product' };
  return { code: 0, reason: 'ok' };
};

/**
 * Every model call the provider refused for quota, with the time it ended, read off the log.
 *
 * A 429 is throttling and a 402 is the provider saying the account or the address has no budget
 * left: both refuse the call. Only the 429 was read, so a leg that ran into pollinations' daily
 * cap went on being counted as answered while every call came back 402.
 */
export const quotaRefusals = (text) =>
  [...text.matchAll(/\[call\][^\n]*?at=(\S+) status=(?:429|402)/g)].map((match) =>
    Date.parse(match[1]),
  );

/**
 * What a turn's answer is worth.
 *
 * A refused turn still produces a reply: the notice the client renders. Counting it as an answer
 * made a leg whose provider had hit its daily cap read 69 of 69, and 36 of those 69 were the same
 * 461-character notice. A refusal inside the turn means the model did not answer it, and a reply
 * identical to the previous one is a repeat, not an answer to this turn.
 * @param {string} text the reply this turn got
 * @param {string | undefined} previousText the reply the turn before it got
 * @param {number} refused quota refusals inside this turn's window
 * @returns {'ok' | 'quota' | 'repeat'}
 */
export const turnOutcome = (text, previousText, refused) => {
  if (refused > 0) return 'quota';
  // The reply is read before the log is trusted. A turn whose answer says the model failed is not a
  // Successful turn even when the log window caught no refusal: the first turn of the second leg was
  // Written down as ok with 390 characters of "The model request failed: 503 ... cooling".
  if (MODEL_FAILURE.test(text)) return PROVIDER_REFUSAL.test(text) ? 'quota' : 'failed';
  if (previousText !== undefined && text === previousText) return 'repeat';
  return 'ok';
};

/**
 * Refusals that happened inside one turn. A leg-wide count cannot tell "this turn was refused" from
 * "something was, somewhere": the one lost turn of the first real leg was a 180 s timeout, and the
 * single 429 in that leg was counted against it and the leg was called quota.
 */
export const refusalsIn = (refusals, startedAt, endedAt) =>
  refusals.filter((at) => Number.isFinite(at) && at >= startedAt && at <= endedAt).length;

const threadId = async () => threadIdFrom(await json('/api/state'));

/** Sends one message and waits for the assistant message that answers it. */
async function turn(text, attachmentIds = []) {
  const thread = await threadId();
  if (!thread) throw new Error('no thread id: /api/state returned no threadId');
  const before = (await json(`/api/messages?threadId=${thread}`)).messages ?? [];
  const known = new Set(before.map((one) => one.id));
  const started = Date.now();
  await json('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, threadId: thread, attachmentIds }),
  });
  let last = '';
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const rows = (await json(`/api/messages?threadId=${thread}`)).messages ?? [];
    const answer = rows.find((one) => !known.has(one.id) && one.role === 'assistant' && one.text);
    if (answer) return { ms: Date.now() - started, text: answer.text, at: answer.createdAt };
    const failed = rows.find((one) => !known.has(one.id) && one.role === 'assistant' && !one.text);
    if (failed) last = JSON.stringify(failed).slice(0, 200);
    if (Date.now() - started > turnLimitMs)
      throw new Error(`no answer in ${turnLimitMs}ms ${last}`);
  }
}

/** A tiny but real file of each kind, so a capability is tested by a real upload and a real read. */
function sampleFiles() {
  const pdf = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  );
  const word = (() => {
    const name = 'word/document.xml';
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>soak word file</w:t></w:r></w:p></w:body></w:document>';
    const files = [
      [
        '[Content_Types].xml',
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ],
      [name, body],
    ];
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const [entry, content] of files) {
      const data = Buffer.from(content);
      const name = Buffer.from(entry);
      const crc = crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      chunks.push(local, name, data);
      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(0x02014b50, 0);
      dir.writeUInt16LE(20, 4);
      dir.writeUInt16LE(20, 6);
      dir.writeUInt32LE(crc, 16);
      dir.writeUInt32LE(data.length, 20);
      dir.writeUInt32LE(data.length, 24);
      dir.writeUInt16LE(name.length, 28);
      dir.writeUInt32LE(offset, 42);
      central.push(dir, name);
      offset += local.length + name.length + data.length;
    }
    const dir = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...chunks, dir, end]);
  })();
  return [
    ['pdf', 'soak.pdf', 'application/pdf', pdf],
    [
      'word',
      'soak.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      word,
    ],
    ['audio', 'soak.wav', 'audio/wav', wav()],
    [
      'video',
      'soak.mp4',
      'video/mp4',
      Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(64)]),
    ],
  ];
}

function wav() {
  const samples = 8_000;
  const data = Buffer.alloc(samples * 2);
  for (let at = 0; at < samples; at += 1)
    data.writeInt16LE(Math.round(Math.sin((at / 8_000) * 2 * Math.PI * 440) * 8_000), at * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8_000, 24);
  header.writeUInt32LE(16_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

let table;
function crc32(buffer) {
  if (!table) {
    table = new Int32Array(256);
    for (let at = 0; at < 256; at += 1) {
      let value = at;
      for (let bit = 0; bit < 8; bit += 1)
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[at] = value;
    }
  }
  let crc = -1;
  for (const byte of buffer) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

async function upload(name, mime, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), name);
  const response = await fetch(`${base}/api/uploads`, { method: 'POST', headers, body: form });
  const text = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${text.slice(0, 160)}`);
  return JSON.parse(text);
}

async function capabilities() {
  const results = [];
  for (const [kind, name, mime, bytes] of sampleFiles()) {
    const started = Date.now();
    try {
      const stored = await upload(name, mime, bytes);
      const answer = await turn(
        `Read the attached ${kind} and tell me in one line what it contains.`,
        [stored.id],
      );
      results.push({
        capability: kind,
        ms: Date.now() - started,
        ...capabilityOutcome({
          answer: answer.text,
          ms: Date.now() - started,
          intervalMs: every,
        }),
      });
    } catch (error) {
      results.push({
        capability: kind,
        outcome: 'fail',
        ms: Date.now() - started,
        error: String(error).slice(0, 200),
      });
    }
    record({ kind: 'capability', ...results.at(-1) });
  }
  // An edit and a read-only browser task are asked in words, because the outcome is the reply.
  for (const [capability, prompt, expect] of [
    [
      'edit',
      'Write the words "soak edit ok" to a file called soak-edit.txt and tell me the path.',
      /soak-edit\.txt/i,
    ],
    [
      'browser',
      'Open example.com in the browser and tell me its title. Do not click anything else.',
      /example domain/i,
    ],
  ]) {
    const started = Date.now();
    try {
      const answer = await turn(prompt);
      results.push({
        capability,
        ms: Date.now() - started,
        ...capabilityOutcome({
          answer: answer.text,
          ms: Date.now() - started,
          intervalMs: every,
          expect,
        }),
      });
    } catch (error) {
      results.push({
        capability,
        outcome: 'fail',
        ms: Date.now() - started,
        error: String(error).slice(0, 200),
      });
    }
    record({ kind: 'capability', ...results.at(-1) });
  }
  return results;
}

// A fresh install has no model until the owner picks the free tier, and every leg boots a fresh
// Database: without this the leg talks to a server that cannot answer. The first real leg measured
// Exactly that - 69 turns planned, 69 refused, every one a 503, and no [call] line for an answer.
async function chooseFreeTier() {
  await json('/api/account', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ freeTier: true }),
  });
}

async function main() {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    join(dirname(out), `build-${out.replace(/\W+/g, '-')}.json`),
    JSON.stringify({
      base,
      startedAt: new Date().toISOString(),
      minutes,
      everyMs: every,
      capabilities: withCapabilities,
    }),
  );
  try {
    await chooseFreeTier();
    record({ kind: 'free-tier', chosen: true });
  } catch (error) {
    record({ kind: 'free-tier', chosen: false, error: String(error).slice(0, 300) });
    console.error(`the free tier could not be chosen: ${String(error).slice(0, 300)}`);
    process.exit(1);
  }
  if (withCapabilities) await capabilities();
  const stopAt = Date.now() + minutes * 60_000;
  const planned = plannedExchanges(minutes, every);
  let sent = 0;
  let ok = 0;
  let failed = 0;
  let previousAnswer;
  let quotaFromReplies = 0;
  const lostWindows = [];
  while (Date.now() < stopAt) {
    const question = `Soak turn ${sent + 1}: in one short sentence, what is ${sent + 1} plus ${sent + 1}?`;
    const started = Date.now();
    try {
      const answer = await turn(question);
      const refused = serverLog
        ? refusalsIn(quotaRefusals(readFileSync(serverLog, 'utf8')), started, Date.now())
        : 0;
      const outcome = turnOutcome(answer.text, previousAnswer, refused);
      // A refusal the reply itself reports is counted here, not only from the server log: the log
      // Detector matches `[call] ... status=429|402`, which the current log format never writes, so
      // A leg refused 69 of 69 reported quota 0 and was called a product failure.
      if (outcome === 'quota') quotaFromReplies += 1;
      sent += 1;
      if (outcome === 'ok') {
        ok += 1;
        previousAnswer = answer.text;
        record({ kind: 'turn', n: sent, ms: answer.ms, ok: true, replyChars: answer.text.length });
      } else {
        failed += 1;
        lostWindows.push([started, Date.now()]);
        record({
          kind: 'turn',
          n: sent,
          ms: answer.ms,
          ok: false,
          replyChars: answer.text.length,
          answer: answer.text.slice(0, 200),
          error:
            outcome === 'quota'
              ? 'the provider refused a call inside this turn, so the reply is its notice'
              : outcome === 'failed'
                ? 'the reply reports a model failure'
                : 'the reply repeated the previous answer, so the model did not answer this turn',
        });
      }
    } catch (error) {
      failed += 1;
      record({
        kind: 'turn',
        n: sent + failed,
        ms: Date.now() - started,
        ok: false,
        error: String(error).slice(0, 300),
      });
      lostWindows.push([started, Date.now()]);
    }
    const pause = every - (Date.now() - started);
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
  }
  const refusals = serverLog ? quotaRefusals(readFileSync(serverLog, 'utf8')) : [];
  // A refusal only explains a turn that was lost while it happened; a 429 somewhere else in the leg
  // Does not make that turn the provider's fault.
  const quota = lostWindows.reduce(
    (total, [startedAt, endedAt]) => total + refusalsIn(refusals, startedAt, endedAt),
    0,
  );
  const verdict = legVerdict(planned, sent, ok, quota + quotaFromReplies);
  // Said on the row itself, not only in a review: the six capability checks are recorded and do not
  // Decide the verdict, so a green leg must not be read as "all six were measured". The name is not
  // `capabilities`, because that is the function main() already called above and a const of the same
  // Name is in its temporal dead zone for the whole body.
  const capabilitiesState = 'not gated';
  record({
    kind: 'summary',
    planned,
    sent,
    ok,
    failed,
    quota: quota + quotaFromReplies,
    verdict: verdict.reason,
    capabilities: capabilitiesState,
  });
  console.log(
    JSON.stringify({
      out,
      planned,
      sent,
      ok,
      failed,
      quota: quota + quotaFromReplies,
      verdict: verdict.reason,
      capabilities: capabilitiesState,
    }),
  );
  if (verdict.code !== 0) {
    const why =
      verdict.reason === 'quota'
        ? `provider quota blocked the leg: planned=${planned} sent=${sent} ok=${ok} failed=${failed} status429=${quota} - Mute was not given the calls`
        : verdict.reason === 'invalid'
          ? `invalid measurement: sent=${sent} planned=${planned} failed=${failed} - the leg did not run the exchanges it planned`
          : `product failure: sent=${sent} ok=${ok} failed=${failed} planned=${planned} - answered below the ${answerFloor} floor`;
    console.error(why);
    process.exit(verdict.code);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    record({ kind: 'fatal', error: String(error).slice(0, 500) });
    console.error(error);
    process.exit(1);
  });
}
