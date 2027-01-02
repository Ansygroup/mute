import { randomUUID } from 'node:crypto';
import { toUSVString } from 'node:util';
import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { ownerId } from './config.ts';
import { refresh } from './events.ts';
import {
  abortTurns,
  enqueueTurn,
  lockThread,
  withTurnLock,
  type SubmitUserMessageResult,
  type TurnRef,
  type TurnSource,
  cancelTurn,
} from './thread.ts';
import { appConfirmation } from '../ports/agent.ts';
import { isResolutionOutcome, type ResolutionOutcome } from '../shared/approval-resolution.ts';
import { renewalQuery } from './approval-renewal.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import { localTimestamp } from '../shared/date-locale.ts';
import { lockKey, locksTable } from './locks.ts';
import { approvalCardText, cardPayload } from '../shared/autonomy.ts';
import { approvalAnswerTarget } from '../shared/approval-answer.ts';
import { commandApproval, commandApprovalAction } from '../shared/command-approval.ts';
import { commandLine } from '../shared/permission-rules.ts';
import { argsDigest } from '../shared/args-digest.ts';
import { withdrawnSql } from './turn-chain.ts';
import { afterCommit, transaction } from './transaction.ts';
import { computerRequestArgs, isComputerAction } from './computer-use.ts';
import { irreversibleGate, typedAnswerRefused } from './gates.ts';
import { createErrorRedactor } from './redaction.ts';
import type { CaptureAnalytics } from './analytics.ts';
import type { TrustBasis } from './trust-basis.ts';
import {
  ownerChatRevision,
  validateInstructionChange,
  validateSavedInstructions,
  type InstructionChange,
  type OwnerInstructions,
} from './owner-instructions.ts';

export interface ApprovalExecutionContext {
  threadId: string;
  turnId: string;
  sourceMessageId: string | null;
  signal?: AbortSignal;
  details?: Record<string, unknown>;
  expectedRevision?: number;
  basis?: TrustBasis;
  instructionChange?: InstructionChange;
}

export interface ApprovalWork {
  kind: 'schedule' | 'task';
  title: string;
  ownerRequest?: string;
}

export interface ApprovalDescription {
  turn: TurnRef;
  channel?: string;
  action: string;
  args: Record<string, unknown>;
  details?: Record<string, unknown>;
  work?: ApprovalWork;
}

export interface ApprovalPresentation {
  question: string;
  cardQuestion?: string;
  action: string;
  decline?: string;
}

export interface ApprovalRepeat {
  action: string;
  args: Record<string, unknown>;
  reply: string;
  question: string;
}

export interface ChatConfirmationInput {
  text: string;
  displayText?: string;
  channel: string;
  threadId: string;
  replyToMessageId?: string;
  seenMessageId?: string;
  clientMessageId?: string;
  sourceId?: string;
  hasAttachments?: boolean;
  signal?: AbortSignal;
  answer?: { approvalId: string; approved?: boolean };
  clicked?: true;
}

export type ChatConfirmationResult =
  | SubmitUserMessageResult
  | { waiting: { id: string; session_id: string; background: boolean } }
  | undefined;

const deliveredSql = (message: string, owner: string, channel: string) =>
  `EXISTS (SELECT 1 FROM channel_outbox o JOIN channel_inbox ci ON ci.source_id=o.source_id
    WHERE o.message_id=${message} AND o.state='sent' AND ci.owner_id=${owner} AND ci.channel=${channel})`;

async function channelsReady(connection: Pick<PoolClient, 'query'> = pool) {
  return Boolean(
    (await connection.query("SELECT to_regclass('channel_outbox') AS name")).rows[0]?.name,
  );
}

function chatConfirmationSql(match: string, delivered = false) {
  // A card raised by background work has no turn behind it (composition raises it with turnId
  // Null), and an inner join here is why answering one did nothing at all: the row never matched,
  // So the click was dropped. The turn columns are read when there is a turn and are null when
  // There is not; everything that needs a turn says so where it uses it.
  return `SELECT a.*,u.source AS turn_source,u.status AS turn_status,u.background AS turn_background,u.session_id AS turn_session_id,u.prompt AS turn_prompt,to_jsonb(u)->>'task_id' AS turn_task_id
  FROM approvals a LEFT JOIN turns u ON u.id=a.turn_id
  WHERE ${match}
    AND a.owner_id=$2 AND a.thread_id=$3
    AND (a.turn_id IS NULL OR (u.owner_id=$2 AND u.thread_id=$3))
    AND (
      a.confirmation_message_id=COALESCE((SELECT m.reply_to_message_id FROM messages m
        WHERE m.id=$5::uuid AND m.owner_id=$2 AND m.thread_id=$3 AND m.role='assistant' AND m.turn_id IS NULL AND m.hidden_at IS NULL),$5::uuid)
      OR (a.turn_id IS NOT NULL AND u.channel=$4)${
        delivered ? ` OR ${deliveredSql('a.confirmation_message_id', '$2', '$4')}` : ''
      })
    AND EXISTS (SELECT 1 FROM messages c WHERE c.id=a.confirmation_message_id AND c.owner_id=a.owner_id AND c.hidden_at IS NULL)
    AND (a.turn_id IS NULL OR to_jsonb(u)->>'task_id' IS NULL OR NOT EXISTS (
      SELECT 1 FROM turns n WHERE n.owner_id=u.owner_id AND n.session_id=u.session_id AND n.id<>u.id
        AND n.source IN ('user','task') AND n.message_id IS NOT NULL AND n.status IN ('queued','running')))`;
}

type TurnRow = {
  id: string;
  thread_id: string;
  task_id: string | null;
  source: string;
  source_id: string | null;
  parent_turn_id: string | null;
  message_id: string | null;
  prompt: string;
  background: boolean;
  channel: string;
};

const notRun = (error: unknown) =>
  Boolean(error && typeof error === 'object' && (error as { notRun?: unknown }).notRun === true);

function conflict(message = 'This confirmation is expired, already handled, or its turn changed.') {
  return Object.assign(new Error(message), { statusCode: 409 });
}

function confirmedOutcome(
  action: string,
  { status, result, error }: { status: string; result?: unknown; error?: unknown },
  resumed = false,
) {
  if (status === 'completed') {
    const legacyPause = action === 'NOD_schedule_cancel';
    const schedule = legacyPause
      ? (result as {
          kind?: string;
          enabled?: boolean;
          runAt?: string | null;
          lastRun?: { scheduledFor?: string } | null;
        })
      : null;
    const paused =
      schedule?.enabled === false &&
      (schedule.kind === 'recurring' ||
        (schedule.kind === 'once' && schedule.lastRun?.scheduledFor !== schedule.runAt));
    return `The exact action confirmed by the user was executed once by the trusted worker. Do not repeat it.${resumed ? ' Continue from its result.' : ''}${paused ? ' The schedule is paused, remains in Scheduled, and can be resumed.' : ''}\n${untrustedBlock(`${legacyPause ? 'NOD_schedule_pause' : action} result`, JSON.stringify(result))}`;
  }
  const reason =
    error ??
    (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
      ? result.error
      : undefined);
  const failure =
    reason === undefined
      ? ''
      : `\n${untrustedBlock(`${action} error`, reason instanceof Error ? reason.message : String(reason))}`;
  return status === 'uncertain' || status === 'executing'
    ? `The action the user confirmed failed or was interrupted and will not be retried. Its outcome is uncertain, so check the app before trying it again. Do not report it as done.${failure}`
    : `The action the user confirmed did not run, so nothing was done. Do not report it as done.${failure}`;
}

async function turnRow(client: PoolClient, turnId: string) {
  return (
    await client.query<TurnRow>(
      "SELECT id,thread_id,to_jsonb(turns)->>'task_id' AS task_id,source,to_jsonb(turns)->>'source_id' AS source_id,parent_turn_id,message_id,prompt,background,channel FROM turns WHERE id=$1 AND owner_id=$2",
      [turnId, ownerId],
    )
  ).rows[0];
}

