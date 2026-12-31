import type { Pool } from 'pg';
import { keyState, type FailureReason, type RouterState } from './router.ts';

// Persistence for the free-tier router. Quota counters are kept per provider,
// Model and key, with the cooldowns that follow from them, so a restart does
// Not hand a spent key a fresh allowance. The in-memory router state stays
// Authoritative for routing; this store hydrates it at boot and writes through
// Afterwards.

export interface AttemptEvent {
  provider: string;
  model: string;
  keyId: string;
  ok: boolean;
  status: number;
  reason?: FailureReason;
  tokens: number;
  /** Epoch ms until which the key is out of the chain, when it is. */
  cooldownUntil?: number;
  at: number;
}

export interface RetireEvent {
  provider: string;
  model: string;
  until: number;
  reason: string;
}

/** One health check of one model: what the provider answered, and when. */
export interface ProbeEvent {
  provider: string;
  model: string;
  ok: boolean;
  status: number;
  reason?: string;
  /** How long the check itself took, in milliseconds. */
  latencyMs?: number;
  at: number;
}

export interface FreeTierStore {
  hydrate(state: RouterState, now?: number): Promise<void>;
  attempt(event: AttemptEvent): void;
  retire(event: RetireEvent): void;
  /** Record one scheduled health check so the chain's history survives a restart. */
  probe(event: ProbeEvent): void;
  /** Health checks newer than `sinceMs`, newest first. */
  probes(sinceMs: number, limit?: number): Promise<ProbeEvent[]>;
  /**
   * The sealed keys the owner entered on the device, one per provider.
   *
   * Only ciphertext is stored; this store never sees a key. The binding that decides whether a
   * ciphertext opens lives in keys.ts, next to the vault helper it uses.
   */
  keys(): Promise<Array<{ provider: string; ciphertext: string }>>;
  saveKey(provider: string, ciphertext: string): Promise<void>;
  removeKey(provider: string): Promise<void>;
}

/** No persistence: the router state is all there is. Used when no database is wired. */
export function createMemoryStore(): FreeTierStore {
  const probes: ProbeEvent[] = [];
  const keys = new Map<string, string>();
  return {
    async hydrate() {},
    attempt() {},
    retire() {},
    probe(event) {
      probes.unshift(event);
      if (probes.length > 500) probes.length = 500;
    },
    async probes(sinceMs, limit = 50) {
      return probes.filter((probe) => probe.at >= sinceMs).slice(0, limit);
    },
    async keys() {
      return [...keys].map(([provider, ciphertext]) => ({ provider, ciphertext }));
    },
    async saveKey(provider, ciphertext) {
      keys.set(provider, ciphertext);
    },
    async removeKey(provider) {
      keys.delete(provider);
    },
  };
}

const RETENTION_MS = 24 * 60 * 60 * 1000;

