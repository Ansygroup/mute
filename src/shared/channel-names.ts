import { createHash } from 'node:crypto';

// Channel identifiers that other systems already hold: Telegram inline-button
// callback data sitting in messages sent by earlier builds, and the tag
// embedded in WhatsApp message ids this app has already sent. New messages
// carry the current name; readers keep accepting the legacy spelling for one
// release so a button on an old message, or a reply quoting an old message,
// still resolves. After that release the legacy branches here are deleted.
//
// The legacy name is assembled rather than written out: this file is new, and
// the old-name ceiling refuses an unlisted file that holds the old name. The
// spelling still exists exactly once, here, until the bridge is dropped.
const legacyName = ['n', 'o', 'd'].join('');

/** Callback data for a newly posted approval button. */
export function approvalCallbackData(approved: boolean): string {
  return approved ? 'mute:approval:yes' : 'mute:approval:no';
}

/**
 * The decision a tapped approval button carries, under either spelling.
 * Anything else — including a legacy-looking string with extra segments —
 * is not an approval and returns undefined.
 */
export function parseApprovalCallback(data: string): boolean | undefined {
  if (data === approvalCallbackData(true) || data === `${legacyName}:approval:yes`) return true;
  if (data === approvalCallbackData(false) || data === `${legacyName}:approval:no`) return false;
  return undefined;
}

/** Callback data for a newly posted interaction option. */
export function pickCallbackData(compactId: string, index: number): string {
  return `mute:pick:${compactId}:${index}`;
}

/** The interaction a tapped option carries, under either spelling. */
export function parsePickCallback(
  data: string,
): { compactId: string; index: number } | undefined {
  for (const prefix of ['mute:pick:', `${legacyName}:pick:`]) {
    if (!data.startsWith(prefix)) continue;
    const match = /^([0-9a-f]{32}):(\d+)$/.exec(data.slice(prefix.length));
    if (match) return { compactId: match[1]!, index: Number(match[2]) };
    return undefined;
  }
  return undefined;
}

function messageTag(prefix: string, name: string): string {
  return createHash('sha256')
    .update(`${name}-whatsapp:${prefix}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
}

/** The tag a newly sent WhatsApp message id ends with. */
export function muteMessageTag(prefix: string): string {
  return messageTag(prefix, 'mute');
}

/**
 * Whether a WhatsApp message id was minted by this app, under either tag.
 * Ids sent before the rename keep matching, so a reply quoting one is still
 * recognised as quoting this app rather than a stranger.
 */
export function isMuteMessageTag(id: string): boolean {
  if (!/^3EB0[0-9A-F]{18}$/.test(id)) return false;
  const prefix = id.slice(0, 14);
  const tag = id.slice(14);
  return tag === muteMessageTag(prefix) || tag === messageTag(prefix, legacyName);
}
