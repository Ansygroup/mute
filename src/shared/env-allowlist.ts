export type Environment = Record<string, string | undefined>;

const secretName = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|SESSION|COOKIE)/i;

export function looksSecret(name: string): boolean {
  return secretName.test(name);
}

export function allowlistedEnv(env: Environment, allowed: string[]): Record<string, string> {
  const permitted = new Set(allowed);
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !permitted.has(name)) continue;
    kept[name] = value;
  }
  return kept;
}

export function droppedSecretNames(env: Environment, allowed: string[]): string[] {
  const permitted = new Set(allowed);
  return Object.keys(env)
    .filter((name) => !permitted.has(name) && looksSecret(name))
    .sort();
}