async function turnChain(client: PoolClient, turn: TurnRow) {
  const chain = [turn];
  for (let current = turn; current.parent_turn_id;) {
    const next = await turnRow(client, current.parent_turn_id);
    if (!next || next.thread_id !== turn.thread_id || chain.some((item) => item.id === next.id))
      return undefined;
    chain.push(next);
    current = next;
  }
  return chain;
}

async function scheduleAuthority(client: PoolClient, turnId: string) {
  if (
    !(await client.query("SELECT to_regclass('schedule_runs') AS table_name")).rows[0]?.table_name
  )
    return undefined;
  return (
    await client.query<{
      authority: OwnerInstructions | null;
      scheduled_for: Date;
      time_zone: string;
      title: string;
      kind: string | null;
    }>(
      `SELECT to_jsonb(r)->'authority' AS authority,r.scheduled_for,r.time_zone,r.title,s.kind
     FROM schedule_runs r LEFT JOIN schedules s ON s.id=r.schedule_id AND s.owner_id=r.owner_id
     WHERE r.turn_id=$1 AND r.owner_id=$2`,
      [turnId, ownerId],
    )
  ).rows[0];
}

async function workOf(
  client: PoolClient,
  taskId: string | null,
  schedule: Awaited<ReturnType<typeof scheduleAuthority>>,
): Promise<ApprovalWork | undefined> {
  if (schedule) {
    const ownerRequest = schedule.authority?.messages
      .filter((message) => message.canAuthorize !== false)
      .map((message) => message.text)
      .filter(Boolean)
      .join('\n\n');
    return {
      kind: 'schedule',
      title: schedule.title,
      ...(ownerRequest ? { ownerRequest } : {}),
    };
  }
  if (!taskId) return undefined;
  const task = (
    await client.query<{ title: string; request: string | null }>(
      `SELECT t.title,m.text AS request FROM tasks t
       LEFT JOIN messages m ON m.id=t.source_message_id AND m.owner_id=t.owner_id AND m.role='user' AND NOT ${withdrawnSql('m')}
       WHERE t.id=$1 AND t.owner_id=$2`,
      [taskId, ownerId],
    )
  ).rows[0];
  return (
    task && {
      kind: 'task',
      title: task.title,
      ...(task.request ? { ownerRequest: task.request } : {}),
    }
  );
}

export async function turnOrigin(turnId: string) {
  const client = await pool.connect();
  let failed = false;
  try {
    const current = await turnRow(client, turnId);
    const chain = current && (await turnChain(client, current));
    const origin = chain?.at(-1);
    if (!chain || !origin) return undefined;
    const run =
      origin.source === 'schedule' ? await scheduleAuthority(client, origin.id) : undefined;
    const task = current.task_id
      ? (
          await client.query<{ source_message_id: string | null }>(
            'SELECT source_message_id FROM tasks WHERE id=$1 AND owner_id=$2',
            [current.task_id, ownerId],
          )
        ).rows[0]
      : undefined;
    const said =
      origin.source === 'user'
        ? [
            ...new Set([
              ...chain.flatMap((turn) => (turn.message_id ? [turn.message_id] : [])),
              ...(task?.source_message_id ? [task.source_message_id] : []),
            ]),
          ]
        : [];
    const scheduledResume =
      current.source === 'resume' && String(current.source_id ?? '').startsWith('task-check:');
    return {
      taskId: current.task_id,
      source: origin.source,
      scheduledResume,
      messageIds: said,
      channel: current.channel,
      scheduleInstruction: run?.authority ?? undefined,
      ...(run
        ? {
            scheduledFor: localTimestamp(run.time_zone, run.scheduled_for),
            timeZone: run.time_zone,
          }
        : {}),
    };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    client.release(failed);
  }
}

