// Mute's settings are MUTE_*. Upstream, and in every .env written before this change, they are
// NOD_*. Both are read: the supported name wins when both are set, an old name is published under
// the supported one, and a run that uses an old name says so once and names both.

export const ENV_PREFIX = 'MUTE_';
export const DEPRECATED_ENV_PREFIX = 'NOD_';

const announced = new Set();

/**
 * Make both names of every setting visible on `env`, in both directions, so a reader of either
 * name gets the value the owner set. Returns the deprecated names the environment carried.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {(line: string) => void} [warn]
 * @returns {string[]}
 */
export function applyEnvNamespace(env = process.env, warn = (line) => console.warn(line)) {
  const deprecated = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (name.startsWith(DEPRECATED_ENV_PREFIX)) {
      const supported = ENV_PREFIX + name.slice(DEPRECATED_ENV_PREFIX.length);
      if (env[supported] === undefined) env[supported] = value;
      else if (env[supported] !== value) env[name] = env[supported];
      deprecated.push(name);
      if (!announced.has(name)) {
        announced.add(name);
        warn(
          `${name} is deprecated; use ${supported}. The old name still works and will be removed in a later release.`,
        );
      }
    } else if (name.startsWith(ENV_PREFIX)) {
      const legacy = DEPRECATED_ENV_PREFIX + name.slice(ENV_PREFIX.length);
      if (env[legacy] === undefined) env[legacy] = value;
    }
  }
  return deprecated;
}
