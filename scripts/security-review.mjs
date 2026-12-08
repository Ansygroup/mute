#!/usr/bin/env node
// Reviews security notices from mail and says whether each access was the owner.
//
// Read only: it never opens a link from a security email and never uses a code from one.
// The known-devices file is what makes the answer useful; without it every real sign-in
// Looks hostile. With no mail at all it says it cannot tell, rather than reporting clean.
//
// Usage: node scripts/security-review.mjs --mail notices.json --devices known-devices.json
//        [--days 14] [--now 2026-12-08T00:00:00Z] [--json]

import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const read = async (path) => JSON.parse(await readFile(path, 'utf8'));

const mailPath = option('mail');
const devicesPath = option('devices');
const days = Number(option('days', '14'));
const now = new Date(option('now', new Date().toISOString()));
const json = flag('json');

const kinds = [
  { kind: 'password or recovery changed', severity: 1, pattern: /password (?:was )?(?:changed|reset)|recovery codes?|backup codes?/i },
  { kind: 'phone or email added', severity: 2, pattern: /(?:phone|mobile) number (?:was )?added|new (?:phone|email)|email address (?:was )?added|recovery (?:phone|email) (?:was )?added/i },
  { kind: 'account locked', severity: 4, pattern: /account (?:was )?locked|locked out|unusual activity/i },
  { kind: 'app grant', severity: 4, pattern: /(?:app|application) (?:was )?(?:granted|authorized|connected)|third[- ]party access/i },
  { kind: 'api key created', severity: 4, pattern: /api key (?:was )?created|access token (?:was )?created/i },
  { kind: 'verification code', severity: 4, pattern: /\b(?:verification|security) code\b|\bone[- ]time code\b/i },
  { kind: 'new sign-in', severity: 3, pattern: /new sign-?in|new login|signed in from|new device/i },
];

const location = (text) => /\b(?:from|near|in)\s+([A-Z][\w .'-]{1,40}?)(?:[,.]|\s+on\b|\s+with\b|\s+using\b|$)/m.exec(text)?.[1]?.trim();
const address = (text) => /\b(?:\d{1,3}\.){3}\d{1,3}\b/.exec(text)?.[0];
const device = (text) => /(?:on|from|using)\s+(?:an?\s+)?([A-Z][\w ]{2,40}?(?:iPhone|iPad|Mac|Android|Windows|Chrome|Safari|Firefox|Edge)[\w ]*)/i.exec(text)?.[1]?.trim();

const devices = devicesPath
  ? await read(devicesPath)
  : { cities: [], phones: [], browsers: [], egress: [] };
const lower = (list) => (list ?? []).map((item) => String(item).toLowerCase());
const knownCities = lower(devices.cities);
const knownPhones = lower(devices.phones);
const knownBrowsers = lower(devices.browsers);
const knownEgress = lower(devices.egress);

const messages = mailPath ? await read(mailPath) : [];
const from = new Date(now.getTime() - days * 86_400_000);
const rows = [];
for (const message of messages) {
  const text = `${message.subject ?? ''}\n${message.body ?? ''}`;
  const received = new Date(message.receivedAt ?? message.received_at ?? now);
  if (Number.isNaN(received.getTime()) || received < from || received > now) continue;
  const found = kinds.find((entry) => entry.pattern.test(text));
  if (!found) continue;
  const where = location(text) ?? null;
  const ip = address(text) ?? null;
  const raw = device(text) ?? null;
  // The device phrase can start with the location ("from Cairo on Chrome"), which is not a device.
  const agent =
    raw && where && raw.toLowerCase().startsWith(`${where.toLowerCase()} on `)
      ? raw.slice(where.length + 4).trim()
      : raw;
  const reasons = [];
  if (where && knownCities.includes(where.toLowerCase())) reasons.push(`known city: ${where}`);
  if (agent && knownBrowsers.some((known) => agent.toLowerCase().includes(known))) reasons.push(`known browser: ${agent}`);
  if (agent && knownPhones.some((known) => agent.toLowerCase().includes(known))) reasons.push(`known phone: ${agent}`);
  if (ip && knownEgress.includes(ip.toLowerCase())) reasons.push(`known automation address: ${ip}`);
  const normal = reasons.length > 0 || (!where && !ip && !agent && found.severity >= 3);
  rows.push({
    at: received.toISOString(),
    provider: message.provider ?? message.from ?? 'unknown',
    event: found.kind,
    location: where,
    ip,
    device: agent,
    id: message.id ?? message.messageId ?? null,
    severity: found.severity,
    normal,
    why: normal
      ? reasons.length
        ? reasons.join('; ')
        : 'no location, address or device named, so there is nothing to match'
      : 'nothing in this notice matches a known device, city or address',
  });
}
rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
const flagged = rows
  .filter((row) => !row.normal)
  .sort((a, b) => a.severity - b.severity || (a.at < b.at ? -1 : 1));

const limits = [
  'Mail cannot show the current state of an account, only what a notice said at the time.',
  'An account that sends no notice leaves no row here, so this cannot prove nothing else happened.',
  'A sender cannot be authenticated from a notice body alone; only headers can show that.',
  'Nothing here opens a link or uses a code from a security email.',
];
const verdict = !mailPath || messages.length === 0
  ? 'No mailbox is connected, so this cannot tell you whether anyone got in. Connect mail, or export the notices and pass them with --mail.'
  : flagged.length === 0
    ? `Nothing in the last ${days} days looks like someone else: ${rows.length} access notices, all matching a known device, city or address. That is not proof nothing happened.`
    : `${flagged.length} of ${rows.length} access notices in the last ${days} days do not match a known device, city or address. Read them in the order below, most serious first.`;

if (json) {
  console.log(JSON.stringify({ verdict, flagged, rows, limits }, null, 2));
  process.exit(0);
}
console.log(verdict);
console.log('');
console.log('Timeline:');
for (const row of rows)
  console.log(
    `${row.at}  ${row.provider}  ${row.event}${row.location ? `  from ${row.location}` : ''}${row.ip ? `  ip ${row.ip}` : ''}${row.device ? `  on ${row.device}` : ''}  ${row.normal ? 'normal' : 'FLAGGED'} (${row.why})${row.id ? `  [${row.id}]` : ''}`,
  );
if (flagged.length) {
  console.log('');
  console.log('Most serious first:');
  for (const row of flagged) console.log(`${row.at}  ${row.provider}  ${row.event}  (${row.why})`);
}
console.log('');
console.log('What this can and cannot prove:');
for (const limit of limits) console.log(`- ${limit}`);
