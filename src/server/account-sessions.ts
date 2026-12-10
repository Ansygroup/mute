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

import {
  BrowserActionError,
  type BrowserAction,
  type Computer,
  type CredentialInput,
} from '../ports/computer.ts';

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

  return {
    acquire,
    held: heldBy,
    log: () => entries.slice(),
    size: () => held.size,
  };
}

export type AccountSessions = ReturnType<typeof createAccountSessions>;

/**
 * Put the account lock in front of a browser.
 *
 * The account identity exists when a login is injected, not when the page opens: an open
 * carries no account, and resolving the vault before the open would put the vault on the
 * critical path of every plain page. So the lease is taken in `injectCredentials`, keyed by
 * the site and username being injected, and it is held until that session ends.
 *
 * Every way a session ends releases the lease: close, clear, discard, dispose, a sign-in that
 * throws partway, and an `open` that carries an `accountKey` and then fails. An `open` with no
 * account attached runs as a plain page, which is harmless because no account-scoped action
 * can run in it yet.
 */
export function withAccountLock(
  computer: Computer,
  sessions: AccountSessions,
  options: { agentFor?: (browserId: string) => string; waitMs?: number } = {},
): Computer {
  const agentFor = options.agentFor ?? ((browserId: string) => `browser:${browserId}`);
  const leases = new Map<string, Map<string, AccountSessionLease>>();
  // The account the injected login attached to this browser. One identity, read by both the lease and the label, so the lock never keys on a second derivation of the same login.
  const attached = new Map<string, string>();
  const heldByBrowser = (browserId: string) => {
    const current = leases.get(browserId) ?? new Map<string, AccountSessionLease>();
    leases.set(browserId, current);
    return current;
  };
  const releaseBrowser = (browserId: string) => {
    const current = leases.get(browserId);
    if (current) {
      for (const lease of current.values()) lease.release();
      leases.delete(browserId);
    }
    attached.delete(browserId);
  };
  const takeLease = async (browserId: string, accountKey: string, signal?: AbortSignal) => {
    const current = heldByBrowser(browserId);
    const held = current.get(accountKey);
    // The same browser asking again is the reuse path inside `acquire`: it returns the lease it
    // already holds for this agent instead of queueing behind itself, and records the reuse.
    const result = await sessions.acquire(accountKey, agentFor(browserId), {
      waitMs: options.waitMs ?? 0,
      signal,
    });
    if (!result.ok) throw new BrowserActionError('browser_account_in_use', result.reason);
    if (!held) current.set(accountKey, result.lease);
    return { lease: result.lease, reused: held !== undefined || result.lease.reused };
  };
  const dropLease = (browserId: string, accountKey: string, lease: AccountSessionLease) => {
    lease.release();
    const current = leases.get(browserId);
    current?.delete(accountKey);
    if (current && current.size === 0) leases.delete(browserId);
  };
  // The identity of a login that is about to be injected: the site plus the username it uses, which is what the vault-less case has and what two accounts on one site differ by.
  const accountKeyFor = (input: CredentialInput) => {
    let host = input.origin;
    try {
      host = new URL(input.origin).host.toLowerCase();
    } catch {
      // An origin that does not parse is still an identity; keep it as given.
    }
    const username = (input.username ?? '').trim().toLowerCase();
    return username ? `${host}|${username}` : host;
  };

  return {
    ...computer,
    async act(browserId: string, input: BrowserAction, signal?: AbortSignal) {
      if (input.action !== 'open') return computer.act(browserId, input, signal);
      const accountKey = input.accountKey ?? attached.get(browserId);
      if (!accountKey) return computer.act(browserId, input, signal);
      const { lease, reused } = await takeLease(browserId, accountKey, signal);
      try {
        return await computer.act(browserId, input, signal);
      } catch (error) {
        if (!reused) dropLease(browserId, accountKey, lease);
        throw error;
      }
    },
    async injectCredentials(input: CredentialInput, signal?: AbortSignal) {
      // The browser this login belongs to travels inside the input, under the protocol's own name
      // for it: `threadId` on CredentialInput is the browser id, the same id every other method
      // on this port takes as its first argument.
      const accountKey = accountKeyFor(input);
      const previous = attached.get(input.threadId);
      if (previous !== undefined && previous !== accountKey) {
        // A different account takes over this browser: the old lease ends with the old session.
        const stale = leases.get(input.threadId)?.get(previous);
        if (stale) dropLease(input.threadId, previous, stale);
      }
      const { lease, reused } = await takeLease(input.threadId, accountKey, signal);
      attached.set(input.threadId, accountKey);
      try {
        return await computer.injectCredentials(input, signal);
      } catch (error) {
        // A sign-in that fails partway leaves no account attached, and no lease behind it.
        if (!reused) dropLease(input.threadId, accountKey, lease);
        if (attached.get(input.threadId) === accountKey) attached.delete(input.threadId);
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
