/**
 * Publishes each environment name under the other spelling, so a setting set
 * either way is read either way.
 *
 * Mute renamed its settings from the old `NOD_` prefix to `MUTE_`. A `.env`, a
 * unit file or a shell profile still holding the old name keeps working: every
 * old name is published under its new one before anything reads it, the new
 * name wins when both are set, and each old name prints one warning naming both
 * spellings. The reverse copy keeps a script that still reads the old name
 * working for this release.
 *
 * Delete this file, its import in src/server/index.ts, the copy in
 * desktop/main/main.mjs and the paragraphs that describe it one release after
 * the rename ships.
 */
const OLD_PREFIX = 'NOD_';
const NEW_PREFIX = 'MUTE_';

/** @type {Set<string>} */
const announced = new Set();

/**
 * @param {Record<string, string | undefined>} env
 * @param {(line: string) => void} [warn]
 * @returns {string[]} the deprecated names found
 */
export function applyEnvNamespace(env = process.env, warn = (line) => console.warn(line)) {
  const deprecated = [];
  for (const name of Object.keys(env)) {
    if (name.startsWith(OLD_PREFIX)) {
      const current = NEW_PREFIX + name.slice(OLD_PREFIX.length);
      if (env[name] === undefined) continue;
      deprecated.push(name);
      if (env[current] === undefined) env[current] = env[name];
      if (announced.has(name)) continue;
      announced.add(name);
      warn(
        `${name} is deprecated; use ${current}. The old name will be removed in a later release.`,
      );
      continue;
    }
    if (!name.startsWith(NEW_PREFIX)) continue;
    const old = OLD_PREFIX + name.slice(NEW_PREFIX.length);
    // The supported name wins, so anything still reading the old name sees it.
    if (env[name] !== undefined) env[old] = env[name];
  }
  return deprecated;
}

applyEnvNamespace();
