#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { amendReceipt, installationKey, moneyText, verifyReceipt } from '../src/server/receipt.ts';

const [command, file, ...rest] = process.argv.slice(2);

function describe(change) {
  if (change.kind === 'deadline-passed')
    return `${change.field}: the deadline passed at ${change.was}`;
  return `${change.field}: "${change.was}" -> "${change.now}"${
    change.source
      ? ` (${change.source}, noticed ${change.observed_at})`
      : ` (noticed ${change.observed_at})`
  }`;
}
const flag = (name) => {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : undefined;
};

function usage() {
  console.log(`mute-receipt — check a permission receipt offline

  mute-receipt verify <receipt.json> [--pubkey <signing.pub.pem>]
      Exit 0 when the receipt verifies with that key.
      Exit 2 when the signature verifies but the key is not one you trust.
      Exit 1 otherwise, naming the first field that does not verify.

  mute-receipt show <receipt.json>
      Print the receipt as plain text, including any amendment that made it stale.

  mute-receipt amend <receipt.json> --keydir <dir> --field <path> --was <text> --now <text> [--source <text>]
      Record a later observation that a term changed, signed with the installation key in <dir>.
      The original claim stays as it was; the amendment is added beside it.

  mute-receipt keygen <dir>
      Create the installation key pair in <dir>.`);
}

if (!command || command === '--help' || command === '-h') {
  usage();
  process.exit(command ? 0 : 64);
}

if (command === 'amend') {
  if (
    !file ||
    !flag('keydir') ||
    !flag('field') ||
    flag('was') === undefined ||
    flag('now') === undefined
  ) {
    usage();
    process.exit(64);
  }
  try {
    const amended = amendReceipt({
      path: file,
      keyDir: flag('keydir'),
      changes: [
        {
          field: flag('field'),
          was: flag('was'),
          now: flag('now'),
          ...(flag('source') ? { source: flag('source') } : {}),
        },
      ],
    });
    console.log(`AMENDED  ${amended.path}`);
    for (const change of amended.changes) console.log(`  ${describe(change)}`);
    process.exit(0);
  } catch (error) {
    console.log(`FAIL  ${error.message}`);
    process.exit(1);
  }
}

if (command === 'keygen') {
  if (!file) {
    usage();
    process.exit(64);
  }
  const key = installationKey(file);
  console.log(`key ${key.keyId}`);
  console.log(`public key ${key.publicPath}`);
  process.exit(0);
}

if (!file) {
  usage();
  process.exit(64);
}

let document;
try {
  document = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  console.log(`FAIL  format: the file is not readable JSON (${error.message})`);
  process.exit(1);
}

if (command === 'show') {
  const body = document?.receipt;
  if (!body) {
    console.log('FAIL  receipt: the file has no receipt body');
    process.exit(1);
  }
  const lines = [
    `receipt      ${body.id}`,
    `issued       ${body.issued_at}`,
    `action       ${body.action?.name}`,
    `target       ${body.action?.target?.value ?? '(none)'}`,
    `terms        ${
      body.action?.terms?.none
        ? `none: ${body.action.terms.why}`
        : [
            ...(body.action?.terms?.items ?? []).map((item) =>
              item.kind === 'money'
                ? `${item.label}: ${moneyText(item.amount)} (${item.amount.minor} minor units)`
                : `${item.label}: ${item.value} ${item.unit}`,
            ),
            ...(body.action?.terms?.deadlines ?? []).map(
              (deadline) => `${deadline.name}: until ${deadline.at}`,
            ),
          ].join(', ')
    }`,
    `allowed by   ${body.authorization?.kind}${
      body.authorization?.quote ? ` — "${body.authorization.quote}"` : ''
    }`,
    `submitted    ${JSON.stringify(body.submitted)}`,
    `redactions   ${(body.redactions ?? []).map((item) => `${item.path} (${item.reason})`).join(', ') || 'none'}`,
    `evidence     ${JSON.stringify(body.evidence)}`,
    `signed by    ${document.signature?.key_id}`,
    ...(document.amendments ?? []).map(
      (amendment, index) =>
        `amendment ${index + 1}  ${amendment.at}  ${amendment.changes
          .map((change) => `${change.field}: "${change.was}" -> "${change.now}"`)
          .join('; ')}`,
    ),
  ];
  console.log(lines.join('\n'));
  process.exit(0);
}

if (command !== 'verify') {
  usage();
  process.exit(64);
}

const publicKey = flag('pubkey') ? readFileSync(flag('pubkey'), 'utf8') : undefined;
const result = verifyReceipt(document, publicKey ? { publicKey } : {});
if (!result.ok) {
  console.log(`FAIL  ${result.field}: ${result.reason}`);
  process.exit(1);
}
const summary = `${result.receipt.id}  ${result.receipt.action.name}  ${
  result.receipt.action.target?.value ?? '(no target)'
}  signed by ${result.key_id}`;
if (!result.trusted) {
  console.log(`UNTRUSTED  ${summary}`);
  console.log('the signature verifies, but not with a key you supplied: pass --pubkey');
  process.exit(2);
}
console.log(`${result.status === 'stale' ? 'STALE' : 'OK (live)'}  ${summary}`);
for (const change of result.changes) console.log(`  ${describe(change)}`);
if (result.status === 'stale' && rest.includes('--require-live')) {
  console.log('the receipt verifies, but it no longer describes the current state');
  process.exit(3);
}
process.exit(0);
