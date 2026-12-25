import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TrustBasis } from './trust-basis.ts';

export const receiptFormat = 'mute.receipt/1';

export interface Redaction {
  path: string;
  reason: string;
}

export type ReceiptAuthorization =
  | { kind: 'message'; quote: string; message_id?: string }
  | { kind: 'schedule'; quote: string }
  | { kind: 'standing'; quote: string }
  | { kind: 'rule'; quote: string }
  | { kind: 'scheduleApproval'; approval_id?: string }
  | { kind: 'approved' };

export type ReceiptDeadlineKind = 'cancellation' | 'delivery' | 'validity';

export interface ReceiptDeadline {
  name: ReceiptDeadlineKind;
  at: string;
}

export interface ReceiptMoney {
  minor: number;
  currency: string;
}

export type ReceiptTerm =
  | { kind: 'money'; label: string; amount: ReceiptMoney }
  | { kind: 'count'; label: string; value: number; unit: string };

export type ReceiptTerms =
  | { none: true; why: string; deadlines?: ReceiptDeadline[] }
  | { none: false; items: ReceiptTerm[]; deadlines?: ReceiptDeadline[] };

export interface ReceiptChange {
  kind: 'deadline-passed' | 'term-changed';
  field: string;
  was: string;
  now?: string;
  observed_at: string;
  source?: string;
}

export interface ReceiptAmendment {
  at: string;
  changes: Array<{ field: string; was: string; now: string; source?: string }>;
  previous: string;
  signature: string;
}

export interface ReceiptEvidence {
  status?: number;
  confirmation?: string;
  body_sha256?: string;
  captured_at: string;
}

export interface ReceiptBody {
  id: string;
  issued_at: string;
  action: {
    name: string;
    target: { kind: string; value: string } | null;
    terms: ReceiptTerms;
  };
  authorization: ReceiptAuthorization;
  submitted: Record<string, unknown>;
  redactions: Redaction[];
  evidence: ReceiptEvidence;
}

export interface ReceiptFile {
  format: typeof receiptFormat;
  receipt: ReceiptBody;
  field_digests: Record<string, string>;
  signature: {
    alg: 'ed25519';
    key_id: string;
    public_key: string;
    value: string;
  };
  amendments?: ReceiptAmendment[];
}

export type ReceiptVerification =
  | {
      ok: true;
      receipt: ReceiptBody;
      key_id: string;
      trusted: boolean;
      status: 'live' | 'stale';
      changes: ReceiptChange[];
    }
  | { ok: false; field: string; reason: string };

const digestFields = [
  'receipt.id',
  'receipt.issued_at',
  'receipt.action.name',
  'receipt.action.target',
  'receipt.action.terms',
  'receipt.authorization',
  'receipt.submitted',
  'receipt.redactions',
  'receipt.evidence',
] as const;

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('A receipt cannot hold a non-finite number.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  throw new Error(`A receipt cannot hold a ${typeof value} value.`);
}

function sha256(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function fieldDigest(body: ReceiptBody, path: string) {
  const value = path
    .split('.')
    .slice(1)
    .reduce<unknown>((item, key) => (item as Record<string, unknown>)?.[key], body);
  return `sha256:${sha256(canonicalJson(value))}`;
}

function amendmentDigest(amendment: ReceiptAmendment) {
  return `sha256:${sha256(canonicalJson(amendment))}`;
}

function amendmentPayload(
  receiptId: string,
  previous: string,
  at: string,
  changes: ReceiptAmendment['changes'],
) {
  return canonicalJson({
    format: receiptFormat,
    receipt_id: receiptId,
    previous,
    amendment: { at, changes },
  });
}

function luhn(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

const secretKey =
  /^(?:password|passcode|pin|secret|client[-_]?secret|token|access[-_]?token|refresh[-_]?token|api[-_]?key|apikey|authorization|cookie|set[-_]?cookie|session[-_]?id|card[-_]?number|cardnumber|card[-_]?no|pan|cvc|cvv|ssn|iban|account[-_]?number|routing[-_]?number)$/i;

const secretValue = [
  { pattern: /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, reason: 'token' },
  { pattern: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, reason: 'token' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/g, reason: 'token' },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, reason: 'token' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, reason: 'token' },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, reason: 'token' },
  { pattern: /\b[0-9a-f]{40,}\b/gi, reason: 'token' },
];

function cardIn(value: string) {
  return value.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (candidate) =>
    luhn(candidate) ? '[redacted: card number]' : candidate,
  );
}

