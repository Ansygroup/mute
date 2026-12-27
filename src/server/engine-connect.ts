// Mute new-engine connection. Original code, written from scratch.
//
// The existing WhatsApp/Telegram transports, channel inbox/outbox,
// approvals and browser step stay exactly as they are. This module
// only asks the Rust kernel (native/mute-engine) for a direct reply
// on the cheap/local lane, behind a flag that is OFF by default:
//   MUTE_NEW_ENGINE=1        enable (anything else = existing path)
//   MUTE_NEW_ENGINE_KILL=1   kill switch, wins over the enable flag
//   MUTE_ENGINE_BIN          kernel binary path
//   MUTE_ENGINE_LEDGER       durable ledger path for the kernel
//   MUTE_LOCAL_MODEL_PORT    llama.cpp port on 127.0.0.1 (Qwen3.5-0.8B)
// Danger (money/publishing/destructive) and strong-route work return
// null here, so the existing turn + approval path decides. Kernel
// failure also returns null, counted and logged: declared fallback,
// never a silent fake answer. No secrets in this module; the local
// model is loopback-only and provider registry is wired in the kernel
// behind this same flag (one key per provider, keys never here);
// no real driver/key yet, so strong public work fails closed to
// local in-kernel and still returns null to the existing strong path.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface EngineDirectInput {
  channel: string;
  sender: string;
  messageId: string;
  text: string;
}

export type EngineDirectReply =
  | { kind: 'reply'; text: string; route: string; lane: string; ack: string; instantRoute: string }
  | { kind: 'duplicate' }
  | null;

export interface EngineConnectOptions {
  enabled?: boolean;
  killSwitch?: boolean;
  kernelBin?: string;
  ledgerPath?: string;
  localModelPort?: string;
  allowStandin?: boolean;
  timeoutMs?: number;
  log?: (event: string, detail: Record<string, unknown>) => void;
  // Instant-reply ack, fired synchronously before kernel/model work.
  onAck?: (ack: string, input: EngineDirectInput) => void;
  // Test seam: replace process spawning with a stand-in kernel.
  spawnKernel?: (env: Record<string, string>) => ChildProcessWithoutNullStreams;
  // A known question the kernel declined to answer, answered from the record
  // the server already keeps. Null means the record has nothing, and the
  // existing path decides. The kernel never holds a copy of that record.
  knownSearch?: (input: EngineDirectInput) => Promise<{ text: string; lane: string } | null>;
}

interface KernelReply {
  outcome: string;
  route: string;
  text: string;
  lane: string;
  ack?: string;
  instant_route?: string;
}

const DANGER =
  /(ادفع|حوّل فلوس|حول فلوس|اشتري|انشر|احذف الحساب|ارسل فلوس|pay|payment|transfer money|buy|publish|delete account|send money)/i;