export function createPostgresStore(pool: Pool): FreeTierStore {
  let ready: Promise<void> | undefined;
  let lastPrune = 0;

  const ensure = () => {
    ready ??= (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS free_tier_usage (
          provider text NOT NULL,
          model text NOT NULL,
          key_id text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('request', 'tokens')),
          tokens integer NOT NULL DEFAULT 0,
          at timestamptz NOT NULL
        )
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS free_tier_usage_lookup
          ON free_tier_usage (provider, model, key_id, kind, at)
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS free_tier_probe (
          provider text NOT NULL,
          model text NOT NULL,
          ok boolean NOT NULL,
          status integer NOT NULL,
          reason text,
          latency_ms integer,
          checked_at timestamptz NOT NULL
        )
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS free_tier_probe_lookup
          ON free_tier_probe (checked_at)
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS free_tier_key (
          provider text PRIMARY KEY,
          ciphertext text NOT NULL,
          added_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS free_tier_state (
          provider text NOT NULL,
          model text NOT NULL,
          key_id text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('cooldown', 'retired')),
          until timestamptz NOT NULL,
          reason text,
          PRIMARY KEY (provider, model, key_id, kind)
        )
      `);
    })();
    return ready;
  };

  return {
    async hydrate(state, now = Date.now()) {
      try {
        await ensure();
        const windows = await pool.query<{
          provider: string;
          model: string;
          key_id: string;
          window: string;
          kind: string;
          used: string;
          tokens: string;
        }>(
          `SELECT provider, model, key_id,
                  CASE WHEN at > $1 THEN 'minute' ELSE 'day' END AS window,
                  kind,
                  COUNT(*) AS used,
                  COALESCE(SUM(tokens), 0) AS tokens
             FROM free_tier_usage
            WHERE at > $2
            GROUP BY 1, 2, 3, 4, 5`,
          [new Date(now - 60_000).toISOString(), new Date(now - RETENTION_MS).toISOString()],
        );
        for (const row of windows.rows) {
          const entry = keyState(
            state,
            { name: row.provider, model: row.model },
            { id: row.key_id },
            now,
          );
          const used = Number(row.used);
          const tokens = Number(row.tokens);
          if (row.window === 'minute') {
            if (row.kind === 'request') entry.minuteCount += used;
            else entry.tokenMinuteCount += tokens;
          } else if (row.kind === 'request') {
            entry.dayCount += used;
          } else {
            entry.tokenDayCount += tokens;
          }
        }
        const held = await pool.query<{
          provider: string;
          model: string;
          key_id: string;
          kind: string;
          until: string;
          reason: string | null;
        }>(
          `SELECT provider, model, key_id, kind, until, reason
             FROM free_tier_state
            WHERE until > $1`,
          [new Date(now).toISOString()],
        );
        for (const row of held.rows) {
          const until = new Date(row.until).getTime();
          if (row.kind === 'retired') {
            state.retired.set(`${row.provider}|${row.model}`, until);
            continue;
          }
          const entry = keyState(
            state,
            { name: row.provider, model: row.model },
            { id: row.key_id },
            now,
          );
          entry.cooldownUntil = Math.max(entry.cooldownUntil, until);
          entry.lastReason = (row.reason as FailureReason | null) ?? 'server';
        }
      } catch (error) {
        console.warn(`[free-tier] could not load saved quota state: ${(error as Error).message}`);
      }
    },

    attempt(event) {
      void (async () => {
        try {
          await ensure();
          const at = new Date(event.at).toISOString();
          await pool.query(
            `INSERT INTO free_tier_usage (provider, model, key_id, kind, tokens, at)
             VALUES ($1, $2, $3, 'request', 0, $4)`,
            [event.provider, event.model, event.keyId, at],
          );
          if (event.tokens > 0)
            await pool.query(
              `INSERT INTO free_tier_usage (provider, model, key_id, kind, tokens, at)
               VALUES ($1, $2, $3, 'tokens', $4, $5)`,
              [event.provider, event.model, event.keyId, event.tokens, at],
            );
          if (!event.ok && event.cooldownUntil && event.cooldownUntil > event.at)
            await pool.query(
              `INSERT INTO free_tier_state (provider, model, key_id, kind, until, reason)
               VALUES ($1, $2, $3, 'cooldown', $4, $5)
               ON CONFLICT (provider, model, key_id, kind)
               DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason`,
              [
                event.provider,
                event.model,
                event.keyId,
                new Date(event.cooldownUntil).toISOString(),
                event.reason ?? null,
              ],
            );
          if (event.at - lastPrune > 60_000) {
            lastPrune = event.at;
            await pool.query(`DELETE FROM free_tier_usage WHERE at < $1`, [
              new Date(event.at - RETENTION_MS).toISOString(),
            ]);
            await pool.query(`DELETE FROM free_tier_state WHERE until < $1`, [
              new Date(event.at).toISOString(),
            ]);
          }
        } catch (error) {
          console.warn(`[free-tier] could not save quota state: ${(error as Error).message}`);
        }
      })();
    },

    probe(event) {
      void (async () => {
        try {
          await ensure();
          await pool.query(
            `INSERT INTO free_tier_probe
               (provider, model, ok, status, reason, latency_ms, checked_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              event.provider,
              event.model,
              event.ok,
              event.status,
              event.reason ?? null,
              event.latencyMs ?? null,
              new Date(event.at).toISOString(),
            ],
          );
          await pool.query(`DELETE FROM free_tier_probe WHERE checked_at < $1`, [
            new Date(event.at - 7 * RETENTION_MS).toISOString(),
          ]);
        } catch (error) {
          console.warn(`[free-tier] could not save a health check: ${(error as Error).message}`);
        }
      })();
    },

    async probes(sinceMs, limit = 50) {
      try {
        await ensure();
        const rows = await pool.query<{
          provider: string;
          model: string;
          ok: boolean;
          status: number;
          reason: string | null;
          latency_ms: number | null;
          checked_at: string;
        }>(
          `SELECT provider, model, ok, status, reason, latency_ms, checked_at
             FROM free_tier_probe
            WHERE checked_at >= $1
            ORDER BY checked_at DESC
            LIMIT $2`,
          [new Date(sinceMs).toISOString(), limit],
        );
        return rows.rows.map((row) => ({
          provider: row.provider,
          model: row.model,
          ok: row.ok,
          status: row.status,
          reason: row.reason ?? undefined,
          latencyMs: row.latency_ms ?? undefined,
          at: new Date(row.checked_at).getTime(),
        }));
      } catch (error) {
        console.warn(`[free-tier] could not read health checks: ${(error as Error).message}`);
        return [];
      }
    },

    async keys() {
      try {
        await ensure();
        const rows = await pool.query<{ provider: string; ciphertext: string }>(
          'SELECT provider, ciphertext FROM free_tier_key ORDER BY provider',
        );
        return rows.rows;
      } catch (error) {
        console.warn(`[free-tier] could not read keys: ${(error as Error).message}`);
        return [];
      }
    },

    async saveKey(provider, ciphertext) {
      await ensure();
      await pool.query(
        `INSERT INTO free_tier_key (provider, ciphertext) VALUES ($1, $2)
         ON CONFLICT (provider) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, added_at = now()`,
        [provider, ciphertext],
      );
    },

    async removeKey(provider) {
      await ensure();
      await pool.query('DELETE FROM free_tier_key WHERE provider = $1', [provider]);
    },

    retire(event) {
      void (async () => {
        try {
          await ensure();
          await pool.query(
            `INSERT INTO free_tier_state (provider, model, key_id, kind, until, reason)
             VALUES ($1, $2, '', 'retired', $3, $4)
             ON CONFLICT (provider, model, key_id, kind)
             DO UPDATE SET until = EXCLUDED.until, reason = EXCLUDED.reason`,
            [event.provider, event.model, new Date(event.until).toISOString(), event.reason],
          );
        } catch (error) {
          console.warn(`[free-tier] could not save retired model: ${(error as Error).message}`);
        }
      })();
    },
  };
}