export function redact(
  value: unknown,
  path = 'submitted',
): { value: Record<string, unknown>; redactions: Redaction[] } {
  const redactions: Redaction[] = [];
  const walk = (item: unknown, at: string): unknown => {
    if (typeof item === 'string') {
      let text = cardIn(item);
      for (const { pattern, reason } of secretValue)
        text = text.replace(pattern, `[redacted: ${reason}]`);
      if (text !== item) redactions.push({ path: at, reason: 'secret in value' });
      return text;
    }
    if (Array.isArray(item)) return item.map((entry, index) => walk(entry, `${at}[${index}]`));
    if (item && typeof item === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(item as Record<string, unknown>)) {
        const child = `${at}.${key}`;
        if (secretKey.test(key)) {
          out[key] = '[redacted: secret field]';
          redactions.push({ path: child, reason: `field ${key}` });
        } else out[key] = walk(entry, child);
      }
      return out;
    }
    return item;
  };
  const redacted = walk(value, path);
  return {
    value:
      redacted && typeof redacted === 'object' && !Array.isArray(redacted)
        ? (redacted as Record<string, unknown>)
        : { value: redacted },
    redactions,
  };
}

export function leakedSecrets(value: unknown): string[] {
  const text = canonicalJson(value);
  const found: string[] = [];
  for (const match of text.matchAll(/\b\d(?:[ -]?\d){12,18}\b/g))
    if (luhn(match[0])) found.push('card number');
  for (const { pattern, reason } of secretValue) {
    pattern.lastIndex = 0;
    if (reason === 'token' && pattern.source.includes('0-9a-f')) continue;
    if (pattern.test(text)) found.push(reason);
  }
  return found;
}

export function authorizationOf(basis: TrustBasis | undefined): ReceiptAuthorization {
  if (!basis) return { kind: 'approved' };
  switch (basis.kind) {
    case 'message':
      return {
        kind: 'message',
        quote: basis.quote,
        ...(basis.messageId ? { message_id: basis.messageId } : {}),
      };
    case 'schedule':
    case 'standing':
    case 'rule':
      return { kind: basis.kind, quote: basis.quote };
    case 'scheduleApproval':
      return { kind: 'scheduleApproval', approval_id: basis.approvalId };
    default:
      return { kind: 'approved' };
  }
}

function keyId(publicKeyDer: Buffer) {
  return `ed25519:${sha256(publicKeyDer.toString('base64')).slice(0, 16)}`;
}

export function installationKey(dir: string) {
  const privatePath = join(dir, 'signing.key');
  const publicPath = join(dir, 'signing.pub.pem');
  if (!existsSync(privatePath)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
      mode: 0o600,
    });
    chmodSync(privatePath, 0o600);
    writeFileSync(publicPath, publicKey.export({ type: 'spki', format: 'pem' }));
  }
  const privateKey = createPrivateKey(readFileSync(privatePath));
  const publicKey = createPublicKey(readFileSync(publicPath));
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return { privateKey, publicKey, publicPath, keyId: keyId(der), publicDer: der };
}

export interface IssueReceiptInput {
  dir: string;
  action: string;
  args: Record<string, unknown>;
  basis?: TrustBasis;
  target?: string;
  terms?: ReceiptTerms;
  deadlines?: ReceiptDeadline[];
  evidence: ReceiptEvidence;
  now?: Date;
}

export function issueReceipt(input: IssueReceiptInput) {
  const key = installationKey(input.dir);
  const now = input.now ?? new Date();
  const { value: submitted, redactions } = redact(input.args);
  const body: ReceiptBody = {
    id: `rcpt-${now.toISOString().replace(/[-:.]/g, '').slice(0, 15)}-${sha256(
      `${input.action}|${canonicalJson(submitted)}|${now.toISOString()}`,
    ).slice(0, 8)}`,
    issued_at: now.toISOString(),
    action: {
      name: input.action,
      target: input.target ? { kind: 'action-target', value: input.target } : null,
      terms: input.deadlines?.length
        ? { ...(input.terms ?? noneTerms()), deadlines: input.deadlines }
        : (input.terms ?? noneTerms()),
    },
    authorization: authorizationOf(input.basis),
    submitted,
    redactions,
    evidence: input.evidence,
  };
  const digests = Object.fromEntries(digestFields.map((path) => [path, fieldDigest(body, path)]));
  const signed = canonicalJson({ format: receiptFormat, receipt: body, field_digests: digests });
  const signature = sign(null, Buffer.from(signed, 'utf8'), key.privateKey);
  const file: ReceiptFile = {
    format: receiptFormat,
    receipt: body,
    field_digests: digests,
    signature: {
      alg: 'ed25519',
      key_id: key.keyId,
      public_key: key.publicDer.toString('base64url'),
      value: signature.toString('base64url'),
    },
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  const leaks = leakedSecrets({ submitted: body.submitted, evidence: body.evidence });
  if (leaks.length)
    throw new Error(`A receipt cannot be written with a secret in it (${leaks.join(', ')}).`);
  mkdirSync(input.dir, { recursive: true, mode: 0o700 });
  const path = join(input.dir, `${body.id}.receipt.json`);
  writeFileSync(path, text, { mode: 0o600 });
  return { path, file };
}

function noneTerms(): ReceiptTerms {
  return {
    none: true,
    why: 'This action carried no price, quantity or deadline Mute could record as a number.',
  };
}

function requireString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim())
    return { ok: false as const, field, reason: 'the field is missing or empty' };
  return { ok: true as const, value };
}

