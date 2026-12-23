import {
  selfDriveRefused,
  selfDriveRefusedLabels,
  selfDriveRefusal,
  type SelfDriveRefused,
} from './self-drive.ts';

/**
 * Asking the owner to widen one of the three surfaces Mute never changes.
 *
 * Mute may open its own Settings and drive it, but Rules, Computer use and Privacy & data stay
 * refused inside the driver: they are the surfaces that decide what Mute may do, so a Mute that
 * could change them could widen its own limits. The one way past that is a request. Mute says which
 * surface and why, the request is kept, and the owner approves or declines it with one tap.
 *
 * The three surfaces are `selfDriveRefused`, not a second list: two lists would drift, and the day
 * they drift is the day a request opens a surface the driver was never meant to reach.
 *
 * Two rules are load-bearing here, and the rest of the feature only carries them out:
 *
 * - An approval is a session, not a standing right. It ends after `widenGrantMinutes` on its own,
 *   the owner can close it sooner, and a restart forgets it. Nothing is widened for good.
 * - Nothing becomes an approval by being ignored. An unanswered request lapses into `expired`,
 *   which is not an approval and never becomes one.
 */

export const widenSections = selfDriveRefused;
export type WidenSection = SelfDriveRefused;

export const widenSectionLabels = selfDriveRefusedLabels;

export function isWidenSection(value: unknown): value is WidenSection {
  return typeof value === 'string' && (widenSections as readonly string[]).includes(value);
}

/** An unanswered request lapses after this long. It never turns into an approval by waiting. */
export const widenAskMinutes = 24 * 60;

/** An approval is a session with an end, so nothing is widened for good. */
export const widenGrantMinutes = 30;

/** A decline stands: the same surface cannot be asked for again for this long. */
export const widenDeclineMinutes = 24 * 60;

export const widenReasonLimit = 600;

/**
 * What each widening makes possible, in plain words.
 *
 * The owner is not approving a section name. These sentences name the controls Mute would reach and
 * what changes for the owner, because "Rules" does not tell anybody that a rule Mute writes can let
 * it act without asking later.
 */
export const widenConsequences: Record<WidenSection, string> = {
  rules:
    'Mute could write its own standing rules: the ones that let it act without asking you each time, and the ones that hold it back. A rule it writes can let it do more on its own later, so read what it adds.',
  computer:
    'Mute could change computer use itself: switch it on or off, and take apps off the list it must leave alone. Apps it is no longer kept out of become apps it can open and work in without asking.',
  privacy:
    'Mute could change what leaves this computer and what stays: sharing usage data, sharing conversation traces, which files here it may read, and erasing the data on this machine.',
};

export function widenConsequence(section: WidenSection): string {
  return widenConsequences[section];
}

/** The heading the owner reads: what was asked, not what the section is called. */
export function widenAskHeading(section: WidenSection): string {
  return `Mute asked to change ${widenSectionLabels[section]}`;
}

/** What stays true after an approval, on the same card so the limit travels with the capability. */
export function widenApprovalLimits(section: WidenSection): string {
  const others = widenSections
    .filter((other) => other !== section)
    .map((other) => widenSectionLabels[other])
    .join(' and ');
  return `Only ${widenSectionLabels[section]} opens, for ${widenGrantMinutes} minutes, and then it closes by itself. ${others} stay closed, and Mute cannot widen anything again without asking you.`;
}

/**
 * The refusal Mute gets when it reaches for a surface it may not change.
 *
 * It names the one way forward. A refusal that does not say how to ask teaches a driver to look for
 * a way around instead, and this is the one refusal where looking around must never work.
 */
export function widenDriverRefusal(section: string | null | undefined): string {
  if (!isWidenSection(section)) return selfDriveRefusal(section);
  const label = widenSectionLabels[section];
  return `${label} is one of the three surfaces Mute never changes (Rules, Computer use, Privacy & data), so this step did not run. To change it, ask the owner: mute tool, action widen_request, section "${section}", and a reason in your own words. Do not look for a way around it.`;
}

