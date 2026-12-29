// The Windows desktop build and the in-app updater name the same release assets, and the updater
// also has to name the executable the build produces. The names live here once because the two
// sides drifted: the build wrote `mute-*` and the updater refused anything that was not `nod-*`, so
// no published release could be staged, and the updater then relaunched the executable under the
// old name after installing the one the build writes, so a successful update left the owner with
// no app at all.

export const WINDOWS_INSTALLER_FILE = 'mute-Setup-x64.exe';
export const WINDOWS_RUNTIME_FILE = 'mute-Runtime-win32-x64.tar.gz';

/** The executable the packager writes, and the one the updater starts again after an install. */
export const WINDOWS_EXECUTABLE = 'mute.exe';

/** One part of the runtime pack, which ships split because a release asset is capped at 2 GiB. */
export const windowsRuntimePart = (index) => `${WINDOWS_RUNTIME_FILE}.part${index}`;

/**
 * The byte size every part but the last is split at. The build, the updater and the first-run
 * download all derive part names and sizes from this one number: it used to be written out in
 * the build and again in the downloader, so the two could drift and every part address after
 * the first would name a file the release never published.
 */
export const WINDOWS_RUNTIME_PART_BYTES = 1_600_000_000;

const hash = /^[a-f0-9]{64}$/;

/**
 * The parts a runtime pack ships as, validated, in order.
 *
 * A manifest that names its parts is checked against the split the build actually makes: names
 * in order, every part but the last exactly one part-size, sizes adding up to the pack, and a
 * sha256 per part so a corrupt part is re-downloaded alone instead of the whole pack. A
 * manifest from a release published before parts were named carries no list; the split is
 * deterministic, so the parts are derived from the pack size and integrity rests on the
 * whole-pack hash, exactly as it did for those releases. Anything else is refused, never
 * guessed at: a guessed part list downloads the wrong bytes and calls it an update.
 */
export function windowsRuntimeParts(runtime) {
  if (
    runtime?.file !== WINDOWS_RUNTIME_FILE ||
    !Number.isSafeInteger(runtime.bytes) ||
    runtime.bytes < 1 ||
    runtime.bytes > 8 * 1024 ** 3 ||
    !hash.test(runtime.sha256)
  )
    throw new Error('The Windows runtime metadata is invalid.');
  const count = Math.ceil(runtime.bytes / WINDOWS_RUNTIME_PART_BYTES);
  if (runtime.parts === undefined)
    return Array.from({ length: count }, (_, index) => ({
      file: windowsRuntimePart(index + 1),
      bytes:
        index + 1 < count
          ? WINDOWS_RUNTIME_PART_BYTES
          : runtime.bytes - WINDOWS_RUNTIME_PART_BYTES * (count - 1),
    }));
  if (!Array.isArray(runtime.parts) || runtime.parts.length !== count)
    throw new Error('The Windows runtime parts do not match the pack size.');
  return runtime.parts.map((part, index) => {
    const bytes =
      index + 1 < count
        ? WINDOWS_RUNTIME_PART_BYTES
        : runtime.bytes - WINDOWS_RUNTIME_PART_BYTES * (count - 1);
    if (
      part?.file !== windowsRuntimePart(index + 1) ||
      part.bytes !== bytes ||
      !hash.test(part.sha256)
    )
      throw new Error('The Windows runtime parts do not match the pack they describe.');
    return { file: part.file, bytes: part.bytes, sha256: part.sha256 };
  });
}