export function verifyReceipt(
  file: unknown,
  options: { publicKey?: string; keyDir?: string } = {},
): ReceiptVerification {
  if (!file || typeof file !== 'object')
    return { ok: false, field: 'format', reason: 'the file is not a receipt document' };
  const document = file as Partial<ReceiptFile>;
  if (document.format !== receiptFormat)
    return {
      ok: false,
      field: 'format',
      reason: `expected ${receiptFormat}, found ${String(document.format)}`,
    };
  const body = document.receipt as ReceiptBody | undefined;
  if (!body || typeof body !== 'object')
    return { ok: false, field: 'receipt', reason: 'the receipt body is missing' };
  for (const field of ['receipt.id', 'receipt.issued_at', 'receipt.action.name'] as const) {
    const value = field
      .split('.')
      .slice(1)
      .reduce<unknown>((item, key) => (item as Record<string, unknown>)?.[key], body);
    const checked = requireString(value, field);
    if (!checked.ok) return checked;
  }
  if (!body.action.target || typeof body.action.target.value !== 'string')
    return { ok: false, field: 'receipt.action.target', reason: 'the target is missing' };
  if (!body.action.terms || typeof body.action.terms !== 'object')
    return {
      ok: false,
      field: 'receipt.action.terms',
      reason: 'the terms are missing; a receipt says "none" rather than nothing',
    };
  if (!body.authorization || typeof body.authorization !== 'object')
    return { ok: false, field: 'receipt.authorization', reason: 'the owner words are missing' };
  if (!body.submitted || typeof body.submitted !== 'object')
    return { ok: false, field: 'receipt.submitted', reason: 'what was submitted is missing' };
  if (!Array.isArray(body.redactions))
    return { ok: false, field: 'receipt.redactions', reason: 'the redaction list is missing' };
  if (!body.evidence || typeof body.evidence !== 'object')
    return { ok: false, field: 'receipt.evidence', reason: 'the evidence is missing' };
  const leaks = leakedSecrets({ submitted: body.submitted, evidence: body.evidence });
  if (leaks.length)
    return {
      ok: false,
      field: 'receipt.submitted',
      reason: `a secret is present in the receipt (${leaks.join(', ')})`,
    };
  const digests = document.field_digests ?? {};
  for (const path of digestFields) {
    if (digests[path] !== fieldDigest(body, path))
      return {
        ok: false,
        field: path,
        reason: 'the value does not match its digest, so it changed after signing',
      };
  }
  const signatureBlock = document.signature;
  if (!signatureBlock || typeof signatureBlock.value !== 'string')
    return { ok: false, field: 'signature.value', reason: 'the signature is missing' };
  const signed = canonicalJson({
    format: receiptFormat,
    receipt: body,
    field_digests: digests,
  });
  let publicKeyPem: string | undefined = options.publicKey;
  if (!publicKeyPem && options.keyDir) {
    const path = join(options.keyDir, 'signing.pub.pem');
    if (existsSync(path)) publicKeyPem = readFileSync(path, 'utf8');
  }
  const trusted = Boolean(publicKeyPem);
  let embedded: ReturnType<typeof createPublicKey>;
  try {
    embedded = createPublicKey({
      key: Buffer.from(signatureBlock.public_key ?? '', 'base64url'),
      format: 'der',
      type: 'spki',
    });
  } catch {
    return { ok: false, field: 'signature.public_key', reason: 'the public key is malformed' };
  }
  if (publicKeyPem) {
    const trustedKey = createPublicKey(publicKeyPem);
    const trustedDer = trustedKey.export({ type: 'spki', format: 'der' });
    if (keyId(trustedDer) !== signatureBlock.key_id)
      return {
        ok: false,
        field: 'signature.key_id',
        reason: 'the receipt was signed by a key that is not this installation’s',
      };
  }
  let valid = false;
  try {
    valid = verify(
      null,
      Buffer.from(signed, 'utf8'),
      publicKeyPem ? createPublicKey(publicKeyPem) : embedded,
      Buffer.from(signatureBlock.value, 'base64url'),
    );
  } catch {
    valid = false;
  }
  if (!valid)
    return { ok: false, field: 'signature.value', reason: 'the signature does not verify' };
  const amendments = Array.isArray(document.amendments) ? document.amendments : [];
  let previous = signatureBlock.value;
  for (const [index, amendment] of amendments.entries()) {
    if (!amendment || typeof amendment !== 'object' || !Array.isArray(amendment.changes))
      return { ok: false, field: `amendments[${index}]`, reason: 'the amendment is malformed' };
    if (amendment.previous !== previous)
      return {
        ok: false,
        field: `amendments[${index}].previous`,
        reason: 'the amendment does not follow the one before it, so one was removed or reordered',
      };
    let amendmentValid = false;
    try {
      amendmentValid = verify(
        null,
        Buffer.from(
          amendmentPayload(body.id, amendment.previous, amendment.at, amendment.changes),
          'utf8',
        ),
        publicKeyPem ? createPublicKey(publicKeyPem) : embedded,
        Buffer.from(String(amendment.signature ?? ''), 'base64url'),
      );
    } catch {
      amendmentValid = false;
    }
    if (!amendmentValid)
      return {
        ok: false,
        field: `amendments[${index}].signature`,
        reason: 'the amendment signature does not verify',
      };
    previous = amendmentDigest(amendment);
  }
  const changes = receiptChanges(body, amendments);
  return {
    ok: true,
    receipt: body,
    key_id: signatureBlock.key_id,
    trusted,
    status: changes.length ? 'stale' : 'live',
    changes,
  };
}

