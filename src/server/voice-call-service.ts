import type { Pool } from 'pg';
import type { ModelReview } from '../ports/decisions.ts';
import type { ProviderUsageEvent } from '../ports/provider-usage.ts';
import type { TelephonyProvider } from '../ports/telephony.ts';
import { GateRefusal, honestyGate } from './gates.ts';
import {
  createVoiceCalls,
  voiceCallDigest,
  voiceCallPlan,
  voiceCallRequest,
} from './voice-call.ts';

export function voiceCallsEnabled(env: Record<string, string | undefined> = process.env) {
  return env.MUTE_VOICE_CALLS === 'on';
}

const claimSql = `UPDATE approvals SET details=COALESCE(details,'{}'::jsonb)||jsonb_build_object('voiceCallClaim',$3::text)
  WHERE id=$1 AND owner_id=$2 AND action IN ('MUTE_voice_call','NOD_voice_call') AND status='executing'
    AND NOT (COALESCE(details,'{}'::jsonb) ? 'voiceCallClaim')
  RETURNING id`;

export function createServerVoiceCalls(options: {
  telephony?: TelephonyProvider;
  pool: Pick<Pool, 'query'>;
  ownerId: string;
  review: ModelReview;
  record(usage: ProviderUsageEvent): void;
  lane?(signal?: AbortSignal): Promise<(() => Promise<void>) | undefined>;
}) {
  const telephony = options.telephony?.id === 'loopback' ? options.telephony : undefined;
  const live = new Set<{ turnId: string; stop: AbortController; ended: Promise<unknown> }>();

  async function approvalFor(turnId: string, digest: string, from: string) {
    const { rows } = await options.pool.query<{ id: string; args: unknown }>(
      "SELECT id,args FROM approvals WHERE owner_id=$1 AND execution_turn_id=$2 AND action IN ('MUTE_voice_call','NOD_voice_call') AND status='executing' ORDER BY id",
      [options.ownerId, turnId],
    );
    return rows.find((row) => {
      const request = voiceCallRequest.safeParse(row.args);
      return request.success && voiceCallDigest(voiceCallPlan(request.data, from)) === digest;
    })?.id;
  }

  async function ownerWords(messageId: string | null | undefined) {
    if (!messageId) return undefined;
    const { rows } = await options.pool.query<{ text: string }>(
      "SELECT text FROM messages WHERE id=$1 AND owner_id=$2 AND role='user'",
      [messageId, options.ownerId],
    );
    return rows[0]?.text;
  }

  async function place(
    raw: unknown,
    turn: { turnId: string; sourceMessageId?: string | null },
    signal?: AbortSignal,
  ) {
    if (!telephony) return { status: 'unavailable' as const, plan: voiceCallPlan(raw, '') };
    const from = (await telephony.numbers(signal)).find((number) => number.test)?.e164 ?? '';
    const stop = new AbortController();
    const callSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    let approved: { digest: string; id: string } | undefined;
    const calls = createVoiceCalls({
      telephony,
      policy: { enabled: true, allowlist: [], testNumbers: telephony.testNumbers },
      from,
      approved: async (digest, plan) => {
        const id = await approvalFor(turn.turnId, digest, from);
        if (!id) return false;
        const dishonest = await honestyGate(
          options.review,
          'MUTE_voice_call',
          { ...plan },
          { words: await ownerWords(turn.sourceMessageId) },
          signal,
        );
        if (dishonest)
          throw new GateRefusal(
            'honesty',
            `The honesty gate stopped this call: ${dishonest.reason} Nothing was dialed.`,
          );
        approved = { digest, id };
        return true;
      },
      claim: async (digest) => {
        const match = approved;
        if (match?.digest !== digest) return false;
        return Boolean(
          (await options.pool.query(claimSql, [match.id, options.ownerId, digest])).rowCount,
        );
      },
      report: (usage) => options.record({ ...usage, turnId: turn.turnId }),
      ...(options.lane ? { lane: options.lane } : {}),
    });
    const placed = await calls.place(raw, callSignal);
    if (placed.status === 'started') {
      const entry = { turnId: turn.turnId, stop, ended: placed.call.ended };
      live.add(entry);
      void placed.call.ended.finally(() => live.delete(entry));
    }
    return placed;
  }

  async function hangup(turnIds?: readonly string[]) {
    const stopped = [...live].filter((entry) => !turnIds || turnIds.includes(entry.turnId));
    for (const entry of stopped) entry.stop.abort();
    await Promise.all(stopped.map((entry) => entry.ended));
    return stopped.length;
  }

  async function execute(
    args: Record<string, unknown>,
    context: { turnId: string; sourceMessageId: string | null; signal?: AbortSignal },
  ) {
    const placed = await place(args, context, context.signal);
    if (placed.status === 'started')
      return {
        status: placed.status,
        callId: placed.callId,
        to: placed.plan.to,
        maxMinutes: placed.plan.maxMinutes,
      };
    throw Object.assign(
      new Error(
        placed.status === 'unavailable'
          ? 'Voice calls are off. Nothing was dialed.'
          : placed.status === 'refused'
            ? `The call was refused (${placed.reason}). Nothing was dialed.`
            : placed.status === 'busy'
              ? 'Another call is already on the line. Nothing was dialed.'
              : 'This call has no matching approval. Nothing was dialed.',
      ),
      { notRun: true },
    );
  }

  function preflight(args: Record<string, unknown>) {
    voiceCallRequest.parse(args);
  }

  return { enabled: Boolean(telephony), place, execute, preflight, hangup };
}
