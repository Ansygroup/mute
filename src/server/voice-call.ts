import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ProviderUsageEvent } from '../ports/provider-usage.ts';
import type { CallSession, TelephonyProvider } from '../ports/telephony.ts';
import {
  outboundCallDecision,
  type OutboundCallDecision,
  type OutboundCallPolicy,
} from './calls.ts';
import { callDisclosureLine, hardGates, type GateHit } from './gates.ts';

export const voiceCallRequest = z
  .object({
    to: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{6,14}$/),
    purpose: z.string().trim().min(1).max(500),
    script: z.string().trim().min(1).max(4000),
    language: z.enum(['en', 'ar']).default('en'),
    maxMinutes: z.number().int().min(1).max(30).default(5),
    record: z.boolean().default(false),
  })
  .strict();

export type VoiceCallRequest = z.infer<typeof voiceCallRequest>;

export interface VoiceCallPlan {
  to: string;
  from: string;
  purpose: string;
  opening: string;
  script: string;
  language: 'en' | 'ar';
  maxMinutes: number;
  record: boolean;
}

export type CallEnd = 'completed' | 'time_limit' | 'cancelled';

export interface PlacedCall {
  id: string;
  session: CallSession;
  ended: Promise<CallEnd>;
  hangup(): Promise<CallEnd>;
}

export function voiceCallPlan(raw: unknown, from: string): VoiceCallPlan {
  const request = voiceCallRequest.parse(raw);
  return Object.freeze({
    to: request.to,
    from,
    purpose: request.purpose,
    opening: callDisclosureLine[request.language],
    script: request.script,
    language: request.language,
    maxMinutes: request.maxMinutes,
    record: request.record,
  });
}

export function voiceCallDigest(plan: VoiceCallPlan) {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

export function createVoiceCalls(options: {
  telephony?: TelephonyProvider;
  policy: OutboundCallPolicy;
  from: string;
  approved(digest: string, plan: Readonly<VoiceCallPlan>): Promise<boolean>;
  claim(digest: string): Promise<boolean>;
  report(usage: ProviderUsageEvent): void;
  pricePerMinuteUsd?(to: string): number | undefined;
  lane?(signal?: AbortSignal): Promise<(() => Promise<void>) | undefined>;
}) {
  async function place(
    raw: unknown,
    signal?: AbortSignal,
  ): Promise<
    | { status: 'needs_approval'; digest: string; plan: VoiceCallPlan; gates: GateHit[] }
    | { status: 'unavailable'; plan: VoiceCallPlan }
    | { status: 'busy'; plan: VoiceCallPlan }
    | {
        status: 'refused';
        plan: VoiceCallPlan;
        reason: Extract<OutboundCallDecision, { allowed: false }>['reason'];
      }
    | { status: 'started'; callId: string; plan: VoiceCallPlan; call: PlacedCall }
  > {
    const plan = voiceCallPlan(raw, options.from);
    const digest = voiceCallDigest(plan);
    const gates = hardGates('MUTE_voice_call', { ...plan });
    if (!(await options.approved(digest, plan)))
      return { status: 'needs_approval', digest, plan, gates };
    const telephony = options.telephony;
    if (!telephony?.configured) return { status: 'unavailable', plan };
    if (plan.opening !== callDisclosureLine[plan.language])
      throw new Error('The call must open with the AI disclosure line.');
    const request = { to: plan.to, from: plan.from, purpose: plan.purpose };
    const decision = outboundCallDecision(options.policy, request, { ...request, used: false });
    if (!decision.allowed) return { status: 'refused', plan, reason: decision.reason };
    signal?.throwIfAborted();
    const release = options.lane ? await options.lane(signal) : async () => {};
    if (!release) return { status: 'busy', plan };
    let started = false;
    try {
      if (!(await options.claim(digest)))
        return { status: 'refused', plan, reason: 'confirmation_used' };
      const rate = options.pricePerMinuteUsd?.(plan.to);
      const usage: ProviderUsageEvent = {
        id: randomUUID(),
        provider: telephony.id,
        category: 'agent',
        operation: 'voice_call',
        status: 'failed',
        durationMs: 0,
        costUsd: null,
        estimateUsd: rate === undefined ? null : rate * plan.maxMinutes,
        pricing: 'unavailable',
      };
      const startedAt = Date.now();
      let session: CallSession;
      try {
        session = await telephony.dial({ to: plan.to, from: plan.from }, signal);
      } catch (error) {
        options.report({ ...usage, status: signal?.aborted ? 'cancelled' : 'failed' });
        throw error;
      }
      const call = supervise(session, plan.maxMinutes, usage, startedAt, signal);
      started = true;
      void call.ended.finally(() => release().catch(() => {}));
      return { status: 'started', callId: session.id, plan, call };
    } finally {
      if (!started) await release().catch(() => {});
    }
  }

  function supervise(
    session: CallSession,
    maxMinutes: number,
    usage: ProviderUsageEvent,
    startedAt: number,
    signal?: AbortSignal,
  ): PlacedCall {
    let settle: (end: CallEnd) => void = () => {};
    const ended = new Promise<CallEnd>((resolve) => (settle = resolve));
    let finishing: Promise<CallEnd> | undefined;
    const onAbort = () => void finish('cancelled');
    const timer = setTimeout(() => void finish('time_limit'), maxMinutes * 60_000);
    signal?.addEventListener('abort', onAbort, { once: true });
    function finish(end: CallEnd) {
      finishing ??= (async () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (session.state() !== 'ended') await session.hangup().catch(() => undefined);
        const costUsd = await session.costUsd?.().catch(() => undefined);
        options.report({
          ...usage,
          status: end === 'cancelled' ? 'cancelled' : 'succeeded',
          durationMs: Math.max(0, Date.now() - startedAt),
          costUsd: costUsd ?? null,
          pricing: costUsd === undefined ? 'unavailable' : 'reported',
        });
        settle(end);
        return end;
      })();
      return finishing;
    }
    if (signal?.aborted) void finish('cancelled');
    const watched: CallSession = {
      ...session,
      state: () => session.state(),
      send: (frame) => session.send(frame),
      async *frames() {
        for await (const frame of session.frames()) yield frame;
        void finish('completed');
      },
      hangup: async () => void (await finish('completed')),
    };
    return { id: session.id, session: watched, ended, hangup: () => finish('completed') };
  }

  return { place };
}