const deadlineKinds = new Set<ReceiptDeadlineKind>(['cancellation', 'delivery', 'validity']);

/**
 * How many decimals this currency has, asked of the currency itself.
 *
 * This was a hand-kept set of zero-decimal currencies and two for everything else, so a Kuwaiti,
 * Bahraini, Jordanian, Omani, Tunisian or Libyan dinar printed three decimals as two, and an Iraqi
 * dinar printed two it does not have: a receipt telling the owner a wrong number in his own money.
 * The payment path asks Intl for the same number when it builds the card, and the receipt's whole
 * job is to match the card, so it asks the same source. A code Intl refuses keeps the old two
 * rather than throwing in the middle of rendering a receipt that is already stored.
 */
function currencyDecimals(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export function moneyText(amount: ReceiptMoney) {
  const digits = currencyDecimals(amount.currency);
  const value = amount.minor / 10 ** digits;
  return `${value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} ${amount.currency}`;
}

function money(value: unknown): ReceiptMoney | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const minor = record.minor;
  const currency = record.currency;
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor) || minor < 0) return undefined;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return undefined;
  return { minor, currency };
}

// A term arrives flat, because a tool declaration is paid for in bytes a request ships. The kind is
// read from which fields are present, and everything below the shape is checked here: a term that
// does not describe a real amount or count is dropped rather than stored half-formed.
function term(value: unknown): ReceiptTerm | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const label =
    typeof record.label === 'string' && record.label.trim()
      ? record.label.trim().slice(0, 80)
      : 'total';
  if (record.minor !== undefined || record.currency !== undefined) {
    const amount = money(record);
    return amount ? { kind: 'money', label, amount } : undefined;
  }
  if (record.value !== undefined || record.unit !== undefined) {
    const count = record.value;
    const unit = typeof record.unit === 'string' ? record.unit.trim().slice(0, 40) : '';
    if (typeof count !== 'number' || !Number.isFinite(count) || !unit) return undefined;
    return { kind: 'count', label, value: count, unit };
  }
  return undefined;
}

// Terms are typed or absent. A price the action carried as prose stays in the submitted request
// verbatim; turning it into a number here would be a guess, and a guessed number compares wrong.
export function receiptTerms(args: Record<string, unknown>): ReceiptTerms {
  const items = (Array.isArray(args.terms) ? args.terms : [])
    .map(term)
    .filter((item): item is ReceiptTerm => item !== undefined);
  const deadlines = (Array.isArray(args.deadlines) ? args.deadlines : [])
    .map((value) => {
      if (!value || typeof value !== 'object') return undefined;
      const record = value as Record<string, unknown>;
      if (!deadlineKinds.has(record.name as ReceiptDeadlineKind)) return undefined;
      if (typeof record.at !== 'string' || !Number.isFinite(Date.parse(record.at)))
        return undefined;
      return { name: record.name as ReceiptDeadlineKind, at: new Date(record.at).toISOString() };
    })
    .filter((value): value is ReceiptDeadline => value !== undefined);
  if (!items.length && !deadlines.length) return noneTerms();
  return { none: false, items, ...(deadlines.length ? { deadlines } : {}) };
}

