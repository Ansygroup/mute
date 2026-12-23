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
