/**
 * One live browser session per account, whoever asks.
 *
 * Repeated sign-ins from data-centre addresses look like a takeover to the provider: on
 * 2026-12-05 two of our own agents worked one Instagram account six minutes apart and Meta
 * locked it, demanded a phone number and forced a password change. A lock keyed by the
 * account, not by the agent or the task, is cheaper than the recovery.
 *
 * The lock is a lease. A second agent either waits for it or is refused with the holder
 * named, and it never starts a second fresh sign-in while another session is live. The same
 * agent asking again gets the session it already holds, which is what makes reuse the
 * default path rather than a fresh sign-in.
 */

import { BrowserActionError, type BrowserAction, type Computer } from '../ports/computer.ts';

export type AccountSessionEntry = {
  at: number;
  account: string;
  agent: string;
  action: 'acquired' | 'reused' | 'released' | 'refused' | 'unlocked';
  detail?: string;
};

export type AccountSessionLease = {
  account: string;
  agent: string;
  since: number;
  /** True when this agent already held the session: reuse, not a second sign-in. */
  reused: boolean;
  release: () => void;
};

export type AccountSessionResult =
  | { ok: true; lease: AccountSessionLease }
  | { ok: false; reason: string; holder: { agent: string; since: number } };

type Held = { agent: string; since: number; release: () => void };

const defaultWaitMs = 0;

export function createAccountSessions(options: { logLimit?: number; now?: () => number } = {}) {
  const logLimit = options.logLimit ?? 200;
  const now = options.now ?? Date.now;
  const held = new Map<string, Held>();
  const entries: AccountSessionEntry[] = [];

  const record = (entry: AccountSessionEntry) => {
    entries.push(entry);
    if (entries.length > logLimit) entries.shift();
  };

  const leaseFor = (account: string, holder: Held, reused: boolean): AccountSessionLease => ({
    account,
    agent: holder.agent,
    since: holder.since,
    reused,
    release: () => {
      if (held.get(account) !== holder) return;
      held.delete(account);
      holder.release();
      record({ at: now(), account, agent: holder.agent, action: 'released' });
    },
  });

  const heldBy = (account: string) => {
    const holder = held.get(account);
    return holder ? { agent: holder.agent, since: holder.since } : undefined;
  };

  async function acquire(
    account: string,
    agent: string,
    settings: { waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<AccountSessionResult> {
    const waitMs = settings.waitMs ?? defaultWaitMs;
    const deadline = now() + Math.max(0, waitMs);
    for (;;) {
      settings.signal?.throwIfAborted();
      const current = held.get(account);
      if (!current) {
        let releaseWaiter = () => {};
        const waiter = new Promise<void>((resolve) => {
          releaseWaiter = resolve;
        });
        const holder: Held = { agent, since: now(), release: () => releaseWaiter() };
        held.set(account, holder);
        record({ at: holder.since, account, agent, action: 'acquired' });
        void waiter;
        return { ok: true, lease: leaseFor(account, holder, false) };
      }
      if (current.agent === agent) {
        record({ at: now(), account, agent, action: 'reused' });
        return { ok: true, lease: leaseFor(account, current, true) };
      }
      if (now() >= deadline) {
        const reason = `${account} is in use by ${current.agent} since ${new Date(current.since).toISOString()}; wait for it rather than starting a second sign-in`;
        record({ at: now(), account, agent, action: 'refused', detail: current.agent });
        return { ok: false, reason, holder: { agent: current.agent, since: current.since } };
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(250, Math.max(1, deadline - now()))),
      );
    }
  }

  /** A session that opened without declaring its account. Recorded so the omission shows. */
  function noteUnlocked(agent: string, detail?: string) {
    record({ at: now(), account: '', agent, action: 'unlocked', detail });
  }

  return {
    acquire,
    noteUnlocked,
    held: heldBy,
    log: () => entries.slice(),
    size: () => held.size,
  };
}

export type AccountSessions = ReturnType<typeof createAccountSessions>;

/**
 * Put the account lock in front of a browser.
 *
 * An `open` that carries an accountKey takes the lease before the page opens and keeps it
 * until that session closes, so a second agent on the same account is refused instead of
 * signing in again. Every way a session ends releases the lease: close, clear, discard,
 * dispose, an abort, and an open that throws. An open with no accountKey still runs, and is
 * logged as unlocked, so an account-touching session that forgot to declare itself is
 * visible afterwards rather than silent.
 */
export function withAccountLock(
  computer: Computer,
  sessions: AccountSessions,
  options: { agentFor?: (browserId: string) => string; waitMs?: number } = {},
): Computer {
  const agentFor = options.agentFor ?? ((browserId: string) => `browser:${browserId}`);
  const leases = new Map<string, Map<string, AccountSessionLease>>();
  const heldByBrowser = (browserId: string) => {
    const current = leases.get(browserId) ?? new Map<string, AccountSessionLease>();
    leases.set(browserId, current);
    return current;
  };
  const releaseBrowser = (browserId: string) => {
    const current = leases.get(browserId);
    if (!current) return;
    for (const lease of current.values()) lease.release();
    leases.delete(browserId);
  };

  return {
    ...computer,
    async act(browserId: string, input: BrowserAction, signal?: AbortSignal) {
      if (input.action !== 'open') return computer.act(browserId, input, signal);
      const accountKey = input.accountKey;
      if (!accountKey) {
        sessions.noteUnlocked(agentFor(browserId), input.url);
        return computer.act(browserId, input, signal);
      }
      const result = await sessions.acquire(accountKey, agentFor(browserId), {
        waitMs: options.waitMs ?? 0,
        signal,
      });
      if (!result.ok) throw new BrowserActionError('browser_account_in_use', result.reason);
      const current = heldByBrowser(browserId);
      const previous = current.get(accountKey);
      if (previous && previous.since !== result.lease.since) previous.release();
      current.set(accountKey, result.lease);
      try {
        return await computer.act(browserId, input, signal);
      } catch (error) {
        result.lease.release();
        current.delete(accountKey);
        throw error;
      }
    },
    async close(browserId: string) {
      try {
        await computer.close(browserId);
      } finally {
        releaseBrowser(browserId);
      }
    },
    async clear(browserId: string) {
      try {
        await computer.clear(browserId);
      } finally {
        releaseBrowser(browserId);
      }
    },
    async discard(browserId: string) {
      try {
        await computer.discard(browserId);
      } finally {
        releaseBrowser(browserId);
      }
    },
    async dispose() {
      try {
        await computer.dispose();
      } finally {
        for (const browserId of [...leases.keys()]) releaseBrowser(browserId);
      }
    },
  };
}