function hashOf(value: unknown) {
  try {
    return `sha256:${sha256(canonicalJson(value ?? null))}`;
  } catch {
    return `sha256:${sha256(String(value))}`;
  }
}

const evidenceKeys = [
  'confirmation',
  'confirmationId',
  'confirmationNumber',
  'orderId',
  'id',
  'url',
];

export function receiptEvidence(result: unknown): ReceiptEvidence {
  const record = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  const status =
    typeof record.status === 'number'
      ? record.status
      : typeof record.statusCode === 'number'
        ? record.statusCode
        : undefined;
  const confirmation = evidenceKeys
    .map((key) => record[key])
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  return {
    ...(status === undefined ? {} : { status }),
    ...(confirmation ? { confirmation: confirmation.slice(0, 200) } : {}),
    body_sha256: hashOf(result),
    captured_at: new Date().toISOString(),
  };
}

// A receipt is a claim about a moment. Two things make it stale, and only one is visible without
// asking anyone: a deadline the action itself stated passes on its own, and a term someone observed
// to have changed since arrives as a signed amendment. Nothing re-reads an executed action today, so
// no amendment is written automatically: price moves, edited orders, changed recipients and refunds
// are not yet observed. The format carries them; the product does not detect them.
export function receiptChanges(
  body: ReceiptBody,
  amendments: readonly ReceiptAmendment[] = [],
  now: Date = new Date(),
): ReceiptChange[] {
  const changes: ReceiptChange[] = [];
  const deadlines = body.action.terms.deadlines ?? [];
  for (const deadline of deadlines) {
    const at = Date.parse(deadline.at);
    if (Number.isFinite(at) && at <= now.getTime())
      changes.push({
        kind: 'deadline-passed',
        field: `receipt.action.terms.deadlines.${deadline.name}`,
        was: deadline.at,
        observed_at: now.toISOString(),
      });
  }
  for (const amendment of amendments)
    for (const change of amendment.changes)
      changes.push({
        kind: 'term-changed',
        field: change.field,
        was: change.was,
        now: change.now,
        observed_at: amendment.at,
        ...(change.source ? { source: change.source } : {}),
      });
  return changes;
}

export interface AmendReceiptInput {
  path: string;
  keyDir: string;
  changes: Array<{ field: string; was: string; now: string; source?: string }>;
  now?: Date;
}

export function amendReceipt(input: AmendReceiptInput) {
  const file = JSON.parse(readFileSync(input.path, 'utf8')) as ReceiptFile;
  const key = installationKey(input.keyDir);
  const check = verifyReceipt(file, { publicKey: readFileSync(key.publicPath, 'utf8') });
  if (!check.ok)
    throw new Error(`This receipt does not verify (${check.field}), so it cannot be amended.`);
  const amendments = Array.isArray(file.amendments) ? file.amendments : [];
  const previous = amendments.length
    ? amendmentDigest(amendments[amendments.length - 1]!)
    : file.signature.value;
  const at = (input.now ?? new Date()).toISOString();
  const payload = amendmentPayload(file.receipt.id, previous, at, input.changes);
  const amendment: ReceiptAmendment = {
    at,
    changes: input.changes,
    previous,
    signature: sign(null, Buffer.from(payload, 'utf8'), key.privateKey).toString('base64url'),
  };
  const leaks = leakedSecrets({ amendments: input.changes });
  if (leaks.length) throw new Error(`An amendment cannot hold a secret (${leaks.join(', ')}).`);
  const next: ReceiptFile = { ...file, amendments: [...amendments, amendment] };
  writeFileSync(input.path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return {
    path: input.path,
    amendment,
    changes: receiptChanges(next.receipt, next.amendments),
  };
}

export type ReceiptOutcome = { ok: true; id: string; path: string } | { ok: false; reason: string };

export function createReceipts(dir: string) {
  return {
    record(input: Omit<IssueReceiptInput, 'dir'>): ReceiptOutcome {
      try {
        const written = issueReceipt({ ...input, dir });
        return { ok: true, id: written.file.receipt.id, path: written.path };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