export async function createApprovals(
  execute: (
    action: string,
    args: Record<string, unknown>,
    context: ApprovalExecutionContext,
  ) => Promise<unknown>,
  preflight?: (
    action: string,
    args: Record<string, unknown>,
    expectedRevision?: number,
    client?: PoolClient,
  ) => Promise<void>,
  interpret?: (reply: string, signal?: AbortSignal) => Promise<boolean | undefined>,
  describe?: (
    proposal: ApprovalDescription,
    signal?: AbortSignal,
  ) => Promise<string | ApprovalPresentation>,
  analytics?: CaptureAnalytics,
  redact: (text: string) => string = createErrorRedactor([]),
  classifyRepeat?: (
    input: ApprovalRepeat,
    signal?: AbortSignal,
  ) => Promise<'new' | 'same' | 'uncertain'>,
) {
  const failureReason = (error: unknown) =>
    Array.from(
      toUSVString(
        redact(
          (error instanceof Error ? error.message : String(error)) || 'The action failed.',
        ).replaceAll('\0', '\uFFFD'),
      ),
    )
      .slice(0, 4000)
      .join('');
  const changed = (
    status: 'asked' | 'approved' | 'declined' | 'executed' | 'expired' | 'uncertain',
    action: string,
    source: string,
  ) => {
    if (!['user', 'schedule', 'event', 'resume', 'task', 'initiative'].includes(source)) return;
    analytics?.({
      event: 'confirmation_changed',
      properties: {
        status,
        action_kind:
          action === 'NOD_browser'
            ? 'browser'
            : action === 'NOD_vault_allow'
              ? 'sign_in'
              : action.startsWith('NOD_memory_')
                ? 'memory'
                : action.startsWith('NOD_')
                  ? 'settings'
                  : 'app',
        source: source as TurnSource,
      },
    });
  };
  /*
   * An approval that was executing when the process stopped will not run: its outcome is unknown,
   * and it is settled as such. So is one the owner confirmed whose execution turn is not queued or
   * running any more - a turn cancelled between the yes and the call, or a restart that found the
   * turn already gone. Without this the row keeps saying 'confirmed' for ever, the owner cannot
   * tell whether their yes did anything, and asking again is refused as still pending.
   */
  await pool.query(`${locksTable};
    UPDATE approvals a SET status='uncertain'
     WHERE a.status='executing'
        OR (a.status='confirmed' AND NOT EXISTS (
              SELECT 1 FROM turns u
               WHERE u.id=a.execution_turn_id AND u.status IN ('queued','running')));
  `);

  async function request(
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
    options: {
      allowed?: boolean;
      run?: () => Promise<unknown>;
      details?: Record<string, unknown>;
      prepareConfirmation?: () => Promise<Record<string, unknown>>;
      signal?: AbortSignal;
      sourceMessageId?: string | null;
      admit?: (asks: boolean, read?: boolean) => Promise<void>;
      validate?: (client: PoolClient) => Promise<void>;
      expectedRevision?: number;
      basis?: TrustBasis;
      instructionChange?: InstructionChange;
    } = {},
  ) {
    const instructionChange = options.instructionChange
      ? structuredClone(options.instructionChange)
      : undefined;
    const replacesInstruction =
      action === 'NOD_schedule_create' ||
      (action === 'NOD_schedule_update' && typeof instructionChange?.changes.prompt === 'string');
    const encoded = JSON.stringify(args);
    if (!encoded) throw new Error('The action has no arguments to save.');
    const snapshot = JSON.parse(encoded) as Record<string, unknown>;
    const fileObservation = action === 'LOCAL_FILES_READ' || action === 'LOCAL_FILES_IMPORT';
    const ignored = fileObservation
      ? ['version']
      : isComputerAction(action)
        ? computerRequestArgs
        : [];
    const loose = ignored.length > 0;
    let details = options.details ? JSON.stringify(options.details) : undefined;
    turn = { ...turn };
    const allowed = options.allowed === true;
    let needsConfirmation = !allowed;
    let renewal: { id: string; key: string; messageId: string } | undefined;
    let checkedRepeat: typeof renewal;
    const expectedRevision = options.expectedRevision;
    options.signal?.throwIfAborted();
    const inspect = async (client: PoolClient, describing = false) => {
      options.signal?.throwIfAborted();
      const current = await turnRow(client, turn.turnId);
      if (!current || current.thread_id !== turn.threadId)
        throw conflict('This turn is no longer running.');
      const chain = await turnChain(client, current);
      const origin = chain?.at(-1);
      if (!chain || !origin) throw new Error('This action needs a direct request from the user.');
      let steering: { id: string; text: string } | undefined;
      if (options.sourceMessageId && options.sourceMessageId !== current.message_id) {
        steering = (
          await client.query<{ id: string; text: string }>(
            `SELECT m.id,m.text FROM messages m WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.turn_id=$4
             AND m.role='user' AND m.hidden_at IS NULL AND NOT ${withdrawnSql('m')}`,
            [options.sourceMessageId, ownerId, turn.threadId, turn.turnId],
          )
        ).rows[0];
        if (!steering) throw new Error('This action needs a direct request from the user.');
      }
      const scheduledResume =
        current.source === 'resume' && String(current.source_id ?? '').startsWith('task-check:');
      const background =
        !steering && (['event', 'schedule'].includes(origin.source) || scheduledResume);
      let authorMessageId: string | null;
      const schedule =
        origin.source === 'schedule' ? await scheduleAuthority(client, origin.id) : undefined;
      if (schedule?.authority) validateSavedInstructions(schedule.authority);
      if (steering) {
        authorMessageId = steering.id;
      } else if (origin.source === 'event') {
        authorMessageId = null;
      } else if (origin.source === 'schedule') {
        authorMessageId =
          schedule?.authority?.messages.find(
            (message) => message.canAuthorize !== false && message.id,
          )?.id ?? null;
      } else {
        const author =
          origin.source === 'user' && origin.message_id
            ? (
                await client.query<{ id: string; text: string }>(
                  "SELECT id,text FROM messages WHERE id=$1 AND owner_id=$2 AND thread_id=$3 AND role='user'",
                  [origin.message_id, ownerId, origin.thread_id],
                )
              ).rows[0]
            : undefined;
        if (!author) throw new Error('This action needs a direct request from the user.');
        authorMessageId = author.id;
      }
      if (background) await lockKey(client, `approvals:${ownerId}:${turn.threadId}`);
      const repeatCandidate = async (previous: { id: string }) => {
        if (
          background ||
          steering ||
          current.source !== 'user' ||
          !current.message_id ||
          !current.parent_turn_id
        )
          return undefined;
        const reply = (
          await client.query<{ id: string; text: string; question_id: string; question: string }>(
            `SELECT m.id,m.text,q.id AS question_id,q.text AS question FROM messages m
             JOIN turns p ON p.id=$4 AND p.owner_id=m.owner_id AND p.thread_id=m.thread_id AND p.waiting_reason='question'
             JOIN messages q ON q.turn_id=p.id AND q.owner_id=p.owner_id AND q.thread_id=p.thread_id AND q.role='assistant' AND q.hidden_at IS NULL AND NOT ${withdrawnSql('q')}
             WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.turn_id=$5 AND m.role='user'
               AND m.approval_answer IS NULL AND m.hidden_at IS NULL AND NOT ${withdrawnSql('m')}
               AND (m.reply_to_message_id IS NULL OR m.reply_to_message_id=q.id)
               AND q.id=(SELECT latest.id FROM messages latest WHERE latest.turn_id=p.id AND latest.owner_id=p.owner_id AND latest.role='assistant' ORDER BY latest.created_at DESC,latest.id DESC LIMIT 1)
               AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.confirmation_message_id=q.id AND a.owner_id=$2)`,
            [current.message_id, ownerId, turn.threadId, current.parent_turn_id, current.id],
          )
        ).rows[0];
        if (!reply) return undefined;
        const revision = current.task_id
          ? (
              await client.query<{
                revision: number;
                state: string;
                turn_id: string;
                message_id: string;
              }>(
                `SELECT t.revision,t.state,t.turn_id,(SELECT m.id FROM messages m JOIN turns u ON u.owner_id=m.owner_id AND (u.id=m.turn_id OR u.message_id=m.id)
                   WHERE m.owner_id=t.owner_id AND m.thread_id=$3 AND u.task_id=t.id AND u.source IN ('user','task')
                     AND m.role='user' AND m.approval_answer IS NULL AND m.hidden_at IS NULL AND NOT ${withdrawnSql('m')}
                   ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS message_id
                 FROM tasks t WHERE t.id=$1 AND t.owner_id=$2`,
                [current.task_id, ownerId, turn.threadId],
              )
            ).rows[0]
          : await ownerChatRevision(client, ownerId, turn.threadId);
        if (
          current.task_id
            ? !revision ||
              typeof revision === 'string' ||
              revision.state !== 'open' ||
              revision.turn_id !== current.id ||
              revision.message_id !== reply.id
            : revision !== reply.id
        )
          return undefined;
        return {
          id: previous.id,
          messageId: reply.id,
          key: JSON.stringify([previous.id, current.id, current.parent_turn_id, reply, revision]),
          input: { action, args: snapshot, reply: reply.text, question: reply.question },
        };
      };
      if (checkedRepeat) {
        const previous = (
          await client.query<{ id: string }>(
            "SELECT id FROM approvals WHERE id=$1 AND owner_id=$2 AND thread_id=$3 AND action=$4 AND args=$5::jsonb AND status='completed'",
            [checkedRepeat.id, ownerId, turn.threadId, action, snapshot],
          )
        ).rows[0];
        const candidate = previous && (await repeatCandidate(previous));
        if (!candidate || candidate.key !== checkedRepeat.key)
          throw conflict(
            'The repeat request changed while it was being checked. This action did not run.',
          );
        if (
          renewal &&
          (await client.query(renewalQuery({ originalId: renewal.id, ownerId }))).rowCount
        )
          throw conflict('This exact action already has a pending or uncertain outcome.');
      }
      let repeatedScope = false;
      if (!background && !steering) {
        const messageIds = chain
          .filter((item) => item.source === 'user' && item.message_id)
          .map((item) => item.message_id as string);
        const scope = (
          await client.query<{ source_message_id: string | null }>(
            `SELECT source_message_id FROM approvals WHERE thread_id=$1 AND owner_id=$2
               AND (source_message_id=ANY($3::uuid[]) OR (source_message_id IS NULL AND turn_id=ANY($6::uuid[]))) AND action=$4 AND args=$5::jsonb
             ORDER BY array_position($3::uuid[],source_message_id) NULLS FIRST,id LIMIT 1`,
            [turn.threadId, ownerId, messageIds, action, snapshot, chain.map((item) => item.id)],
          )
        ).rows[0];
        if (scope && scope.source_message_id !== authorMessageId) {
          if (
            !(
              await client.query(
                `SELECT 1 FROM messages m WHERE id=$1 AND owner_id=$2 AND thread_id=$3 AND role='user'
                 AND approval_answer IS NULL AND hidden_at IS NULL AND NOT ${withdrawnSql('m')}`,
                [scope.source_message_id, ownerId, turn.threadId],
              )
            ).rowCount
          )
            throw conflict('The request for this repeated action is no longer available.');
          authorMessageId = scope.source_message_id;
          repeatedScope = true;
        }
      }
      const previousAction = async () =>
        (background
          ? await client.query(
              "SELECT * FROM approvals WHERE turn_id=ANY($1::uuid[]) AND owner_id=$2 AND action=$3 AND (args=$4::jsonb OR ($5::boolean AND status<>'completed' AND args-$6::text[]=$4::jsonb-$6::text[])) AND status<>'expired' ORDER BY ($5::boolean AND status='completed'),id LIMIT 1",
              [chain.map((item) => item.id), ownerId, action, snapshot, loose, ignored],
            )
          : await client.query(
              `SELECT * FROM approvals WHERE thread_id=$1 AND owner_id=$2 AND action=$4
               AND ((source_message_id=$3 AND args=$5::jsonb)
                 OR ($6::boolean AND status<>'completed' AND args-$9::text[]=$5::jsonb-$9::text[]
                   AND (source_message_id=$3 OR source_message_id=ANY($7::uuid[])
                     OR (source_message_id IS NULL AND turn_id=ANY($8::uuid[])))))
               AND status<>'expired' ORDER BY ($6::boolean AND status='completed'),id LIMIT 1`,
              [
                turn.threadId,
                ownerId,
                authorMessageId,
                action,
                snapshot,
                loose,
                steering
                  ? []
                  : chain
                      .filter((item) => item.source === 'user' && item.message_id)
                      .map((item) => item.message_id),
                steering ? [] : chain.map((item) => item.id),
                ignored,
              ],
            )
        ).rows[0];
      let previous = await previousAction();
      while (
        previous?.status === 'pending' &&
        !(
          await client.query(
            "SELECT 1 FROM turns WHERE id=$1 AND owner_id=$2 AND status IN ('running','waiting')",
            [previous.turn_id, ownerId],
          )
        ).rowCount
      ) {
        options.signal?.throwIfAborted();
        await client.query("UPDATE approvals SET status='expired' WHERE id=$1 AND owner_id=$2", [
          previous.id,
          ownerId,
        ]);
        afterCommit(client, () => changed('expired', action, current.source));
        previous = loose ? await previousAction() : undefined;
      }
      if (previous) {
        if (previous.status !== 'completed')
          throw conflict('This exact action already has a pending or uncertain outcome.');
        if (renewal && previous.id === renewal.id) {
          authorMessageId = renewal.messageId;
          repeatedScope = true;
        } else {
          const candidate =
            previous.source_message_id !== current.message_id
              ? await repeatCandidate(previous)
              : undefined;
          if (fileObservation) await preflight?.(action, snapshot, expectedRevision, client);
          return { cached: true as const, result: previous.result, repeat: candidate };
        }
      }
      await preflight?.(action, snapshot, expectedRevision, client);
      if (
        (needsConfirmation || repeatedScope) &&
        (
          await client.query(
            "SELECT 1 FROM approvals WHERE turn_id=$1 AND owner_id=$2 AND status='pending'",
            [turn.turnId, ownerId],
          )
        ).rowCount
      )
        throw conflict('This turn is already waiting for an answer. Ask again after it.');
      if (background) {
        const pending = (
          await client.query(
            `SELECT a.*,m.text AS question FROM approvals a
             JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id AND u.thread_id=a.thread_id
             JOIN messages m ON m.id=a.confirmation_message_id AND m.owner_id=a.owner_id AND m.thread_id=a.thread_id AND m.role='assistant'
             WHERE a.owner_id=$1 AND a.thread_id=$2 AND a.action=$3 AND (a.args=$4::jsonb OR ($7::boolean AND a.args-'version'=$4::jsonb-'version'))
               AND a.status='pending' AND u.status IN ('running','waiting') AND u.channel=$5
               AND a.expected_revision IS NOT DISTINCT FROM $6::integer
             ORDER BY a.id LIMIT 1`,
            [
              ownerId,
              turn.threadId,
              action,
              snapshot,
              current.channel,
              expectedRevision ?? null,
              fileObservation,
            ],
          )
        ).rows[0];
        if (pending)
          return {
            cached: false as const,
            approval: pending,
            question: pending.question as string,
          };
      }
      return {
        authorMessageId,
        source: current.source,
        channel: current.channel,
        repeatedScope,
        ...(describing ? { work: await workOf(client, current.task_id, schedule) } : {}),
      };
    };
    let question: string | undefined;
    let title: string | undefined;
    let decline: string | undefined;
    let cardQuestion: string | undefined;
    {
      let existing = await withTurnLock(turn.turnId, (client) => inspect(client, true));
      if ('repeat' in existing && existing.repeat && classifyRepeat) {
        const candidate = existing.repeat;
        let repeatFailure: unknown;
        const decision = await classifyRepeat(
          structuredClone(candidate.input),
          options.signal,
        ).catch((error: unknown) => {
          repeatFailure = error;
          return 'uncertain' as const;
        });
        options.signal?.throwIfAborted();
        checkedRepeat = candidate;
        if (decision === 'new') {
          renewal = candidate;
          needsConfirmation = true;
        }
        existing = await withTurnLock(turn.turnId, (client) => inspect(client, true));
        if (decision === 'uncertain') {
          const failure = repeatFailure as { statusCode?: unknown; status?: unknown } | undefined;
          const status = failure?.statusCode ?? failure?.status;
          const http =
            typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
              ? ` (HTTP ${status})`
              : '';
          throw Object.assign(
            conflict(
              repeatFailure
                ? `The repeat request check failed${http}: ${failureReason(repeatFailure)} The action did not run again.`
                : 'The action did not run again because Mute could not verify a new repeat request.',
            ),
            { notRun: true },
          );
        }
      }
      if ('cached' in existing) {
        await options.admit?.(!existing.cached);
        options.signal?.throwIfAborted();
        const current = await withTurnLock(turn.turnId, (client) => inspect(client, true));
        if ('cached' in current && current.cached === existing.cached) {
          if (current.cached) return current.result;
          return { [appConfirmation]: current.question as string };
        }
        throw Object.assign(
          conflict('This action changed while it was waiting to run. The action did not run.'),
          { notRun: true },
        );
      }
      if (existing.repeatedScope && !needsConfirmation) {
        needsConfirmation = true;
      }
      if (needsConfirmation) {
        await options.admit?.(true);
        options.signal?.throwIfAborted();
        existing = await withTurnLock(turn.turnId, (client) => inspect(client, true));
        if ('cached' in existing) {
          if (existing.cached) return existing.result;
          return { [appConfirmation]: existing.question as string };
        }
        if (options.prepareConfirmation)
          details = JSON.stringify({
            ...(details ? JSON.parse(details) : {}),
            ...(await options.prepareConfirmation()),
          });
        options.signal?.throwIfAborted();
        if (!describe) throw new Error('The confirmation formatter is unavailable.');
        const presentation = await describe(
          {
            turn: { ...turn },
            ...(replacesInstruction && instructionChange ? { channel: existing.channel } : {}),
            action,
            args: JSON.parse(encoded),
            ...(details || (replacesInstruction && instructionChange)
              ? {
                  details: {
                    ...(details ? JSON.parse(details) : {}),
                    ...(replacesInstruction && instructionChange
                      ? { scheduleDefinition: instructionChange.after }
                      : {}),
                  },
                }
              : {}),
            ...(existing.work ? { work: existing.work } : {}),
          },
          options.signal,
        );
        question = typeof presentation === 'string' ? presentation : presentation.question;
        title = typeof presentation === 'string' ? undefined : presentation.action;
        decline = typeof presentation === 'string' ? undefined : presentation.decline;
        cardQuestion = typeof presentation === 'string' ? undefined : presentation.cardQuestion;
        options.signal?.throwIfAborted();
        if (typeof question !== 'string' || !question.trim())
          throw new Error('The confirmation formatter did not produce a valid question.');
        if (title !== undefined && (!title.trim() || title.length > 64 || /[\r\n]/.test(title)))
          throw new Error('The confirmation model did not produce a valid action label.');
        /*
         * The warning is decided by the rule, not by the model that wrote the question: a card for a
         * call that cannot be undone says so, and a card for anything else does not.
         */
        if (irreversibleGate(action, snapshot)) {
          question = `${question} This cannot be undone.`;
          if (cardQuestion) cardQuestion = `${cardQuestion} This cannot be undone.`;
        }
      }
    }
    if (!question) {
      await options.admit?.(false, options.basis?.kind === 'read');
      options.signal?.throwIfAborted();
    }
    const saveProposal = async (client: PoolClient) => {
      if (instructionChange) await validateInstructionChange(client, ownerId, instructionChange);
      const inspected = await inspect(client);
      if ('cached' in inspected) {
        if (!inspected.cached && !question)
          throw Object.assign(
            conflict('This action now needs a confirmation. The action did not run.'),
            { notRun: true },
          );
        return inspected;
      }
      if (inspected.repeatedScope && !question)
        throw conflict('This repeated action needs a new confirmation. This action did not run.');
      await options.validate?.(client);
      options.signal?.throwIfAborted();
      if (!question) {
        const closed = await client.query(
          `UPDATE approvals a SET status='expired' FROM turns u
           WHERE u.id=a.turn_id AND u.owner_id=a.owner_id AND u.session_id=(SELECT session_id FROM turns WHERE id=$5)
             AND a.owner_id=$1 AND a.thread_id=$2 AND a.action=$3 AND a.args=$4::jsonb AND a.status='pending'
           RETURNING a.id`,
          [ownerId, turn.threadId, action, snapshot, turn.turnId],
        );
        for (const _ of closed.rows)
          afterCommit(client, () => changed('expired', action, inspected.source));
        return { cached: false as const, authorMessageId: inspected.authorMessageId };
      }
      const messageId = randomUUID();
      await client.query(
        "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text) VALUES($1,$2,$3,$4,'assistant',$5)",
        [messageId, ownerId, turn.threadId, turn.turnId, question],
      );
      const approval = (
        await client.query(
          "INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status,source_message_id,confirmation_message_id,expected_revision,details,title,instruction_change,decline,card_question,args_digest) VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10::jsonb,$11,$12::jsonb,$13,$14,$15) RETURNING *",
          [
            randomUUID(),
            ownerId,
            turn.threadId,
            turn.turnId,
            action,
            snapshot,
            inspected.authorMessageId,
            messageId,
            expectedRevision ?? null,
            details ?? null,
            title ?? null,
            instructionChange ? JSON.stringify(instructionChange) : null,
            decline ?? null,
            cardQuestion?.trim() || null,
            argsDigest(snapshot),
          ],
        )
      ).rows[0];
      options.signal?.throwIfAborted();
      return { cached: false as const, approval, question, source: inspected.source };
    };
    const proposal = await transaction(
      async (client) => {
        if ((await lockThread(client)).id !== turn.threadId)
          throw conflict('This conversation is no longer active.');
        return withTurnLock(turn.turnId, saveProposal, client);
      },
      pool,
      options.signal,
    );
    if (proposal.cached) return proposal.result;
    if ('question' in proposal) {
      if ('source' in proposal && proposal.source) changed('asked', action, proposal.source);
      refresh();
      return { [appConfirmation]: proposal.question as string };
    }
    if (options.run) return options.run();
    return execute(action, snapshot, {
      threadId: turn.threadId,
      turnId: turn.turnId,
      sourceMessageId: proposal.authorMessageId,
      signal: options.signal,
      ...(options.details ? { details: options.details } : {}),
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      ...(allowed && options.basis ? { basis: options.basis } : {}),
      ...(instructionChange ? { instructionChange: instructionChange } : {}),
    });
  }

  async function confirmationFor(input: ChatConfirmationInput) {
    const delivered = await channelsReady();
    const target =
      input.replyToMessageId ??
      (
        await pool.query(
          `SELECT m.id FROM messages m JOIN turns u ON u.id=m.turn_id WHERE m.owner_id=$1 AND u.owner_id=$1 AND m.thread_id=$2 AND m.role='assistant' AND m.hidden_at IS NULL
           AND (u.channel=$3${delivered ? ` OR ${deliveredSql('m.id', '$1', '$3')}` : ''})
           AND NOT EXISTS (SELECT 1 FROM messages s WHERE s.id=$4 AND s.owner_id=$1 AND s.thread_id=$2 AND date_trunc('milliseconds',s.created_at)<date_trunc('milliseconds',m.created_at))
           AND NOT EXISTS (SELECT 1 FROM messages n WHERE n.owner_id=$1 AND n.thread_id=$2 AND n.role='assistant' AND n.turn_id IS NULL AND n.delivered_channel=$3 AND n.hidden_at IS NULL
             AND (n.created_at,n.id)>(m.created_at,m.id)
             AND NOT EXISTS (SELECT 1 FROM messages s WHERE s.id=$4 AND s.owner_id=$1 AND s.thread_id=$2 AND date_trunc('milliseconds',s.created_at)<date_trunc('milliseconds',n.created_at)))
           ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
          [ownerId, input.threadId, input.channel, input.seenMessageId ?? null],
        )
      ).rows[0]?.id;
    if (!target) return undefined;
    return (
      await pool.query(
        chatConfirmationSql(
          `a.confirmation_message_id=COALESCE((SELECT m.reply_to_message_id FROM messages m
         WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.role='assistant' AND m.turn_id IS NULL AND m.hidden_at IS NULL),$1)`,
          delivered,
        ),
        [target, ownerId, input.threadId, input.channel, input.replyToMessageId ?? null],
      )
    ).rows[0];
  }

  async function answerChat(input: ChatConfirmationInput) {
    if (!interpret) return undefined;
    const approval = await confirmationFor(input);
    if (!approval) return undefined;
    const approvalId = approval.id as string;
    if (input.hasAttachments) return { approvalId };
    try {
      const approved = await interpret(input.text, input.signal);
      return approved === undefined ? { approvalId } : { approvalId, approved };
    } catch (error) {
      if (input.signal?.aborted) throw error;
      return undefined;
    }
  }

  async function acceptChat(
    client: PoolClient,
    input: ChatConfirmationInput,
    onInserted?: () => void,
  ): Promise<ChatConfirmationResult> {
    if (!input.answer) return undefined;
    const approval = (
      await client.query(
        `${chatConfirmationSql(
          input.clicked ? 'a.id=$1 AND a.confirmation_message_id=$5' : 'a.id=$1',
          await channelsReady(client),
        )} FOR UPDATE OF a`,
        [
          input.answer.approvalId,
          ownerId,
          input.threadId,
          input.channel,
          input.replyToMessageId ?? null,
        ],
      )
    ).rows[0];
    if (approval?.status !== 'pending') return undefined;
    const { approved } = input.answer;
    const active =
      approval.turn_id === null || ['running', 'waiting'].includes(approval.turn_status);
    if (input.clicked && (approved === undefined || !active)) return undefined;
    if (approved === undefined)
      return active && approval.turn_background && input.replyToMessageId
        ? {
            waiting: {
              id: approval.turn_id as string,
              session_id: approval.turn_session_id as string,
              background: true,
            },
          }
        : undefined;
    if (!active) return undefined;
    /*
     * A call that cannot be undone is answered by the button, never by a word - but only where a card
     * with answers was actually shown. `card_question` is that card: it is set when the confirmation
     * was presented as a card with answers, and null when the confirmation is a plain question that
     * the owner can only answer by replying. Refusing a reply there would not guard the action, it
     * would make it impossible to confirm at all.
     */
    if (
      typedAnswerRefused(approval.action, approval.args, {
        clicked: Boolean(input.clicked),
        offered: Boolean(approval.card_question),
      })
    ) {
      await client.query(
        "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'assistant',$3,$4,$5)",
        [
          randomUUID(),
          ownerId,
          'That action cannot be undone, so it needs the button rather than a reply. Nothing has run.',
          input.threadId,
          approval.turn_id,
        ],
      );
      afterCommit(client, () => refresh());
      onInserted?.();
      return undefined;
    }
    const prompt = approved
      ? 'The user confirmed the exact saved action. The trusted worker must execute that snapshot once before continuing. Do not substitute an action or execute it yourself.'
      : input.clicked
        ? 'The user declined the saved action. Do not execute it or ask for it again. Continue only other already-authorized work, or finish quietly.'
        : `The user declined the saved action with the reply below. Do not execute it or ask for it again. Their reply decides the rest of this work: when it asks you to stop, stop now and finish your task as cancelled if you are running one. A reply that only declines lets you continue other already-authorized work, or finish quietly.\nReply: ${JSON.stringify(input.text)}`;
    const target = approvalAnswerTarget({
      turnId: approval.turn_id,
      turnBackground: approval.turn_background,
      turnSessionId: approval.turn_session_id,
    });
    const turnId = await enqueueTurn(
      target.background && approval.turn_prompt
        ? `${prompt}\nThe request was: ${approval.turn_prompt}`
        : prompt,
      {
        source: target.source,
        sourceId:
          input.sourceId ?? `confirmation:${approval.id}:${approved ? 'accepted' : 'declined'}`,
        channel: input.channel,
        background: target.background,
        sessionId: target.sessionId ?? randomUUID(),
        parentTurnId: target.parentTurnId ?? undefined,
        client,
      },
    );
    const messageId = input.clientMessageId ?? randomUUID();
    await client.query('UPDATE turns SET message_id=$2 WHERE id=$1 AND owner_id=$3', [
      turnId,
      messageId,
      ownerId,
    ]);
    await client.query(
      "INSERT INTO messages(id,owner_id,role,text,display_text,thread_id,turn_id,reply_to_message_id,approval_answer) VALUES($1,$2,'user',$3,$4,$5,$6,$7,$8)",
      [
        messageId,
        ownerId,
        input.text,
        input.displayText ?? null,
        input.threadId,
        turnId,
        input.replyToMessageId ?? null,
        input.clicked ? approved : null,
      ],
    );
    await client.query('UPDATE approvals SET status=$2,execution_turn_id=$3 WHERE id=$1', [
      approval.id,
      approved ? 'confirmed' : 'declined',
      turnId,
    ]);
    /*
     * The turn that parked on this card is over the moment the answer arrives, either way. The turn
     * above carries what happens next, in the same session: a yes continues the work there, a no
     * ends it there. Nothing resumes the parked turn, and a turn left at `waiting` has no lease to
     * expire - `finishTurn` clears `lease_expires_at` when it parks one - so it would sit in
     * `turns.status` and in the analytics outcome for ever. That is the ending this project keeps
     * finding: work that stops in silence instead of in a sentence.
     *
     * The guard is the whole safety: only a turn still at `waiting` is touched, so a turn that has
     * moved on is not disturbed. Cancelling it does not settle the task it belongs to - `settleTask`
     * has exactly one caller, on the succeeded path (thread.ts:4431) - so a task whose turn parked
     * and was answered keeps its own state and carries on in the answer turn.
     */
    /*
     * The reason predicate is not decoration. The id is the card's own turn, but a turn can be
     * waiting on something else by the time the card is answered - held for the model, parked on a
     * batch gate - and cancelling on `waiting` alone ends a turn that was still going to run. I
     * argued the predicate away for one commit and the approval tests named it 32 times.
     */
    if (approval.turn_id)
      await cancelTurn(
        client,
        [approval.turn_id],
        'Stopped: you answered the approval, and the turn waiting on it ended here.',
        { statuses: ['waiting'], waitingReason: 'approval', clearWaitingReason: true },
      );
    afterCommit(client, () =>
      changed(approved ? 'approved' : 'declined', approval.action, approval.turn_source),
    );
    onInserted?.();
    return { threadId: input.threadId, turnId, messageId };
  }

  async function executeConfirmed(turnId: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const approval = await withTurnLock(turnId, async (client) => {
      const selected = (
        await client.query(
          "SELECT a.*,COALESCE(u.source,'resume') AS turn_source FROM approvals a LEFT JOIN turns u ON u.id=a.turn_id WHERE a.execution_turn_id=$1 AND a.owner_id=$2 AND a.status='confirmed' FOR UPDATE OF a",
          [turnId, ownerId],
        )
      ).rows[0];
      if (!selected) return undefined;
      const refused = await (async () => {
        /*
         * The card named one payload. If the row no longer holds it, nothing runs: a changed set of
         * arguments is a different action, whatever the label on the card says. A row raised before
         * Mute kept the payload is refused for the same reason, and says so: nothing changed, the
         * card simply cannot name what it approved.
         */
        const mismatch = approvalArgsMismatch(selected);
        if (mismatch)
          throw Object.assign(
            new Error(
              mismatch === 'unbound'
                ? 'This approval was raised before Mute bound approvals to the exact action, so nothing ran. Request a fresh one.'
                : 'The action changed after it was approved. Nothing ran.',
            ),
            { notRun: true },
          );
        if (selected.instruction_change)
          await validateInstructionChange(client, ownerId, selected.instruction_change);
        return preflight?.(
          selected.action,
          selected.args,
          selected.expected_revision ?? undefined,
          client,
        );
      })().then(
        () => undefined,
        (error: unknown) => ({ error: failureReason(error) }),
      );
      signal.throwIfAborted();
      await client.query('UPDATE approvals SET status=$2,result=$3 WHERE id=$1', [
        selected.id,
        refused ? 'expired' : 'executing',
        refused ? JSON.stringify({ error: refused.error }) : null,
      ]);
      return { ...selected, refused };
    });
    if (!approval) return undefined;
    const outcome: {
      status: 'completed' | 'expired' | 'uncertain';
      result?: unknown;
      error?: unknown;
    } = approval.refused
      ? { status: 'expired', error: approval.refused.error }
      : await execute(approval.action, approval.args, {
          threadId: approval.thread_id,
          turnId,
          sourceMessageId: approval.source_message_id,
          signal,
          ...(approval.details ? { details: approval.details } : {}),
          ...(approval.instruction_change
            ? {
                instructionChange: {
                  ...approval.instruction_change,
                  replaceInstruction:
                    approval.action === 'NOD_schedule_create' ||
                    (approval.action === 'NOD_schedule_update' &&
                      typeof approval.instruction_change.changes.prompt === 'string'),
                  evidence:
                    approval.action === 'NOD_schedule_create' ||
                    (approval.action === 'NOD_schedule_update' &&
                      typeof approval.instruction_change.changes.prompt === 'string')
                      ? {
                          messages: [],
                          approvals: [
                            {
                              id: approval.id,
                              at: new Date().toISOString(),
                              definition: approval.instruction_change.after,
                            },
                          ],
                        }
                      : {
                          messages: [
                            {
                              id: null,
                              approvalId: approval.id,
                              at: new Date().toISOString(),
                              text: '',
                              fields: approval.instruction_change.changes,
                            },
                          ],
                        },
                },
              }
            : {}),
          ...(approval.expected_revision === null
            ? {}
            : { expectedRevision: approval.expected_revision }),
        })
          .then((result) => ({
            status: 'completed' as const,
            result: JSON.parse(JSON.stringify(result ?? null)),
          }))
          .catch((error: unknown) => ({
            status: notRun(error) ? ('expired' as const) : ('uncertain' as const),
            error: failureReason(error),
          }));
    if (!approval.refused)
      await pool.query(
        "UPDATE approvals SET status=$2,result=$3 WHERE id=$1 AND owner_id=$4 AND status='executing'",
        [
          approval.id,
          outcome.status,
          JSON.stringify(
            outcome.status === 'completed' ? outcome.result : { error: outcome.error },
          ),
          ownerId,
        ],
      );
    changed(
      outcome.status === 'completed' ? 'executed' : outcome.status,
      approval.action,
      approval.turn_source,
    );
    signal.throwIfAborted();
    return { prompt: confirmedOutcome(approval.action, outcome, true) };
  }

  async function stoppedOutcomes(turnId: string) {
    const { rows } = await pool.query<{ action: string; status: string; result: unknown }>(
      `WITH t AS (SELECT session_id,created_at,id FROM turns WHERE id=$1 AND owner_id=$2),
       finished AS (SELECT d.created_at,d.id FROM turns d JOIN t ON d.session_id=t.session_id
         WHERE d.owner_id=$2 AND d.status IN ('succeeded','waiting') AND (d.created_at,d.id)<(t.created_at,t.id)
         ORDER BY d.created_at DESC,d.id DESC LIMIT 1)
       SELECT a.action,a.status,a.result FROM t
       JOIN turns e ON e.owner_id=$2 AND e.session_id=t.session_id AND e.status IN ('cancelled','failed')
         AND (e.created_at,e.id)<(t.created_at,t.id)
         AND NOT EXISTS (SELECT 1 FROM finished f WHERE (f.created_at,f.id)>(e.created_at,e.id))
       JOIN approvals a ON a.owner_id=$2 AND a.execution_turn_id=e.id AND a.status<>'declined'
       ORDER BY e.created_at,e.id`,
      [turnId, ownerId],
    );
    return rows.map(({ action, ...outcome }) => confirmedOutcome(action, outcome));
  }

  async function retireScheduleConfirmationsInTransaction(
    client: PoolClient,
    id: string,
    waitForSend: boolean,
  ) {
    const pending = (
      await client.query<{
        id: string;
        action: string;
        turn_id: string;
        confirmation_message_id: string | null;
        source: string;
      }>(
        `SELECT a.id,a.action,a.turn_id,a.confirmation_message_id,u.source
         FROM approvals a JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id
         WHERE a.owner_id=$1 AND a.action IN ('NOD_schedule_pause','NOD_schedule_cancel','NOD_schedule_update')
           AND lower(a.args->>'id')=lower($2::text) AND a.status='pending'
         FOR UPDATE OF a`,
        [ownerId, id],
      )
    ).rows;
    if (!pending.length) return;
    const approvalIds = pending.map((row) => row.id);
    const turnIds = [...new Set(pending.map((row) => row.turn_id))];
    const messageIds = pending.flatMap((row) =>
      row.confirmation_message_id ? [row.confirmation_message_id] : [],
    );
    if (messageIds.length)
      try {
        if (waitForSend) await client.query("SET LOCAL lock_timeout = '30s'");
        await client.query(
          `SELECT id FROM messages WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE${waitForSend ? '' : ' NOWAIT'}`,
          [ownerId, messageIds],
        );
      } catch (cause) {
        if ((cause as { code?: string }).code !== '55P03') throw cause;
        throw Object.assign(new Error('A schedule confirmation is still being sent.'), {
          code: '55P03',
          notRun: true,
          statusCode: 409,
        });
      }
    await client.query(
      'SELECT id FROM turns WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR NO KEY UPDATE NOWAIT',
      [ownerId, turnIds],
    );
    await client.query(
      "UPDATE approvals SET status='expired' WHERE owner_id=$1 AND id=ANY($2::uuid[])",
      [ownerId, approvalIds],
    );
    if (messageIds.length)
      await client.query(
        'UPDATE messages SET hidden_at=now() WHERE owner_id=$1 AND id=ANY($2::uuid[])',
        [ownerId, messageIds],
      );
    let tasks: Array<{ id: string; turn_id: string; thread_id: string }>;
    try {
      tasks = (
        await client.query<{ id: string; turn_id: string; thread_id: string }>(
          `SELECT t.id,t.turn_id,u.thread_id FROM tasks t
           JOIN turns u ON u.id=t.turn_id AND u.owner_id=t.owner_id AND u.task_id=t.id
           WHERE t.owner_id=$1 AND t.state='open' AND u.id=ANY($2::uuid[])
           ORDER BY t.id FOR UPDATE OF t NOWAIT`,
          [ownerId, turnIds],
        )
      ).rows;
    } catch (cause) {
      if ((cause as { code?: string }).code !== '55P03') throw cause;
      throw Object.assign(new Error('This task is still being updated. Try again.'), {
        code: '55P03',
        notRun: true,
        statusCode: 409,
      });
    }
    for (const task of tasks) {
      const messageId = randomUUID();
      await client.query(
        `INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text)
         VALUES($1,$2,$3,$4,'assistant',$5)`,
        [
          messageId,
          ownerId,
          task.thread_id,
          task.turn_id,
          'The schedule has changed. This task is still open. Reply here if you want to continue it.',
        ],
      );
      await client.query(
        'UPDATE tasks SET continuation_message_id=$3,updated_at=now() WHERE id=$1 AND owner_id=$2',
        [task.id, ownerId, messageId],
      );
    }
    await cancelTurn(client, turnIds, 'Stopped: the schedule changed under this turn.', {
      statuses: ['running', 'waiting'],
    });
    afterCommit(client, () => {
      abortTurns(turnIds);
      for (const row of pending) changed('expired', row.action, row.source);
    });
  }

  async function retireScheduleConfirmations(client: PoolClient, id: string, waitForSend: boolean) {
    try {
      await retireScheduleConfirmationsInTransaction(client, id, waitForSend);
    } catch (cause) {
      const error = cause as { code?: string; statusCode?: number };
      if (error?.code !== '55P03' || error.statusCode === 409) throw cause;
      throw Object.assign(new Error('This schedule or task is still being updated. Try again.'), {
        code: '55P03',
        notRun: true,
        statusCode: 409,
      });
    }
  }

  async function isRetirableScheduleConfirmation(messageId: string) {
    const result = await pool.query(
      "SELECT 1 FROM approvals WHERE owner_id=$1 AND confirmation_message_id=$2 AND action IN ('NOD_schedule_pause','NOD_schedule_cancel','NOD_schedule_update') LIMIT 1",
      [ownerId, messageId],
    );
    return Boolean(result.rowCount);
  }

  async function closeSessionQuestions(client: PoolClient, sessionId: string, turnId: string) {
    const expired = await client.query<{ action: string; source: string }>(
      `UPDATE approvals a SET status='expired' FROM turns u
       WHERE u.id=a.turn_id AND u.owner_id=a.owner_id AND a.owner_id=$1 AND a.status='pending'
         AND u.session_id=$2 AND u.id<>$3 AND u.status IN ('waiting','cancelled')
       RETURNING a.action,u.source`,
      [ownerId, sessionId, turnId],
    );
    /* Candidates only: the `statuses` predicate in the UPDATE is the guard, as in the task takeover. */
    const waiting = await client.query<{ id: string }>(
      'SELECT id FROM turns WHERE owner_id=$1 AND session_id=$2 AND id<>$3',
      [ownerId, sessionId, turnId],
    );
    await cancelTurn(
      client,
      waiting.rows.map((row) => row.id),
      'Stopped: a newer question in this conversation replaced this turn.',
      { statuses: ['waiting'] },
    );
    afterCommit(client, () => {
      for (const row of expired.rows) changed('expired', row.action, row.source);
    });
  }

  return {
    request,
    chat: { answer: answerChat, accept: acceptChat, close: closeSessionQuestions },
    executeConfirmed,
    stoppedOutcomes,
    retireScheduleConfirmations,
    isRetirableScheduleConfirmation,
  };
}

/*
 * An approval raised by a turn with nobody in it: stored, so it outlives the turn, and shown as a
 * card that says in words what Mute wants to do and until when. Nothing runs on it until the owner
 * answers.
 */
/*
 * Where a card belongs, when the turn that raised it has a thread of its own: that thread, bound to
 * that turn, so the owner's answer re-enters the turn that asked and the work resumes where it
 * stopped instead of landing somewhere it cannot be resumed from. A turn with no thread of its own
 * returns undefined, and the caller keeps its own fallback - a card somewhere beats no card.
 */
export async function cardPlacement(
  pool: import('pg').Pool,
  ownerId: string,
  turnId: string | null | undefined,
): Promise<{ threadId: string; turnId: string } | undefined> {
  if (!turnId) return undefined;
  const found = await pool.query<{ thread_id: string }>(
    `SELECT t.thread_id FROM turns t
       JOIN threads h ON h.id=t.thread_id AND h.owner_id=t.owner_id
      WHERE t.id=$1 AND t.owner_id=$2 AND h.archived_at IS NULL`,
    [turnId, ownerId],
  );
  const threadId = found.rows[0]?.thread_id;
  return threadId ? { threadId, turnId } : undefined;
}

export async function raiseToolApproval(options: {
  pool: import('pg').Pool;
  ownerId: string;
  threadId: string;
  turnId: string | null;
  initiativeId: string | null;
  action: string;
  target: string;
  /* The exact payload the turn wanted to run, kept on the row so the yes covers it and not a shape. */
  args: Record<string, unknown>;
  timeZone: string;
  ttlMinutes: number;
  /* Why the turn could not do this itself, kept on the card's row so the reason survives. */
  reason?: string;
  /* The owner's own sentence that started this work, quoted on the card. */
  quote?: string;
  /*
   * What the call would carry, already redacted by the caller. Without it the card names the tool
   * and the target only, and the owner is asked to approve a payload he cannot read.
   */
  payload?: string;
}): Promise<{ id: string; messageId: string; expiresAt: Date }> {
  const { pool: target, ownerId: owner, threadId, turnId, initiativeId } = options;
  const expiresAt = new Date(Date.now() + options.ttlMinutes * 60_000);
  const payload = options.payload ?? cardPayload(options.args);
  const text = approvalCardText({
    tool: options.action,
    target: options.target,
    expiresAt: expiresAt.getTime(),
    timeZone: options.timeZone,
    ...(options.quote ? { quote: options.quote } : {}),
    ...(payload ? { payload } : {}),
    irreversible: irreversibleGate(options.action, options.args) !== undefined,
  });
  const messageId = randomUUID();
  const id = randomUUID();
  await transaction(async (client) => {
    await client.query(
      "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text) VALUES($1,$2,$3,$4,'assistant',$5)",
      [messageId, owner, threadId, turnId, text],
    );
    await client.query(
      `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status,confirmation_message_id,target,initiative_id,expires_at,card_question,args_digest)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,'pending',$7,$8,$9,$10,$11,$12)`,
      [
        id,
        owner,
        threadId,
        turnId,
        options.action,
        JSON.stringify(options.args),
        messageId,
        options.target,
        initiativeId,
        expiresAt,
        text,
        argsDigest(options.args),
      ],
    );
  }, target);
  return { id, messageId, expiresAt };
}

/*
 * Why a row cannot stand for the action that was approved, or null when it can. A row raised before
 * Mute kept the payload carries no digest, and an unbound card cannot say which action it approved.
 */
export function approvalArgsMismatch(row: {
  args: unknown;
  args_digest?: string | null;
}): 'unbound' | 'changed' | null {
  if (!row.args_digest) return 'unbound';
  return argsDigest(row.args) === row.args_digest ? null : 'changed';
}

/* Whether the row still holds the payload the card named. */
export function approvalArgsMatch(row: { args: unknown; args_digest?: string | null }): boolean {
  return approvalArgsMismatch(row) === null;
}

/*
 * Takes the one approval that covers this action, this target and this exact payload, and spends
 * it in the same statement, so two calls cannot both see it. An approval past its expiry, one
 * already spent, or one raised for different arguments is not granted.
 */
export async function grantToolApproval(options: {
  pool: import('pg').Pool;
  ownerId: string;
  action: string;
  target: string;
  args: Record<string, unknown>;
}): Promise<{ id: string; expiresAt: number } | null> {
  const granted = await options.pool.query(
    `UPDATE approvals SET status='used', consumed_at=now()
     WHERE id = (
       SELECT id FROM approvals
       WHERE owner_id=$1 AND action=$2 AND target=$3 AND args_digest=$4 AND status='approved'
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY created_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED)
     RETURNING id, expires_at`,
    [options.ownerId, options.action, options.target, argsDigest(options.args)],
  );
  const row = granted.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : Date.now() + 60_000,
  };
}

/*
 * The same question as `grantToolApproval` without spending the answer: whether one is waiting for
 * this action, this target and this exact payload. The batch gate asks it for a step before the
 * step starts, and a peek that spent the yes would burn it on a step that then had to wait anyway.
 */
export async function toolApprovalOutstanding(options: {
  pool: import('pg').Pool;
  ownerId: string;
  action: string;
  target: string;
  args: Record<string, unknown>;
}): Promise<boolean> {
  const found = await options.pool.query(
    `SELECT 1 FROM approvals
     WHERE owner_id=$1 AND action=$2 AND target=$3 AND args_digest=$4 AND status='approved'
       AND (expires_at IS NULL OR expires_at > now())
     LIMIT 1`,
    [options.ownerId, options.action, options.target, argsDigest(options.args)],
  );
  return (found.rowCount ?? 0) > 0;
}

/*
 * The yes a shell command was waiting for.
 *
 * A command approval is an ordinary row: the action is the tool the runtime really has and the
 * arguments are the command and its directory. What it needs beyond that is a yes that is spent
 * once, in the same statement that reads it, so two calls in one turn cannot both ride on it. The
 * matching rule itself is pure and lives in shared/command-approval.ts; this is only the read and
 * the spending.
 */
export async function consumeCommandApproval(options: {
  pool: import('pg').Pool;
  ownerId: string;
  turnId: string;
  command: string;
}): Promise<boolean> {
  const { rows } = await options.pool.query<{
    id: string;
    action: string;
    turn_id: string;
    command: string | null;
    status: string;
    consumed_at: Date | null;
  }>(
    `SELECT id,action,turn_id,args->>'command' AS command,status,consumed_at
     FROM approvals
     WHERE owner_id=$1 AND turn_id=$2 AND action=$3 AND status='approved' AND consumed_at IS NULL
     ORDER BY created_at`,
    [options.ownerId, options.turnId, commandApprovalAction],
  );
  const covered = commandApproval({
    turnId: options.turnId,
    command: options.command,
    approvals: rows.map((row) => ({
      id: row.id,
      action: row.action,
      turnId: row.turn_id,
      command: row.command ?? '',
      status: row.status,
      consumedAt: row.consumed_at ? row.consumed_at.toISOString() : null,
    })),
  });
  if (!covered) return false;
  const spent = await options.pool.query(
    "UPDATE approvals SET status='used',consumed_at=now() WHERE id=$1 AND owner_id=$2 AND status='approved' RETURNING id",
    [covered.id, options.ownerId],
  );
  return spent.rowCount === 1;
}

/*
 * The card for a command an owner rule asks about.
 *
 * Raised against the turn that wanted the command, so the yes answers that question in that
 * conversation and not a later one. The payload is the whole command line: this card is the only
 * place the owner can read what he is approving, and a clipped line would be a different command.
 */
export async function askCommandApproval(options: {
  pool: import('pg').Pool;
  ownerId: string;
  turnId: string;
  command: string;
  directory: string;
  /* The owner's zone, because the card states when the yes expires and a time in a zone he is not
     in is a different time. */
  timeZone: string;
}): Promise<boolean> {
  const thread = (
    await options.pool.query<{ thread_id: string }>(
      'SELECT thread_id FROM turns WHERE id=$1 AND owner_id=$2',
      [options.turnId, options.ownerId],
    )
  ).rows[0];
  if (!thread) return false;
  /*
   * One open card per command per turn. A model that tries the same command three times has already
   * been told no three times; a second card would ask the owner the same question again and turn one
   * refusal into a wall of them.
   *
   * "Open" is the whole of it: a row that has been answered or spent is not a question still
   * standing, and counting it made the refusal say a card had been raised for the command when the
   * card had already been answered. A spent yes and no card at all are the same thing here.
   */
  const existing = await options.pool.query(
    `SELECT 1 FROM approvals
     WHERE owner_id=$1 AND turn_id=$2 AND action=$3 AND args->>'command'=$4
       AND status='approved' AND consumed_at IS NULL
     LIMIT 1`,
    [options.ownerId, options.turnId, commandApprovalAction, options.command],
  );
  if (existing.rowCount) return true;
  await raiseToolApproval({
    pool: options.pool,
    ownerId: options.ownerId,
    threadId: thread.thread_id,
    turnId: options.turnId,
    initiativeId: null,
    action: commandApprovalAction,
    target: commandLine(options.command),
    args: { command: options.command, directory: options.directory },
    timeZone: options.timeZone,
    ttlMinutes: 30,
    reason: 'An owner rule asks before this command.',
    payload: `command: ${commandLine(options.command)}`,
  });
  return true;
}

/*
 * What the owner found when he checked an action whose outcome Mute could not confirm.
 *
 * Only an `uncertain` row can be resolved: the other states are facts Mute already has. The row is
 * never granted afterwards whatever he says - `grantToolApproval` only matches `approved` - so a
 * resolution that says it did not run allows the action to be asked for again, and the next attempt
 * still needs a fresh yes.
 */
export async function resolveUncertainApproval(options: {
  pool: import('pg').Pool;
  ownerId: string;
  id: string;
  outcome: ResolutionOutcome;
  note?: string;
}): Promise<boolean> {
  // The route's schema is the enum, but a caller can be added without it; this is the guard that
  // keeps a third word out of a column that only means two things.
  if (!isResolutionOutcome(options.outcome)) return false;
  const resolved = await options.pool.query(
    `UPDATE approvals SET status='resolved',resolved_at=now(),resolved_outcome=$3,resolved_note=$4
      WHERE id=$1 AND owner_id=$2 AND status='uncertain'`,
    [options.id, options.ownerId, options.outcome, options.note?.trim() || null],
  );
  return (resolved.rowCount ?? 0) > 0;
}
