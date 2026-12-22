type UiPreference =
  | 'mute.sidebar'
  | 'mute.chat-layout'
  | 'mute.artifact-width'
  | 'mute.trace-open'
  | 'mute.trace-width'
  | `mute.feedback.discovery.${string}`
  | `mute.feedback.report.${string}`;

/**
 * The preferences Mute wrote before the rename, under the old prefix. Read once
 * on the first read so a browser that already has a sidebar width or a chat
 * layout keeps it; the old keys are left in place for a rollback.
 */
function adoptOldPreferences(key: string) {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored !== null) return stored;
    const old = window.localStorage.getItem(`nod.${key.slice('mute.'.length)}`);
    if (old === null) return null;
    window.localStorage.setItem(key, old);
    return old;
  } catch {
    return null;
  }
}

export function readUiPreference(key: UiPreference) {
  return adoptOldPreferences(key);
}

export function writeUiPreference(key: UiPreference, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}