export function createEngineConnect(options: EngineConnectOptions = {}) {
  const enabled =
    options.enabled ?? process.env.MUTE_NEW_ENGINE === '1';
  const killed =
    options.killSwitch ?? process.env.MUTE_NEW_ENGINE_KILL === '1';
  const active = enabled && !killed;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const stats = {
    asked: 0,
    answered: 0,
    duplicates: 0,
    heldForApproval: 0,
    strongToLegacy: 0,
    knownFromRecord: 0,
    abstainedToLegacy: 0,
    fallbacks: 0,
  };
  let child: ChildProcessWithoutNullStreams | undefined;
  let buffer = '';
  const waiters: Array<(reply: KernelReply | null) => void> = [];
  let queue: Promise<unknown> = Promise.resolve();

  function ensureKernel(): ChildProcessWithoutNullStreams | null {
    if (child && !child.killed) return child;
    const env: Record<string, string> = {};
    const ledger = options.ledgerPath ?? process.env.MUTE_ENGINE_LEDGER;
    if (ledger) env.MUTE_ENGINE_LEDGER = ledger;
    const port = options.localModelPort ?? process.env.MUTE_LOCAL_MODEL_PORT;
    if (port) env.MUTE_LOCAL_MODEL_PORT = port;
    if (options.allowStandin) env.MUTE_ENGINE_ALLOW_STANDIN = '1';
    try {
      child = options.spawnKernel
        ? options.spawnKernel(env)
        : spawn(options.kernelBin ?? process.env.MUTE_ENGINE_BIN ?? 'mute-engine', [], {
            env: { ...process.env, ...env },
            stdio: ['pipe', 'pipe', 'pipe'],
          });
    } catch {
      return null;
    }
    buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        const waiter = waiters.shift();
        if (waiter) {
          try {
            waiter(JSON.parse(line) as KernelReply);
          } catch {
            waiter(null);
          }
        }
        at = buffer.indexOf('\n');
      }
    });
    const onGone = () => {
      child = undefined;
      while (waiters.length) waiters.shift()?.(null);
    };
    child.on('exit', onGone);
    child.on('error', onGone);
    return child;
  }

  function askKernel(input: EngineDirectInput): Promise<KernelReply | null> {
    const run = () =>
      new Promise<KernelReply | null>((resolve) => {
        const proc = ensureKernel();
        if (!proc) return resolve(null);
        const timer = setTimeout(() => {
          const at = waiters.indexOf(settle);
          if (at >= 0) waiters.splice(at, 1);
          proc.kill();
          resolve(null);
        }, timeoutMs);
        const settle = (reply: KernelReply | null) => {
          clearTimeout(timer);
          resolve(reply);
        };
        waiters.push(settle);
        proc.stdin.write(
          `${JSON.stringify({
            channel: input.channel.split(':')[0],
            sender: input.sender,
            message_id: input.messageId,
            text: input.text,
            now: String(Math.floor(Date.now() / 1000)),
          })}\n`,
          (error) => {
            if (error) settle(null);
          },
        );
      });
    // One kernel, one question at a time: replies stay in order and
    // the durable ledger sees a single writer.
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  }

  // Direct reply for the cheap/local lane only. Null means: use the
  // existing path exactly as before (flag off, kill switch, danger,
  // strong route, or kernel failure with declared fallback).
  async function directReply(input: EngineDirectInput): Promise<EngineDirectReply> {
    if (!active) return null;
    options.onAck?.('تمام، بدأت.', input);
    stats.asked += 1;
    const reply = await askKernel(input);
    if (!reply) {
      stats.fallbacks += 1;
      options.log?.('engine_fallback', { channel: input.channel });
      return null;
    }
    if (reply.outcome === 'duplicate') {
      stats.duplicates += 1;
      return { kind: 'duplicate' };
    }
    if (reply.outcome === 'approval_hold') {
      // Never executed or answered here: existing approvals decide.
      stats.heldForApproval += 1;
      return null;
    }
    if (reply.route === 'strong') {
      stats.strongToLegacy += 1;
      return null;
    }
    if (reply.outcome === 'abstained') {
      // The kernel declined to answer: a known-lane miss, or a message it will
      // not guess at. It is not an answer to show, so the record gets the
      // question, and if the record has nothing the existing path decides.
      const found = options.knownSearch ? await options.knownSearch(input) : null;
      if (found?.text) {
        stats.knownFromRecord += 1;
        return {
          kind: 'reply',
          text: found.text,
          route: reply.route || 'known',
          lane: found.lane,
          ack: reply.ack ?? 'تمام، بدأت.',
          instantRoute: reply.instant_route ?? 'known_no_model',
        };
      }
      stats.abstainedToLegacy += 1;
      options.log?.('engine_abstained', { channel: input.channel, instant: reply.instant_route });
      return null;
    }
    if (reply.outcome === 'answered' && reply.text) {
      stats.answered += 1;
      return { kind: 'reply', text: reply.text, route: reply.route, lane: reply.lane, ack: reply.ack ?? 'تمام، بدأت.', instantRoute: reply.instant_route ?? reply.route };
    }
    stats.fallbacks += 1;
    options.log?.('engine_fallback', { channel: input.channel, outcome: reply.outcome });
    return null;
  }

  // Browser gate: danger wording in a browser step forces the
  // existing approval path even when trust would have allowed it.
  // Flag off or kill switch: no opinion, existing behaviour literal.
  function browserGate(stepText: string): 'confirm' | null {
    if (!active) return null;
    return DANGER.test(stepText) ? 'confirm' : null;
  }

  return { active, directReply, browserGate, stats };
}
