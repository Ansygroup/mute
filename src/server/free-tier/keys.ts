// Where a free-tier provider's key lives.
//
// The keys are the owner's accounts, so they are secrets: never plaintext on disk, never logged.
// They are sealed with the same AES-256-GCM helper the vault uses, bound to the owner and the
// provider name, so a ciphertext copied onto another row will not open. The router reads them
// through `providerKey`, which is the only place that knows where a key came from, so the storage
// can change without touching routing.
//
// A key is a string the owner pasted, and a provider may hold more than one (the env form allows a
// comma-separated list). The stored form keeps that list in one sealed value.

import { createHash } from 'node:crypto';

import { openVaultValue, sealVaultValue } from '../vault-crypto.ts';

/** What a key is bound to: the owner and the provider. A row moved elsewhere will not open. */
const binding = (owner: string, provider: string) => ['free-tier-key', owner, provider] as const;

const stored = new Map<string, string>();

/** The keys the process knows about, per provider. Loaded once at start; empty until then. */
export function hydrateProviderKeys(entries: Iterable<readonly [string, string]>) {
  stored.clear();
  for (const [provider, value] of entries) if (value.trim()) stored.set(provider, value.trim());
}

/**
 * The key a provider should use, or undefined when it has none.
 *
 * A key the owner entered on the device wins over the environment: the page is the surface he can
 * change, and an env var is a deployment detail. Environment remains as the way a hosted install is
 * configured, and as the fallback when nothing is stored.
 */
export function providerKey(provider: string, keyEnv?: string): string | undefined {
  const saved = stored.get(provider);
  if (saved) return saved;
  if (!keyEnv) return undefined;
  const raw = process.env[keyEnv]?.trim();
  return raw ? raw : undefined;
}

/** Seal a key for storage. Returns the row to write, never the key. */
export function sealProviderKey(key: Buffer, owner: string, provider: string, value: string) {
  return sealVaultValue(key, binding(owner, provider), value.trim());
}

/** Open a stored key. Throws when the ciphertext does not belong to this owner and provider. */
export function openProviderKey(key: Buffer, owner: string, provider: string, ciphertext: string) {
  return openVaultValue(key, binding(owner, provider), ciphertext);
}

/** The first few characters of a key's hash, for a row that must identify a key without showing it. */
export function keyId(secret: string): string {
  return createHash('sha256').update(secret).digest('hex').slice(0, 8);
}
