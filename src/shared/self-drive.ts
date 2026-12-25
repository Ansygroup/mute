/**
 * Mute's own settings, and the three surfaces inside them that Mute never changes.
 *
 * The owner approved one thing: Mute may open its own Settings and drive it the way a person would,
 * so it can change ordinary settings for him. The boundary is not the app and not the window, because
 * Mute's settings are a page in the same window as its chat; it is the page and the section in it.
 * The page reports which section it is showing, and the server refuses an action when that section is
 * one of the three below, so nothing the driver can click or type changes the answer.
 *
 * Rules, Computer use and Privacy & data are refused because they decide what Mute may do. A Mute
 * that could edit them could widen its own permissions, and that is the one thing this must not
 * allow. They stay visible and reachable for the owner; Mute can show them and does not touch them.
 */
export const selfDriveRefused = ['rules', 'computer', 'privacy'] as const;

/**
 * The settings sections Mute may drive, named one by one. Everything else is refused, including a
 * section added later: a surface that decides what Mute may do should be refused until a person
 * deliberately adds it here, and an allow-by-default list gets that wrong the first time somebody
 * adds a section and does not remember this file.
 */
export const selfDriveAllowed = [
  'agents',
  'skills',
  'general',
  'notifications',
  'models',
  'voice',
  'memory',
  'connections',
  'about',
] as const;

export type SelfDriveAllowed = (typeof selfDriveAllowed)[number];

export type SelfDriveRefused = (typeof selfDriveRefused)[number];

export const selfDriveRefusedLabels: Record<SelfDriveRefused, string> = {
  rules: 'Rules',
  computer: 'Computer use',
  privacy: 'Privacy & data',
};

/** The section id whose label is this control name, or null when it names no refused surface. */
export function selfDriveRefusedName(name: string): SelfDriveRefused | null {
  const wanted = name.trim();
  const found = selfDriveRefused.find((id) => selfDriveRefusedLabels[id] === wanted);
  return found ?? null;
}

/**
 * Whether Mute may drive the settings section the page says it is showing. No section means Settings
 * is not open, and a Mute that cannot see which page it is on does not act on its own window at all.
 */
export function selfDriveAllows(section: string | null | undefined): boolean {
  if (!section) return false;
  return (selfDriveAllowed as readonly string[]).includes(section);
}

/** The reason a refused step did not run, in words the person watching the run can read. */
export function selfDriveRefusal(section: string | null | undefined): string {
  if (!section)
    return 'Mute drives its own settings only while Settings is open, so this step did not run.';
  const label = (selfDriveRefusedLabels as Record<string, string>)[section] ?? section;
  if ((selfDriveRefused as readonly string[]).includes(section))
    return `${label} is one of the three surfaces Mute never changes (Rules, Computer use, Privacy & data), so this step did not run. Mute can show it to the owner and leaves it alone.`;
  return `${label} is not a settings section Mute drives, so this step did not run.`;
}

/**
 * The controls inside those three surfaces that change something, by the name they carry in the
 * window's tree. The belt beside the section gate: the section comes from the page and a client can
 * lie about it, while this name comes from the tree the driver is about to press.
 *
 * Its limit, which the next person adding a control to this page needs: a rename or a translation
 * silently drops the guard, and nothing fails when it does. A control added to Rules, Computer use
 * or Privacy & data that changes something belongs in this list in the same change. The navigation
 * buttons are deliberately absent: showing a refused section to the owner is allowed, and only
 * changing one is not.
 */
export const selfDriveRefusedControls = [
  'Remove all data',
  'Share usage data',
  'Share conversation traces',
  'Local file access',
  'Add rule',
  'Revoke',
] as const;

/** The refused control this name is, or null when it names none. */
export function selfDriveRefusedControl(name: string): string | null {
  const wanted = name.trim();
  return (selfDriveRefusedControls as readonly string[]).find((label) => label === wanted) ?? null;
}

/** Why a step on one of those controls did not run, in the words the person watching reads. */
export function selfDriveControlRefusal(name: string): string {
  return `“${name.trim()}” is one of the controls Mute never presses in its own settings (Rules, Computer use, Privacy & data), so this step did not run. Mute can show the owner the page and leaves the control to them.`;
}

/**
 * How long a driven step keeps Mute counted as being inside its own window.
 *
 * It is a heuristic, not a timeout, and it fails in both directions. Too short and the page's
 * controls come back while Mute is still working, which leaves only the named-control refusal
 * between it and a refused surface. Too long and the owner is locked out of Rules, Computer use and
 * Privacy & data for that long after Mute's last step. Thirty seconds is chosen to be longer than
 * the gap between steps in ordinary work and shorter than anyone would wait before wondering.
 */
export const selfDriveLeaseMs = 30_000;

/** Whether a step Mute drove at `actedAt` still counts as being in the window at `now`. */
export function selfDriveDriving(actedAt: number, now = Date.now()) {
  return actedAt > 0 && now - actedAt < selfDriveLeaseMs;
}
