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
