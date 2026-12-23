/**
 * The ids Mute's own code gives its app: the desktop bundle, the Flatpak id and the id inside app
 * manifests. They live in one place because the computer-use block list has to recognise every one
 * of them, and a rename that leaves one behind lets Mute drive itself. Adding an id here is what a
 * new one requires; `tests/self-app-ids.test.ts` fails until it is added.
 */
export const selfAppIds = [
  'dev.mute.desktop',
  'dev.mute.desktop',
  'io.mute.mute',
  'io.mute.mute',
  'mute',
  'nod',
  'io.n8n.nod',
] as const;

/** True when a bundle id names this app, including a helper process under it. */
export function isSelfApp(bundleId: string): boolean {
  const name = bundleId.toLowerCase();
  return selfAppIds.some((id) => name === id || name.startsWith(`${id}.`));
}