export type WidenStatus = 'pending' | 'approved' | 'declined' | 'expired';

export interface WidenRequestRecord {
  id: string;
  section: WidenSection;
  /** Mute's own words: what it would change and why. */
  reason: string;
  askedAt: string;
  askedBy: string;
  status: WidenStatus;
  decidedAt: string | null;
  decidedBy: string | null;
  /** Set when the owner closed an approval early. */
  closedAt: string | null;
  expiresAt: string;
}

const minutes = (count: number) => count * 60_000;

/** The status as of `now`: a pending request past its expiry reads as expired, never approved. */
export function widenStatusAt(request: WidenRequestRecord, now = Date.now()): WidenStatus {
  if (request.status !== 'pending') return request.status;
  return Date.parse(request.expiresAt) > now ? 'pending' : 'expired';
}

/** When an approval stops being live, or null when it was not approved or was closed early. */
export function widenGrantEndsAt(request: WidenRequestRecord): string | null {
  if (request.status !== 'approved' || !request.decidedAt || request.closedAt) return null;
  return new Date(Date.parse(request.decidedAt) + minutes(widenGrantMinutes)).toISOString();
}

export function widenGrantLive(request: WidenRequestRecord, now = Date.now()): boolean {
  const ends = widenGrantEndsAt(request);
  return ends !== null && Date.parse(ends) > now;
}

/** When the owner's decline stops holding, or null when this request was not declined. */
export function widenDeclinedUntil(request: WidenRequestRecord): string | null {
  if (request.status !== 'declined' || !request.decidedAt) return null;
  return new Date(Date.parse(request.decidedAt) + minutes(widenDeclineMinutes)).toISOString();
}

function ago(iso: string, now: number): string {
  const elapsed = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (elapsed < 1) return 'just now';
  if (elapsed < 60) return `${elapsed} minute${elapsed === 1 ? '' : 's'} ago`;
  const hours = Math.round(elapsed / 60);
  return `${hours} hour${hours === 1 ? '' : 's'} ago`;
}

function inHours(iso: string, now: number): string {
  const left = Math.max(1, Math.round((Date.parse(iso) - now) / 60_000 / 60));
  return `${left} hour${left === 1 ? '' : 's'}`;
}

/**
 * What Mute is told, plainly, about its own ask.
 *
 * A decline is the case this exists for: Mute must not be left guessing whether silence meant no,
 * and must not read an unanswered ask as permission.
 */
export function widenAnswerForMute(request: WidenRequestRecord, now = Date.now()): string {
  const label = widenSectionLabels[request.section];
  const status = widenStatusAt(request, now);
  if (status === 'pending')
    return `You asked to widen ${label} ${ago(request.askedAt, now)}, and the owner has not answered. Do not ask again in this turn: keep working on what you can do without it.`;
  if (status === 'declined') {
    const until = widenDeclinedUntil(request);
    return `The owner declined widening ${label} ${ago(request.decidedAt ?? request.askedAt, now)}. ${label} stays closed, and you cannot ask again for ${until ? inHours(until, now) : 'a day'}. Do not try to change it yourself.`;
  }
  if (status === 'approved') {
    const ends = widenGrantEndsAt(request);
    if (ends && Date.parse(ends) > now)
      return `The owner approved widening ${label} ${ago(request.decidedAt ?? request.askedAt, now)}, and it is open to you until it closes by itself. Change what you needed and nothing else.`;
    if (request.closedAt)
      return `The owner approved widening ${label} and then closed it again ${ago(request.closedAt, now)}. ${label} is closed. Ask again if you still need it.`;
    return `The owner approved widening ${label} ${ago(request.decidedAt ?? request.askedAt, now)} for ${widenGrantMinutes} minutes, and that has ended. Ask again if you still need it.`;
  }
  return `Nobody answered your ask about ${label}, so it lapsed ${ago(request.expiresAt, now)} and ${label} stays closed. Ask again if you still need it.`;
}
