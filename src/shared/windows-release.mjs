// The Windows desktop build and the in-app updater name the same two release assets. The names
// live here once because the two sides drifted: the build wrote `mute-*` and the updater refused
// anything that was not `nod-*`, so no published release could be staged.

export const WINDOWS_INSTALLER_FILE = 'mute-Setup-x64.exe';
export const WINDOWS_RUNTIME_FILE = 'mute-Runtime-win32-x64.tar.gz';

/** One part of the runtime pack, which ships split because a release asset is capped at 2 GiB. */
export const windowsRuntimePart = (index) => `${WINDOWS_RUNTIME_FILE}.part${index}`;
