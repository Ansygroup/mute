/*
 * The runtime sentence in the Windows release body.
 *
 * It lives here rather than inline in the workflow because the sentence has more than one shape and
 * only one of them was ever printed. The inline version built the names from `parts` and pasted them
 * into a fixed sentence, so a manifest with no parts printed "so this one ships as ." - a hole in a
 * user-facing release note, on the release where nothing went wrong.
 *
 * That shape cannot be reached today: `desktop/scripts/build-windows.mjs` always cuts the pack at
 * 1.6 GB, and the describe step in `windows-build.yml` throws unless it finds exactly two parts. So
 * the empty case is a guard against a future split rule rather than a path the build takes now -
 * which is why it has a case instead of a comment saying it cannot happen.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface RuntimeManifest {
  archive: { file: string; bytes: number };
  parts?: Array<{ path: string; bytes: number }>;
}

const cap = '2 GiB';

export function runtimeLine(manifest: RuntimeManifest): string {
  const bytes = manifest.archive.bytes;
  const gigabytes = (bytes / 1_000_000_000).toFixed(2);
  const parts = manifest.parts ?? [];
  if (parts.length <= 1) {
    const file = parts[0]?.path ?? manifest.archive.file;
    return `The runtime pack is ${gigabytes} GB (${bytes} bytes), under the ${cap} cap GitHub puts on a release file, so it ships whole as \`${file}\`. Download the installer and the pack into the same folder, then run the installer. It does not need joining, and it deletes nothing you downloaded.\n\n`;
  }
  const partBytes = parts[0]!.bytes;
  const partGigabytes = (partBytes / 1_000_000_000).toFixed(1);
  const names = parts.map((part) => `\`${part.path}\``).join(' and ');
  const two = parts.length === 2;
  return `The runtime pack is ${gigabytes} GB (${bytes} bytes), and GitHub caps a release file at ${cap}. The build cuts any pack over ${partGigabytes} GB (${partBytes} bytes) ${two ? 'in two' : 'into parts'} so that no part approaches that cap, so this one ships as ${names}. Download the installer and ${two ? 'both parts' : 'every part'} into the same folder, then run the installer. It joins the parts itself and deletes nothing you downloaded.\n\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2];
  if (!path) throw new Error('Name the runtime-release.json this release wrote.');
  process.stdout.write(runtimeLine(JSON.parse(readFileSync(path, 'utf8')) as RuntimeManifest));
}
