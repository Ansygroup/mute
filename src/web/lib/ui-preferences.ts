type UiPreference =
  | 'mute.sidebar'
  | 'mute.chat-layout'
  | 'mute.artifact-width'
  | 'mute.trace-open'
  | 'mute.trace-width'
  | `mute.feedback.discovery.${string}`
  | `mute.feedback.report.${string}`;

export function readUiPreference(key: UiPreference) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeUiPreference(key: UiPreference, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}
