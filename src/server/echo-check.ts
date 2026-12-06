// A provider can answer "successful" while the state it returns is not what was asked for: a
// Request to set status "draft" that comes back with status "published". This compares each simple
// Value that was sent with the same key in what came back. No key in the answer means no verdict.
const readKeys = new Set([
  'q',
  'query',
  'limit',
  'page',
  'page_size',
  'page_token',
  'cursor',
  'offset',
  'max_results',
  'sort',
  'order',
  'order_by',
  'fields',
  'format',
  'timeout',
]);
const maxValueLength = 200;
const maxNodes = 5000;

type Scalar = string | number | boolean;

const scalar = (value: unknown): value is Scalar =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

// Providers rewrite some values on the way back: ids ("me" becomes an address), dates (time zones
// Added) and long text (wrapped in markup). Those are skipped or compared loosely, not flagged.
const idKey = /(^|_|-)ids?$|id$/i;
const dateLike = /^\d{4}-\d{2}-\d{2}/;
const longText = 12;

const same = (asked: Scalar, got: Scalar) => {
  const a = String(asked).trim().toLowerCase();
  const b = String(got).trim().toLowerCase();
  if (a === b) return true;
  return a.length >= longText && (b.includes(a) || a.includes(b));
};

function found(data: unknown, key: string): Scalar[] {
  const values: Scalar[] = [];
  const queue: unknown[] = [data];
  let seen = 0;
  while (queue.length && seen++ < maxNodes) {
    const node = queue.shift();
    if (Array.isArray(node)) queue.push(...node);
    else if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype)
      for (const [name, value] of Object.entries(node)) {
        if (name === key && scalar(value)) values.push(value);
        else queue.push(value);
      }
  }
  return values;
}

export function echoMismatch(args: Record<string, unknown>, data: unknown): string | undefined {
  const wrong: string[] = [];
  for (const [key, asked] of Object.entries(args)) {
    if (!scalar(asked) || readKeys.has(key.toLowerCase()) || idKey.test(key)) continue;
    if (typeof asked === 'string' && dateLike.test(asked)) continue;
    if (typeof asked === 'string' && (!asked || asked.length > maxValueLength)) continue;
    const got = found(data, key);
    if (got.length && got.every((value) => !same(asked, value)))
      wrong.push(
        `${key}: asked ${JSON.stringify(asked)}, the app returned ${JSON.stringify(got[0])}`,
      );
  }
  return wrong.length
    ? `NOT VERIFIED: the app reported success but returned different values than were sent (${wrong.join('; ')}). Read the item again before saying it changed.`
    : undefined;
}

export function withEchoCheck(args: Record<string, unknown>, result: unknown): unknown {
  const notice = echoMismatch(args, result);
  if (!notice || !result || typeof result !== 'object' || Array.isArray(result)) return result;
  if (Object.getPrototypeOf(result) !== Object.prototype) return result;
  return { ...result, not_verified: notice };
}
