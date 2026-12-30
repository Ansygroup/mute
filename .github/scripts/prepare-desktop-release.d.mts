// The functions the release-notes test reads out of the script. The script itself runs under plain
// node in the release workflow, so it stays JavaScript; this file is only what the type checker
// needs to see.
export const previousRelease: (root: string, version: string) => string | null;
export const highestTag: (root: string) => string | null;
export const releaseNotes: (
  root: string,
  version: string,
  previousTag: string | null,
  source: string,
  date: string,
  allowEmpty?: boolean,
) => string;
