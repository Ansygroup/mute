import {
  mapFrame,
  pictureAlt,
  pictureSlots,
  presentationAttachments,
  presentationImages,
  presentationSchema,
  presentationText,
  type Presentation,
  type ScheduleRunPresentation,
  withPictures,
} from '../shared/presentation.ts';
import {
  answerChoicesSchema,
  choiceAnswerText,
  writtenAnswer,
  questionAnswerSchema,
  questionWithChoices,
  type AnswerChoices,
  type QuestionAnswer,
} from '../shared/answer-choices.ts';
import { logFailure } from './failure-log.ts';
import { cancelTurnOperations } from './turn-cancellation.ts';
import { planRestarts, requeueRestartedTurn, type PendingCallReader } from './restart-resume.ts';
import { unverifiedClaimLine, unverifiedClaimView } from '../shared/unverified-claim.ts';
import { capHistory, historyWindowChars } from '../shared/history-cap.ts';
import { argsDigest } from '../shared/args-digest.ts';
import {
  blockedSignature,
  questionAgainSentence,
  questionGrant,
  questionHistory,
} from '../shared/question-grant.ts';
import {
  contextGapInsertSql,
  contextGapMessage,
  contextGapStreamId,
} from '../shared/context-gap.ts';
import { detectReplyLanguage, type ReplyLanguage } from '../shared/language.ts';
import { requestedLocaleForReplyLanguage } from '../shared/reply-locale.ts';
import {
  localRoadFailureText,
  modelFailureAdvice,
  modelFailureReason,
  requestTooLong,
  statedRetryHoldMs,
} from '../shared/model-quota.ts';
import { appPages } from '../shared/app-links.ts';
import { errorCode } from '../shared/error-code.ts';
import { loopbackHost } from '../shared/loopback.ts';
import {
  busyLine,
  busyLineFor,
  everyRoadRefusedItsModel,
  refusedModelLine,
  busyLogLine,
  humanFailureText,
  presentedFailureText,
  runtimeLimitNotice,
  runtimeLimitText,
  stopNoticeReason,
  stopReasonText,
} from '../shared/failure-text.ts';
import { pendingAnswerChoicesSql } from './answer-choices.ts';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import { PgBoss } from 'pg-boss';
import type { Pool, PoolClient } from 'pg';
import { cancellationTransaction, pool, poolSize } from './db.ts';
import { afterCommit, afterRollback, savepoint, transaction } from './transaction.ts';
import { fileBytes } from '../shared/files.ts';
import {
  failureLineOwed,
  laterSupersedingTurnSql,
  turnChainSql,
  withdrawnSql,
  workKindSql,
  workOriginSql,
  taskMessageSql,
} from './turn-chain.ts';
import { dataRoot, databaseUrl, ownerId } from './config.ts';
import { createTaskFolders } from './task-workspace.ts';
import { ack, delta, refresh, trimmed, working } from './events.ts';
import {
  artifactView,
  localArtifacts,
  replyFileReferences,
  type ArtifactService,
} from './artifacts.ts';
import { captureDecision, createCaptureBudget } from './artifact-capture.ts';
import type { SpeechService } from './speech.ts';
import type { GeneratedAudio } from '../ports/speech.ts';
import type { PreviewImage } from '../ports/link-preview.ts';
import type { Artifact, MessageReaction, SpeechReplyMode } from '../shared/contracts.ts';
import type { BrowserStep, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import {
  appConfirmation,
  ContextLimitError,
  ModelRequestError,
  modelOutputFailure,
  OutputLimitError,
  RepeatedFailureError,
  ToolFailureError,
  type ModelFailure,
} from '../ports/agent.ts';
import { isMessageReaction, reactionEmoji } from '../shared/emoji.ts';
import {
  deliversDroppedFinal,
  logDroppedFinalAtWriter,
  recordsSilentRun,
} from '../shared/final-drop.ts';
import {
  interruptedOutside,
  type OutsideAction,
  type OutsideDone,
} from '../shared/failure-text.ts';
import { defaultPreferences, isQuietTime } from './preferences.ts';
import { formattingLocale, timeZoneRegion } from '../shared/date-locale.ts';
import { initiativeEnabled } from './initiative-slice.ts';
import type { AgentReactionInput } from './agent-reactions.ts';
import type { ChatConfirmationInput, ChatConfirmationResult } from './approvals.ts';
import type { WorkConsumers } from './work-admission.ts';
import {
  analyticsModel,
  snapshotAnalytics,
  type AnalyticsEvent,
  type CaptureAnalytics,
} from './analytics.ts';
import { attachmentKind } from '../shared/attachment-kind.ts';
import { inlineAppResult, noMailCheck, type MailCheck } from './integration-result.ts';
import { createReplyGate } from './reply-gate.ts';
import { deferredReply } from '../shared/deferred-reply.ts';
import { saveIntegrationFiles } from './integration-files.ts';
import {
  runCeilingCalls,
  runCeilingMinutes,
  sessionCeilingCalls,
  sessionCeilingMinutes,
} from '../shared/session-ceiling.ts';
import { spendingLimitReached, spendingLimitText } from './ledger.ts';
import type { ExecutionEvent } from '../shared/execution.ts';
import { modelProviderNames, type ModelSelection, type WorkKind } from '../shared/models.ts';
import { LockBusyError, lockKey, withLockRetry } from './locks.ts';
import { redactSecretText } from './redaction.ts';
import {
  backgroundBoundarySql,
  backgroundVisibilitySql,
  loadConversationLanguage,
  ownerTaskSources,
} from './communication.ts';
import { resemblesTaskAcknowledgement } from '../shared/task-ack.ts';
import { createCardInteractions } from './card-interactions.ts';
import { turnUsage, withinTurnUsage } from './turn-usage.ts';

const queue = 'thread-drain';
/*
 * The folder a task's work is done inside, written from the rows at every transition. One instance
 * for the module, so a turn claimed, settled or cancelled writes the same shape wherever it lands.
 */
const taskFolders = createTaskFolders({ dataRoot, ownerId });

/**
 * Writes a task's folder for one transition, inside the transaction that moved the row.
 *
 * Two things keep this from breaking the turn it describes. The write runs in a savepoint, because a
 * failed statement aborts the whole transaction and a swallowed error would leave every later
 * statement in it failing with 25P02, so the turn would never settle and nothing would say why. And
 * the link to the task is read as jsonb rather than by name, because a deployment that never created
 * the task schema has no `turns.task_id` column at all: naming it failed every settle with 42703.
 * A folder is a view of the rows, never a reason to fail the write they describe.
 */
async function recordTaskFolder(client: PoolClient, taskId: string) {
  try {
    await savepoint(client, () => taskFolders.write(client, taskId));
  } catch (error) {
    logFailure('task_folder_write_failed', error, { taskId });
  }
}
/*
 * Initiative work runs on its own queue with its own worker (design D2), so a turn nobody asked for
 * can never sit in front of a person's message on a worker with `localConcurrency: 1`. Both workers
 * drain the same thread; the claim below is what keeps them out of each other's turns.
 */
export const initiativeQueue = 'initiative-drain';
const cardInteractions = createCardInteractions(pool, ownerId);
const turnLeaseMs = 60_000;
const turnHeartbeatMs = 20_000;
const turnMaxWallClockMs = 30 * 60_000;
// A transient model failure is retried a few times, with a growing delay between attempts.
const defaultRetryDelaysMs = [2_000, 6_000, 15_000];

// The delays between attempts, read from MUTE_RETRY_DELAYS_MS when the operator set one.
// A test sets it to zero to run the retry path without waiting the real delays out.
function retryDelaysMs() {
  const raw = process.env.MUTE_RETRY_DELAYS_MS;
  if (raw === undefined || raw.trim() === '') return defaultRetryDelaysMs;
  const parsed = raw.split(',').map((part) => Number(part.trim()));
  if (parsed.some((ms) => !Number.isFinite(ms) || ms < 0))
    throw new Error('MUTE_RETRY_DELAYS_MS must list non-negative milliseconds, comma separated.');
  return parsed;
}

const maxReadOnlyRetries = defaultRetryDelaysMs.length;

// The delay before attempt `attempt` runs again, in milliseconds.
export function transientRetryDelayMs(attempt: number) {
  const delays = retryDelaysMs();
  const index = Math.min(Math.max(Math.trunc(attempt), 0), delays.length - 1);
  return delays[index]!;
}

// Failures a provider can recover from on its own, and failures it cannot.
// Retried: 408, 429 and 5xx, and the rate_limited, timeout and unavailable kinds.
// Shown at once: authentication, permission, invalid_request, unknown and quota_exhausted.
// Also shown at once: tools_unsupported, context_too_large, output_limit, invalid_tool_calls.
// Repeating those only makes the owner wait for the same answer.
const transientFailureStatuses = new Set([408, 429, 500, 502, 503, 504]);
const transientFailureKinds = new Set<ModelFailure['kind']>([
  'rate_limited',
  'timeout',
  'unavailable',
]);

export function transientProviderFailure(error: unknown) {
  if (!(error instanceof ModelRequestError)) return false;
  const status = Number(error.failure?.status);
  const kind = error.failure?.kind;
  return (
    (Number.isFinite(status) && transientFailureStatuses.has(status)) ||
    (kind !== undefined && transientFailureKinds.has(kind))
  );
}

// Whether a failed turn runs again instead of showing the owner a failure.
// Only a transient fault is repeated, and only with nothing written and no task started.
// One owner message and attempts left are required too.
// The caller still checks the database for an outside action, an approval or a task.
export function retriesTransientFailure(input: {
  failure: string | undefined;
  replyCommitted: boolean;
  taskStarted: boolean;
  ownerMessageCount: number;
  error: unknown;
  attempt: number;
  /**
   * The model's own output was unusable: a tool call that did not parse or did not fit its schema.
   * Such a turn is not repeated. Upstream stopped retrying unclassified model errors and turns
   * whose model output failed (n8n-io/nod #2059), and the same rule holds here: sending the same
   * request to a model that just produced an unusable tool call buys another unusable tool call.
   * Measured 2026-12-10 on 0.10.9: after the declaration stopped refusing `presentation: null`
   * (#622), 10 real turns at a 15 s gap produced no model-output failure at all.
   */
  output?: ReturnType<typeof modelOutputFailure>;
}) {
  return (
    (input.failure === 'offline' ||
      (input.failure === 'model' && transientProviderFailure(input.error))) &&
    input.output === undefined &&
    !input.replyCommitted &&
    !input.taskStarted &&
    input.ownerMessageCount <= 1 &&
    !(input.error instanceof ContextLimitError) &&
    !(input.error instanceof OutputLimitError) &&
    input.attempt < maxReadOnlyRetries
  );
}
const rasterTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);
const bossSchema = process.env.PGBOSS_SCHEMA || 'pgboss';
export const boss = new PgBoss({
  connectionString: databaseUrl,
  schema: bossSchema,
  max: Math.min(10, Math.max(2, poolSize(process.env.DATABASE_POOL_MAX, 12))),
});
async function cardPictures(
  presentation: Presentation | undefined,
  fetchImage: ((url: string, signal: AbortSignal) => Promise<PreviewImage | null>) | undefined,
  signal: AbortSignal,
): Promise<Array<PreviewImage | null>> {
  if (!fetchImage) return [];
  const wanted = pictureSlots(presentation);
  if (!wanted.some(Boolean)) return [];
  const deadline = new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref());
  const stop = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const fetched = await Promise.all(
    wanted.map((want) =>
      want ? Promise.race([fetchImage(want.url, stop).catch(() => null), deadline]) : null,
    ),
  );
  const keys = fetched.map((picture) =>
    picture ? createHash('sha256').update(picture.bytes).digest('hex') : '',
  );
  const repeated = (key: string) => keys.filter((other) => other === key).length > 1;
  return fetched.map((picture, index) =>
    picture && !(wanted[index]?.fallback && repeated(keys[index]!)) ? picture : null,
  );
}

async function cardMap(
  presentation: Presentation | undefined,
  fetchTile:
    | ((zoom: number, x: number, y: number, signal: AbortSignal) => Promise<PreviewImage | null>)
    | undefined,
  signal: AbortSignal,
) {
  if (presentation?.type !== 'items' || !fetchTile || presentation.items.length < 2) return null;
  const locations = presentation.items.map((item) => item.location);
  if (!locations.every((location) => location)) return null;
  const frame = mapFrame(locations as Array<NonNullable<(typeof locations)[number]>>);
  if (!frame) return null;
  const deadline = new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref());
  const stop = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const tiles = await Promise.all(
    Array.from({ length: frame.columns * frame.rows }, (_, index) =>
      Promise.race([
        fetchTile(
          frame.zoom,
          frame.x + (index % frame.columns),
          frame.y + Math.floor(index / frame.columns),
          stop,
        ).catch(() => null),
        deadline,
      ]),
    ),
  );
  return tiles.every((tile) => tile) ? { frame, tiles: tiles as PreviewImage[] } : null;
}

const running = new Map<string, AbortController>();
const inflight = new Set<Promise<void>>();
let stopping = false;
let nextStop = new AbortController();
let chatStop = new AbortController();
const chatIntakes = new WeakMap<AbortSignal, AbortSignal>();
export const stopSignal = () => {
  const signal = AbortSignal.any([nextStop.signal]);
  chatIntakes.set(signal, chatStop.signal);
  return signal;
};

// The first token a turn streams is the earliest point a reply could be read.
// It is written once per turn, without blocking the stream, and a failed write
// Costs the mark, never the turn.
const firstTokenMarked = new Set<string>();
export function markFirstToken(turnId: string) {
  if (firstTokenMarked.has(turnId)) return;
  if (firstTokenMarked.size > 5000) firstTokenMarked.clear();
  firstTokenMarked.add(turnId);
  void pool
    .query('UPDATE turns SET first_token_at=now() WHERE id=$1 AND first_token_at IS NULL', [turnId])
    .catch(() => undefined);
}

const burstCoalesceMs = (() => {
  const raw = process.env.MUTE_BURST_COALESCE_MS;
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed, 5000);
  }
  return process.env.NODE_ENV === 'test' ||
    process.env.NODE_TEST_CONTEXT !== undefined ||
    process.execArgv.includes('--test') ||
    process.argv.some((arg) => /(?:^|\/)tests\//.test(arg) || arg.endsWith('.test.ts'))
    ? 0
    : 0;
})();

const delayedDrains = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleDelayedWake(threadId: string, startAfter: Date) {
  const delay = Math.max(0, startAfter.getTime() - Date.now()) + 15;
  if (delay > 10_000) return;
  const previous = delayedDrains.get(threadId);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    if (delayedDrains.get(threadId) === timer) delayedDrains.delete(threadId);
    if (drainWorker && !stopping) boss.notifyWorker(drainWorker);
  }, delay);
  timer.unref();
  delayedDrains.set(threadId, timer);
}

/**
 * What started a turn. `initiative` is the one nobody asked for: it runs on its own queue (D2), it is
 * refused while `MUTE_INITIATIVE` is off, and the claim below keeps it out of the owner's lane.
 */
export type TurnSource = 'user' | 'schedule' | 'event' | 'resume' | 'task' | 'initiative';
export const ownerStarted = (turn = 'u') => `${turn}.source IN ('user','task','resume')`;
export interface TurnRef {
  threadId: string;
  turnId: string;
  browserId?: string;
  taskMessageId?: string;
}
export interface EnqueueTurnOptions {
  source: Exclude<TurnSource, 'user'>;
  sourceId?: string;
  channel?: string;
  channelSourceId?: string | null;
  background?: boolean;
  sessionId?: string;
  parentTurnId?: string;
  proactive?: boolean;
  startAfter?: Date;
  /**
   * The farm run this turn works for. A turn with one carries no authority of its own: the run
   * holds the owner's permits, and the run's row is what a stop and a dropped worker are read
   * from. Written with the row rather than after it, so no claim can count a worker that does not
   * yet say which run it belongs to.
   */
  farmRunId?: string;
  client?: PoolClient;
}
interface SubmitUserMessageOptions {
  chatClearedAt?: string | null;
  threadId?: string;
  sourceId?: string;
  channel?: string;
  client?: PoolClient;
  displayText?: string;
  replyToMessageId?: string;
  replyQuote?: string;
  seenMessageId?: string;
  clientMessageId?: string;
  questionAnswer?: QuestionAnswer;
  cardChoice?: boolean;
  approvalAnswer?: { approvalId: string; approved: boolean };
  audioCaption?: string;
  prompt?: string;
  answer?: ChatConfirmationInput['answer'];
  prepareAttachments?: (client: PoolClient, threadId: string) => Promise<Artifact[]>;
  persistSubmission?: (client: PoolClient, result: SubmitUserMessageResult) => Promise<void>;
  onInserted?: () => void;
  stopSignal?: AbortSignal;
}
export interface SubmitUserMessageResult {
  threadId: string;
  turnId: string;
  messageId: string;
}
type ConfirmAction = {
  answer(input: ChatConfirmationInput): Promise<ChatConfirmationInput['answer']>;
  accept(
    client: PoolClient,
    input: ChatConfirmationInput,
    onInserted?: () => void,
  ): Promise<ChatConfirmationResult>;
  close(client: PoolClient, sessionId: string, turnId: string): Promise<void>;
};

export interface ThreadDependencies {
  /**
   * The clock a turn's own timers read. A test advances it instead of waiting out a real wall
   * clock; production passes nothing and gets the real one. Both halves are here on purpose: a seam
   * that hands out timers without a way to clear them makes every stub partial, and the clearing
   * below is the half a stub forgets.
   */
  clock?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
  proactivity?: (turn: TurnRef, signal: AbortSignal) => Promise<RuntimeContext['proactivity']>;
  analytics?: CaptureAnalytics;
  currentModel?: () => { provider: string; name: string; configured: boolean };
  workModel?: (
    turnId: string,
  ) => Promise<{ selection: ModelSelection; provider: string; name: string } | undefined>;
  modelAlternative?: () => string | undefined;
  modelBusy?: () => Array<{ provider: string; model: string; retryAt: number; reason?: string }>;
  desktopRuntime?: boolean;
  present?: (
    threadId: string,
    input:
      | {
          kind: 'interrupted';
          work?: string;
          outsideAction: OutsideAction;
          outsideDone?: OutsideDone;
        }
      | { kind: 'failed'; error: string; next?: string; work?: string },
    signal?: AbortSignal,
    turnId?: string,
  ) => Promise<string>;
  observeTurn?: (
    turnId: string,
    operation: () => Promise<void>,
    sessionId: string,
  ) => Promise<void>;
  taskChecks?: (threadId: string) => Promise<void>;
  taskClassification?: boolean;
  activityLine?: (
    turnId: string,
    input: { text: string; question?: string },
    signal: AbortSignal,
  ) => Promise<string>;
  consumers?: WorkConsumers;
  pendingCalls?: { decide: PendingCallReader };
  artifacts?: ArtifactService;
  writeArtifact?: (
    threadId: string,
    path: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ) => Promise<void>;
  readArtifact?: (
    threadId: string,
    path: string,
    maxBytes: number,
    purpose?: 'attachment' | 'publication',
  ) => Promise<Uint8Array>;
  workspaceAvailable?: () => boolean;
  cardImage?: (url: string, signal: AbortSignal) => Promise<PreviewImage | null>;
  mapTile?: (
    zoom: number,
    x: number,
    y: number,
    signal: AbortSignal,
  ) => Promise<PreviewImage | null>;
  mailCheck?: MailCheck;
  executeConfirmation?: (
    turnId: string,
    signal: AbortSignal,
  ) => Promise<{ prompt: string } | undefined>;
  stoppedOutcomes?: (turnId: string) => Promise<string[]>;
  bindVerificationQuestion?: (
    turnId: string,
    messageId: string,
    client: PoolClient,
  ) => Promise<void>;
  spendingLimit?: () => Promise<{ monthlyUsd: number } | null>;
  checkIn?: (sessionId: string, turnId: string) => Promise<RuntimeContext['checkIn']>;
  turnMeter?: (
    turnId: string,
    sessionId: string,
    timeZone?: string,
  ) => Promise<RuntimeContext['meter']>;
  sessionStretch?: (
    sessionId: string,
    turnId: string,
  ) => Promise<{ calls: number; startedAt: number }>;
  scheduleCache?: (turnId: string) => Promise<RuntimeContext['scheduleCache']>;
  skipTurn?: (sourceId: string) => Promise<boolean>;
  accountProfile?: () => Promise<RuntimeContext['account']>;
  connectedApps?: () => Promise<NonNullable<RuntimeContext['connectedApps']>>;
  localFiles?: boolean;
  computerUse?: boolean;
  desktopHand?: RuntimeContext['desktopHand'];
  mcpServers?: () => Promise<NonNullable<RuntimeContext['mcpServers']>>;
  memoryContext?: () => Promise<RuntimeContext['memory']>;
  recall?: (
    text: string,
    before: Date | undefined,
    exclude: string | null,
  ) => Promise<NonNullable<RuntimeContext['relatedConversation']>>;
  learnedSkills?: () => Promise<RuntimeContext['learnedSkills']>;
  task?: (
    turn: TurnRef,
    input: unknown,
    sourceMessageId: string | null,
    priorMessageId?: string,
    priorHandoff?: boolean,
    sourcePrompt?: string,
  ) => Promise<unknown>;
  taskContext?: (turn: TurnRef) => Promise<RuntimeContext['taskContext']>;
  /* The task's close runs in the caller's transaction, with the write that records the turn. */
  settleTask?: (
    turn: TurnRef,
    result: string,
    client?: PoolClient,
  ) => Promise<{ closed: boolean; reason?: string } | void>;
  taskLedger?: (threadId: string) => Promise<NonNullable<RuntimeContext['tasks']>>;
  startTurn?: (turn: TurnRef) => Promise<void>;
  runTurn: (context: RuntimeContext) => Promise<RuntimeResult>;
  speech: Pick<SpeechService, 'synthesize'> &
    Partial<Pick<SpeechService, 'configured' | 'transcribe' | 'transcriptionConfigured'>>;
  audioReplies?: () => Promise<SpeechReplyMode>;
  requestCredential: (
    turn: TurnRef,
    input: Parameters<RuntimeContext['requestCredential']>[0],
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<RuntimeContext['requestCredential']>;
  selfImprovement?: (
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  requestPayment?: (
    turn: TurnRef,
    input: unknown,
    show: (image: Uint8Array) => Promise<void>,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<NonNullable<RuntimeContext['requestPayment']>>;
  integration: (
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
    options: { signal: AbortSignal; admit?: (asks: boolean, read?: boolean) => Promise<void> },
  ) => Promise<unknown>;
  connections?: (
    action: 'list' | 'discover' | 'connect' | 'propose',
    service?: string,
    turn?: TurnRef,
    proposal?: unknown,
    newAccount?: boolean,
    query?: string,
    connectionId?: string,
  ) => Promise<unknown>;
  browserStep: (
    turn: TurnRef,
    request: BrowserStep,
    signal: AbortSignal,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ) => ReturnType<NonNullable<RuntimeContext['browserStep']>>;
  reactToMessage?: (
    input: AgentReactionInput,
  ) => ReturnType<NonNullable<RuntimeContext['reactToMessage']>>;
  manage: (
    turn: TurnRef,
    action: string,
    args: Record<string, unknown>,
    provenance: {
      sourceMessageId: string | null;
      signal: AbortSignal;
      admit?: (asks: boolean, read?: boolean) => Promise<void>;
    },
  ) => Promise<unknown>;
}

export async function activeThread(database: Pool | PoolClient = pool, owner = ownerId) {
  const select = () =>
    database.query('SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL', [owner]);
  const found = await select();
  if (found.rows[0]) return found.rows[0] as { id: string };
  await database.query(
    'INSERT INTO threads(id,owner_id) VALUES($1,$2) ON CONFLICT (owner_id) WHERE archived_at IS NULL DO NOTHING',
    [randomUUID(), owner],
  );
  return (await select()).rows[0] as { id: string };
}

export async function lockThread(client: PoolClient, owner = ownerId) {
  await lockKey(client, `thread:${owner}`);
  return activeThread(client, owner);
}

function httpError(message: string, statusCode = 409) {
  return Object.assign(new Error(message), { statusCode });
}

/*
 * The turn is over: the owner stopped it, another worker took it over, or its lease ran out. The
 * code is what lets a caller tell that apart from a write that failed, because the two need
 * different answers - one is a fact to record without the lock, the other is a failure to report.
 */
const turnStopped = () =>
  Object.assign(httpError('This turn is no longer active.'), { code: 'turn_stopped' });
/**
 * Whether an error means the turn stopped underneath the caller rather than the caller failing.
 *
 * `withTurnLock` refuses in two ways - an aborted signal, or a row that is no longer the running
 * one - and both are refusals: the work must not happen, and the caller is expected to say so
 * rather than treat it as a fault. Everything else is a real error and stays one.
 */
export const isTurnStopped = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'turn_stopped' ||
  (error as { name?: unknown } | null)?.name === 'AbortError';
const messageIdInUse = () =>
  httpError('This message ID is already in use. Send this as a new message.');

export async function withTurnLock<T>(
  turn: string | { turnId: string; signal: AbortSignal; fenceToken?: number },
  operation: (client: PoolClient) => Promise<T>,
  database?: PoolClient,
) {
  const turnId = typeof turn === 'string' ? turn : turn.turnId;
  const signal = typeof turn === 'string' ? running.get(turn)?.signal : turn.signal;
  const expectedFence = typeof turn === 'string' ? undefined : turn.fenceToken;
  const execute = async (client: PoolClient) => {
    signal?.throwIfAborted();
    const { rows } = await client.query<{ status: string; fence_token: number; expired: boolean }>(
      `SELECT u.status,u.fence_token,(u.lease_expires_at IS NOT NULL AND u.lease_expires_at<=now()) AS expired
       FROM turns u JOIN threads th ON th.id=u.thread_id
       WHERE u.id=$1 AND u.owner_id=$2 AND th.archived_at IS NULL FOR NO KEY UPDATE OF u`,
      [turnId, ownerId],
    );
    signal?.throwIfAborted();
    if (rows[0]?.status !== 'running' || rows[0]?.expired) throw turnStopped();
    if (expectedFence !== undefined && rows[0].fence_token !== expectedFence) throw turnStopped();
    return operation(client);
  };
  return database ? execute(database) : transaction(execute, pool, signal);
}

let drainWorker: string | undefined;
let initiativeWorker: string | undefined;

export async function wakeThreadAt(client: PoolClient, at: Date) {
  await sendDrain(client, (await lockThread(client)).id, at);
}

/*
 * Rule 1: at most one DUE drain per thread.
 *
 * A drain is a nudge, not the work. It carries only { threadId } and re-reads the turns table when
 * it runs, so a second due drain for the same thread adds nothing but a backlog behind a thread
 * that is not moving: the worker runs one drain at a time, so every extra job waits behind the one
 * that is stuck and then runs after it.
 *
 * Only a queued-but-not-started drain counts, which is why this is a query rather than a pg-boss
 * singletonKey. A singletonKey also dedupes against an ACTIVE job, and that is the wrong
 * direction: a drain already running may have read the queue before a new turn landed, and
 * swallowing that wake means the new turn waits for the next sweep.
 *
 * A delayed drain is a different job with its own moment, so it is never swallowed by this check.
 *
 * A job in retry state is not counted either, so a thread can briefly hold one retrying drain and
 * one fresh drain. That is the safe direction and is left alone: a duplicate drain re-reads the
 * turns table and finds nothing to do, while a swallowed wake would leave a turn waiting for the
 * next sweep.
 *
 * The check is read-then-send, so two sweeps running at once could still add two. The sweep runs
 * once per process and the stale drop below is the backstop.
 */
async function dueDrainQueued(name: string, threadId: string, client?: PoolClient) {
  const { rows } = await (client ?? pool).query(
    `SELECT 1 FROM "${bossSchema}"."job"
      WHERE name=$1 AND state='created' AND start_after<=now() AND data->>'threadId'=$2
      LIMIT 1`,
    [name, threadId],
  );
  return rows.length > 0;
}

/*
 * Rule 2: a drain that has been queued longer than the bound missed its moment and is dropped
 * rather than run. The turns are still in the table, so nothing is lost: the next reconcile sends
 * a fresh drain the moment the thread is actually drainable, and that one starts from the state as
 * it is then rather than from a snapshot taken before the thread was stuck.
 */
const drainStaleMs = 15 * 60_000;

async function dropStaleDrains() {
  const { rows } = await pool.query<{ id: string; name: string }>(
    `SELECT id,name FROM "${bossSchema}"."job"
      WHERE name=ANY($1) AND state='created'
        AND start_after<=now()-($2::bigint * interval '1 millisecond')`,
    [[queue, initiativeQueue], drainStaleMs],
  );
  for (const row of rows) {
    // A job that started between the read and this call is left alone: it is running, not stale.
    // A delete that fails is logged rather than swallowed, because a backstop that can stop working
    // with no signal is the failure this rule exists to prevent. The next sweep reads the same rows.
    await boss.deleteJob(row.name, row.id).catch((error) => {
      console.error(
        `[drain] could not drop stale job ${row.id} (${row.name}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }
  return rows.length;
}

async function sendDrain(
  client: PoolClient | undefined,
  threadId: string,
  startAfter?: Date,
  lane: DrainLane = 'owner',
) {
  const name = lane === 'initiative' ? initiativeQueue : queue;
  if (!startAfter && (await dueDrainQueued(name, threadId, client))) return;
  await boss.send(
    name,
    { threadId },
    {
      ...(client
        ? { db: { executeSql: (sql: string, values: unknown[]) => client.query(sql, values) } }
        : {}),
      ...(startAfter ? { startAfter } : {}),
      retryLimit: 2,
    },
  );
  if (!startAfter)
    afterCommit(
      client ?? {},
      () =>
        (lane === 'initiative' ? initiativeWorker : drainWorker) &&
        boss.notifyWorker((lane === 'initiative' ? initiativeWorker : drainWorker)!),
    );
  else afterCommit(client ?? {}, () => scheduleDelayedWake(threadId, startAfter));
}

async function insertEvent(
  client: PoolClient,
  turnId: string,
  type: string,
  summary: string,
  event?: ExecutionEvent,
) {
  await client.query(
    'INSERT INTO turn_events(id,turn_id,type,summary,run_id,parent_run_id,session_id,browser_id,call_id,app,command,detail,outcome) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [
      randomUUID(),
      turnId,
      type,
      summary,
      event?.execution.runId ?? null,
      event?.execution.parentRunId ?? null,
      event?.execution.sessionId ?? null,
      event?.execution.browserId ?? null,
      event?.callId ?? null,
      event?.app ?? null,
      event?.command ?? null,
      event?.detail ?? null,
      event?.outcome ?? null,
    ],
  );
}

/*
 * A fact about a turn, written when the turn is already over.
 *
 * The turn lock refuses a turn that is no longer running, which is right for anything that changes
 * the turn and wrong for a fact about it: the answer a stopped run dropped is written exactly when
 * the lock will not let it through. This row only appends to turn_events - it cannot change the
 * turn's status, its fence or its owner - so it is written without the lock, and only while the
 * turn still exists for this owner.
 */
async function insertSettledEvent(
  turnId: string,
  ownerId: string,
  type: string,
  summary: string,
  event?: ExecutionEvent,
) {
  await pool.query(
    `INSERT INTO turn_events(id,turn_id,type,summary,run_id,parent_run_id,session_id,browser_id,call_id,app,command,detail,outcome)
     SELECT $1,u.id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM turns u WHERE u.id=$2 AND u.owner_id=$14`,
    [
      randomUUID(),
      turnId,
      type,
      summary,
      event?.execution.runId ?? null,
      event?.execution.parentRunId ?? null,
      event?.execution.sessionId ?? null,
      event?.execution.browserId ?? null,
      event?.callId ?? null,
      event?.app ?? null,
      event?.command ?? null,
      event?.detail ?? null,
      event?.outcome ?? null,
      ownerId,
    ],
  );
}

export async function recordIntent(client: PoolClient, turnId: string, line: string, steers = 0) {
  await client.query(
    `WITH s AS (SELECT COALESCE(max(created_at),'-infinity') AS at,count(*)::int AS n FROM turn_events
       WHERE turn_id=$2 AND type='steered')
     INSERT INTO turn_events(id,turn_id,type,summary) SELECT $1,$2,'intent',$3 FROM s
     WHERE s.n=$4
       AND NOT EXISTS (SELECT 1 FROM turn_events e WHERE e.turn_id=$2
         AND e.type IN ('intent','step','thought','retry','final') AND e.created_at>=s.at)
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.turn_id=$2 AND m.role='assistant'
         AND m.created_at>=s.at)`,
    [randomUUID(), turnId, line, steers],
  );
}

async function showIntent(
  turn: { id: string; owner_id: string; parent_turn_id: string | null },
  text: string,
  steers: number,
  write: NonNullable<ThreadDependencies['activityLine']>,
  signal: AbortSignal,
  current: <T>(operation: (client: PoolClient) => Promise<T>) => Promise<T>,
) {
  let question: string | undefined;
  if (turn.parent_turn_id && !steers) {
    const asked = (
      await pool.query<{ text: string }>(
        `SELECT m.text FROM turns p JOIN messages m ON m.turn_id=p.id AND m.owner_id=p.owner_id
         WHERE p.id=$1 AND p.owner_id=$2 AND p.waiting_reason='question' AND m.role='assistant'
         ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
        [turn.parent_turn_id, turn.owner_id],
      )
    ).rows[0];
    if (!asked) return;
    question = asked.text;
  }
  const line = await write(
    turn.id,
    { text, ...(question ? { question } : {}) },
    AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  );
  if (!line) return;
  await current((client) => recordIntent(client, turn.id, line, steers));
  working();
}

async function assertReplyTarget(
  client: PoolClient,
  threadId: string,
  messageId?: string,
  lock = false,
) {
  if (!messageId) return;
  const target = await client.query(
    `SELECT 1 FROM messages WHERE id=$1 AND owner_id=$2 AND thread_id=$3 AND hidden_at IS NULL${lock ? ' FOR SHARE' : ''}`,
    [messageId, ownerId, threadId],
  );
  if (!target.rowCount) throw httpError('The reply is unavailable in this conversation.', 404);
}

export { pendingAnswerChoicesSql };

export async function insertBugReportDraft(
  client: PoolClient,
  turn: TurnRef,
  text: string,
  summary: string,
  streamId?: string,
) {
  const draftId = randomUUID();
  await client.query(
    'INSERT INTO feedback_drafts(id,owner_id,thread_id,summary) VALUES($1,$2,$3,$4)',
    [draftId, ownerId, turn.threadId, summary],
  );
  return insertAssistantMessage(client, turn, text, [], streamId, undefined, {
    version: 1,
    title: 'Bug report',
    sources: [],
    type: 'bug-report',
    draftId,
    summary,
  });
}

export async function insertAssistantMessage(
  client: PoolClient,
  turn: TurnRef,
  text: string,
  attachments: Artifact[] = [],
  streamId?: string,
  replyToMessageId?: string | null,
  presentation?: Presentation,
  answerChoices?: AnswerChoices,
  analytics?: CaptureAnalytics,
) {
  const visual =
    presentation === undefined
      ? streamId?.includes('failure:')
        ? undefined
        : await scheduleRunNotice(client, turn.turnId, { outcome: 'ran' })
      : presentationSchema.parse(presentation);
  const choices =
    answerChoices === undefined ? undefined : answerChoicesSchema.parse(answerChoices);
  if (choices) {
    const waiting = await client.query(
      `SELECT 1 FROM turns WHERE id=$1 AND owner_id=$2 AND thread_id=$3
        AND status='waiting' AND waiting_reason='question' AND handoff_browser_id IS NULL`,
      [turn.turnId, ownerId, turn.threadId],
    );
    if (!waiting.rowCount || !text.trim()) throw new Error('Choices require a waiting question.');
  }
  if (!text.trim() && !attachments.length && !visual)
    throw new Error('A message needs text, an attachment or a presentation.');
  const images = visual ? presentationImages(visual) : [];
  if (images.length) {
    const rows = (
      await client.query(
        'SELECT * FROM artifacts WHERE id=ANY($1::uuid[]) AND owner_id=$2 AND thread_id=$3',
        [
          [...new Set(images.map((image) => image.artifactId.toLowerCase()))],
          ownerId,
          turn.threadId,
        ],
      )
    ).rows;
    const owned = new Map(rows.map((row) => [row.id, row]));
    for (const image of images) {
      const stored = owned.get(image.artifactId.toLowerCase());
      if (!stored || !rasterTypes.has(stored.mime_type))
        throw new Error('The presentation image is unavailable in this conversation.');
      image.artifactId = stored.id;
    }
    const attached = new Map(attachments.map((item) => [item.id, item]));
    const sharedIds = new Set(presentationAttachments(visual!).map((image) => image.artifactId));
    for (const row of rows) {
      if (!sharedIds.has(row.id)) continue;
      attached.set(row.id, {
        ...artifactView(row),
        ...(attached.get(row.id)?.source ? { source: attached.get(row.id)!.source } : {}),
      });
    }
    attachments = [...attached.values()];
  }
  if (replyToMessageId === undefined) replyToMessageId = turn.taskMessageId ?? null;
  await assertReplyTarget(client, turn.threadId, replyToMessageId ?? undefined);
  const id = randomUUID();
  await client.query(
    'INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,attachments,stream_id,reply_to_message_id,presentation,answer_choices) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [
      id,
      ownerId,
      'assistant',
      text,
      turn.threadId,
      turn.turnId,
      JSON.stringify(attachments),
      streamId ?? null,
      replyToMessageId ?? null,
      visual ? JSON.stringify(visual) : null,
      choices ? JSON.stringify(choices) : null,
    ],
  );
  // The first outbound message of a turn is the first thing the owner can read.
  await client.query(
    'UPDATE turns SET first_send_at=COALESCE(first_send_at,now()) WHERE id=$1 AND owner_id=$2',
    [turn.turnId, ownerId],
  );
  // A web message is delivered by being written: the web client reads this row.
  // A channel message is delivered by its channel send, which marks it there.
  await client.query(
    `UPDATE messages m SET delivered_at=now()
       FROM turns t
      WHERE m.id=$1 AND m.owner_id=$2 AND m.delivered_at IS NULL
        AND t.id=m.turn_id AND t.owner_id=m.owner_id AND COALESCE(t.channel,'web')='web'`,
    [id, ownerId],
  );
  if (analytics) {
    const kinds = new Map<NonNullable<ReturnType<typeof attachmentKind>> | 'file', number>();
    for (const attachment of new Map(attachments.map((item) => [item.id, item])).values()) {
      const kind = attachmentKind(attachment.mimeType, attachment.name) ?? 'file';
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    afterCommit(client, () => {
      if (visual && visual.type !== 'bug-report' && visual.type !== 'schedule-run')
        analytics({
          event: 'output_created',
          properties: { presentation_kind: visual.type, count: 1 },
        });
      for (const [artifact_kind, count] of kinds)
        analytics({ event: 'output_created', properties: { artifact_kind, count } });
    });
  }
  /*
   * The owner has this message, so the turn has answered. Written in the same transaction as the
   * message, because the status is written afterwards: a process that goes away in between leaves a
   * row saying running over a turn whose answer is already in the thread. This is the only record
   * that separates that from a turn that stopped before it said anything.
   */
  await client.query(
    'UPDATE turns SET answered_at=COALESCE(answered_at,now()) WHERE id=$1 AND owner_id=$2',
    [turn.turnId, ownerId],
  );
  return id;
}

export async function reply(
  turn: TurnRef,
  text: string,
  attachments: Artifact[] = [],
  streamId?: string,
  replyToMessageId?: string,
  presentation?: Presentation,
) {
  await withTurnLock(turn.turnId, (client) =>
    insertAssistantMessage(
      client,
      turn,
      text,
      attachments,
      streamId,
      replyToMessageId,
      presentation,
    ),
  );
  refresh();
}

function validateSource(sourceId?: string, channel?: string) {
  if (sourceId !== undefined && (!sourceId.trim() || sourceId.length > 500))
    throw new Error('Invalid turn source identity.');
  if (channel !== undefined && !/^[a-z][a-z0-9:_-]{0,79}$/.test(channel))
    throw new Error('Invalid conversation channel.');
}

export async function enqueueTurn(prompt: string, options: EnqueueTurnOptions) {
  validateSource(options.sourceId, options.channel);
  const create = async (client: PoolClient) => {
    const thread = await lockThread(client);
    const sessionId = options.proactive
      ? (
          await client.query<{ observer_session_id: string }>(
            'SELECT observer_session_id FROM threads WHERE id=$1 AND owner_id=$2',
            [thread.id, ownerId],
          )
        ).rows[0]!.observer_session_id
      : options.sessionId;
    const id = randomUUID();
    const inserted = await client.query(
      `INSERT INTO turns(id,owner_id,thread_id,source,source_id,prompt,channel,background,channel_source_id,session_id,parent_turn_id,proactive,start_after,received_at,farm_run_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,COALESCE($12,(SELECT proactive FROM turns WHERE id=$11 AND owner_id=$2),false),
         COALESCE($13::timestamptz,(SELECT max(t.start_after) FROM turns t WHERE t.owner_id=$2 AND t.session_id=$10 AND t.start_after>now())),now(),$14)
       ON CONFLICT (owner_id,source_id) WHERE source_id IS NOT NULL DO NOTHING RETURNING id`,
      [
        id,
        ownerId,
        thread.id,
        options.source,
        options.sourceId ?? null,
        prompt,
        options.channel ?? 'web',
        options.background ?? options.source !== 'resume',
        options.channelSourceId ?? null,
        sessionId ?? null,
        options.parentTurnId ?? null,
        options.proactive ?? null,
        options.startAfter ?? null,
        options.farmRunId ?? null,
      ],
    );
    if (!inserted.rowCount)
      return (
        await client.query('SELECT id FROM turns WHERE owner_id=$1 AND source_id=$2', [
          ownerId,
          options.sourceId,
        ])
      ).rows[0].id as string;
    await sendDrain(
      client,
      thread.id,
      options.startAfter,
      options.source === 'initiative' ? 'initiative' : 'owner',
    );
    return id;
  };
  /*
   * Nothing enqueues initiative work while the flag is off: the queue exists, the code exists, and
   * the switch is the owner's. A turn nobody asked for is the one kind that must never arrive by
   * accident, so the refusal is here rather than at the caller.
   */
  if (options.source === 'initiative' && !initiativeEnabled())
    throw new Error('Initiative work is off: set MUTE_INITIATIVE=1 to enqueue it.');
  const turnId = options.client ? await create(options.client) : await transaction(create, pool);
  if (!options.client) refresh();
  return turnId;
}

export function createUserMessageService(
  options: {
    confirmAction?: ConfirmAction;
    taskReply?: TaskReply;
    accepted?: () => (channel: string) => void;
  } = {},
) {
  return {
    submit: (text: string, attachments: Artifact[] = [], input: SubmitUserMessageOptions = {}) =>
      submitUserMessage(
        text,
        attachments,
        input,
        options.confirmAction,
        options.taskReply,
        options.accepted?.(),
      ),
    answer: (text: string, input: SubmitUserMessageOptions = {}) =>
      readAnswer(text, false, input, options.confirmAction),
    accepted: options.accepted,
  };
}

async function repliesOutsideChat(
  database: Pool | PoolClient,
  threadId: string,
  messageId: string | undefined,
) {
  if (!messageId) return false;
  return Boolean(
    (
      await database.query(
        `SELECT 1 FROM messages m LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
         LEFT JOIN turns mt ON mt.id=m.turn_id AND mt.owner_id=m.owner_id
         LEFT JOIN messages parent ON parent.id=m.reply_to_message_id AND parent.owner_id=m.owner_id AND parent.thread_id=m.thread_id
         LEFT JOIN turns pt ON pt.id=parent.turn_id AND pt.owner_id=parent.owner_id
     WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.hidden_at IS NULL AND (
       EXISTS(SELECT 1 FROM tasks t JOIN turns current ON current.id=t.turn_id AND current.owner_id=t.owner_id AND current.thread_id=m.thread_id
         WHERE t.owner_id=$2 AND t.session_id<>$3
         AND ${taskMessageSql})
       OR (u.session_id<>$3 AND u.status='waiting' AND u.waiting_reason IN ('question','approval')
         AND NOT ${laterSupersedingTurnSql}
         AND m.id=(SELECT q.id FROM messages q WHERE q.owner_id=$2 AND q.turn_id=u.id
           AND q.role='assistant' AND q.hidden_at IS NULL ORDER BY q.created_at DESC,q.id DESC LIMIT 1)))`,
        [messageId, ownerId, threadId],
      )
    ).rowCount,
  );
}

export async function messageIntakeSignal(
  arrival: AbortSignal,
  input: Pick<SubmitUserMessageOptions, 'threadId' | 'replyToMessageId' | 'chatClearedAt'>,
  database: Pool | PoolClient = pool,
) {
  const chat = chatIntakes.get(arrival);
  if (!chat && input.chatClearedAt === undefined) return undefined;
  const threadId = input.threadId ?? (await activeThread(database)).id;
  if (await repliesOutsideChat(database, threadId, input.replyToMessageId)) return undefined;
  if (input.chatClearedAt !== undefined) {
    const current = await database.query<{ current: boolean }>(
      'SELECT chat_cleared_at IS NOT DISTINCT FROM $3::timestamptz AS current FROM threads WHERE id=$1 AND owner_id=$2',
      [threadId, ownerId, input.chatClearedAt],
    );
    if (current.rows[0]?.current === false) throw clearedIntakeError();
  }
  chat?.throwIfAborted();
  return chat;
}

const clearedIntakeError = () =>
  Object.assign(httpError('This message was cancelled when the chat was cleared.', 409), {
    code: 'chat_cleared',
    retryable: true,
  });

async function readAnswer(
  text: string,
  hasAttachments: boolean,
  options: SubmitUserMessageOptions,
  confirmAction?: ConfirmAction,
  arrival = options.stopSignal,
) {
  if (!confirmAction) return undefined;
  const threadId = options.threadId ?? (await activeThread(pool)).id;
  if (arrival) await messageIntakeSignal(arrival, { ...options, threadId });
  return confirmAction?.answer({
    text,
    channel: options.channel ?? 'web',
    threadId,
    replyToMessageId: options.replyToMessageId,
    seenMessageId: options.seenMessageId,
    hasAttachments,
    signal: arrival,
  });
}

type TaskReply = (
  client: PoolClient,
  threadId: string,
  messageId: string,
) => Promise<
  | { id: string; session_id: string; background: boolean; record(turnId: string): Promise<void> }
  | undefined
>;

/*
 * An answer to a question a scheduled turn asked.
 *
 * The turn that asked is put back in the queue rather than a second turn being opened beside it,
 * and the answer authorizes the one call the turn had refused before it asked - bound to that
 * call's action, target and argument digest, so a retry of anything else finds nothing. When the
 * turn refused more than one call the answer authorizes none of them: the turn still resumes, and
 * the retry meets the gate and asks again. A second question with the same set of refused calls
 * behind it ends the turn with a sentence, because the person has answered once already.
 */
export async function answerScheduledQuestion(
  client: PoolClient,
  input: {
    ownerId: string;
    threadId: string;
    turnId: string;
    questionMessageId: string;
    previousSignature: string | null;
    previousHistory: string | null;
  },
) {
  const { ownerId, threadId, turnId, questionMessageId, previousSignature, previousHistory } =
    input;
  const blocked = (
    await client.query<{ tool: string; target: string; args: Record<string, unknown> | null }>(
      `SELECT tool,target,args FROM pending_tool_calls
       WHERE owner_id=$1 AND turn_id=$2 AND status='refused' ORDER BY tool,target,call_id`,
      [ownerId, turnId],
    )
  ).rows.map((row) => ({ tool: row.tool, target: row.target, args: row.args ?? {} }));
  const decision = questionGrant({ blocked, previousSignature, history: previousHistory });
  if (decision.kind === 'again') {
    await client.query(
      "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text) VALUES($1,$2,$3,$4,'assistant',$5)",
      [randomUUID(), ownerId, threadId, turnId, questionAgainSentence],
    );
    /*
     * `gave_up`, not `succeeded`: this turn did not do what it was asked and it says so. A turn
     * recorded as finished would be indistinguishable from one that did the work, which is the
     * defect #1731 introduces this status to close - so this path must not reopen it.
     */
    await client.query(
      `UPDATE turns SET status='gave_up',waiting_reason=NULL,finished_at=now()
       WHERE id=$1 AND owner_id=$2 AND status='waiting'`,
      [turnId, ownerId],
    );
    await insertEvent(
      client,
      turnId,
      'gave_up',
      'The turn finished without doing what it was asked to do.',
    );
    return;
  }
  /*
   * The resume comes first, and the grant is written only if it happened.
   *
   * The other order writes an approval for a turn that is no longer waiting - answered late, or
   * stopped in the meantime - and the update then matches nothing. What is left behind is an
   * approved approval for work that will never run, alive for thirty minutes and matchable by
   * action, target and digest. An approval that cannot tell whether its subject still exists is
   * not an approval.
   */
  const resumed = await client.query(
    `UPDATE turns SET status='queued',started_at=NULL,lease_expires_at=NULL,fence_token=fence_token+1,
       start_after=NULL,waiting_reason=NULL,question_grant_key=$3,question_grant_history=$4
     WHERE id=$1 AND owner_id=$2 AND status='waiting' AND waiting_reason='question'
     RETURNING id`,
    [turnId, ownerId, blockedSignature(blocked), questionHistory(previousHistory, blocked)],
  );
  if (!resumed.rows.length) return;
  if (decision.kind === 'grant')
    await client.query(
      `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,status,confirmation_message_id,target,expires_at,args_digest)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,'approved',$7,$8,now()+interval '30 minutes',$9)`,
      [
        randomUUID(),
        ownerId,
        threadId,
        turnId,
        decision.call.tool,
        JSON.stringify(decision.call.args),
        questionMessageId,
        decision.call.target,
        argsDigest(decision.call.args),
      ],
    );
}

export async function submitUserMessage(
  text: string,
  attachments: Artifact[] = [],
  options: SubmitUserMessageOptions = {},
  confirmAction?: ConfirmAction,
  taskReply?: TaskReply,
  onAccepted?: (channel: string) => void,
): Promise<SubmitUserMessageResult> {
  const stop = options.stopSignal ?? stopSignal();
  validateSource(options.sourceId, options.channel);
  const channel = options.channel ?? 'web';
  const confirmation = {
    text,
    displayText: options.displayText,
    channel,
    replyToMessageId: options.replyToMessageId,
    seenMessageId: options.seenMessageId,
    clientMessageId: options.clientMessageId,
    sourceId: options.sourceId,
    hasAttachments: attachments.length > 0 || Boolean(options.prepareAttachments),
  };
  if (
    options.approvalAnswer &&
    (options.questionAnswer ||
      !options.replyToMessageId ||
      !text.trim() ||
      confirmation.hasAttachments)
  )
    throw httpError('Answer the approval with the button you chose.', 400);
  const answer = options.questionAnswer
    ? undefined
    : options.approvalAnswer
      ? options.approvalAnswer
      : options.client
        ? options.answer
        : await readAnswer(text, confirmation.hasAttachments, options, confirmAction, stop);
  let inserted = false;
  const markInserted = () => {
    inserted = true;
    options.onInserted?.();
  };
  const submit = async (client: PoolClient): Promise<SubmitUserMessageResult> => {
    const thread = await lockThread(client);
    if (options.threadId !== undefined && options.threadId !== thread.id)
      throw httpError('This conversation has been reset. Reload it before continuing.');
    if (options.clientMessageId) {
      const previous = (
        await client.query(
          'SELECT id,owner_id,role,text,display_text,audio_caption,thread_id,turn_id,attachments,reply_to_message_id,reply_quote,question_answer,card_choice,approval_answer,(SELECT a.id FROM approvals a WHERE a.execution_turn_id=messages.turn_id AND a.owner_id=messages.owner_id LIMIT 1) AS approval_id FROM messages WHERE id=$1',
          [options.clientMessageId],
        )
      ).rows[0];
      if (previous) {
        if (
          previous.owner_id !== ownerId ||
          previous.role !== 'user' ||
          previous.thread_id !== thread.id ||
          previous.text !== text ||
          previous.display_text !== (options.displayText ?? null) ||
          previous.audio_caption !== (options.audioCaption ?? null) ||
          previous.reply_to_message_id !== (options.replyToMessageId ?? null) ||
          previous.reply_quote !== (options.replyQuote ?? null) ||
          JSON.stringify(previous.question_answer) !==
            JSON.stringify(options.questionAnswer ?? null) ||
          Boolean(previous.card_choice) !== Boolean(options.cardChoice) ||
          previous.approval_answer !== (options.approvalAnswer?.approved ?? null) ||
          (options.approvalAnswer && previous.approval_id !== options.approvalAnswer.approvalId) ||
          JSON.stringify((previous.attachments as Artifact[]).map((item) => item.id)) !==
            JSON.stringify(attachments.map((item) => item.id))
        )
          throw messageIdInUse();
        return { threadId: thread.id, turnId: previous.turn_id, messageId: previous.id };
      }
    }
    if (options.sourceId) {
      const prior = (
        await client.query('SELECT id,message_id FROM turns WHERE owner_id=$1 AND source_id=$2', [
          ownerId,
          options.sourceId,
        ])
      ).rows[0];
      if (prior) return { threadId: thread.id, turnId: prior.id, messageId: prior.message_id };
    }
    await messageIntakeSignal(stop, { ...options, threadId: thread.id }, client);
    await assertReplyTarget(client, thread.id, options.replyToMessageId);
    let questionTurnId: string | undefined;
    let choiceQuestion:
      | {
          id: string;
          session_id: string;
          background: boolean;
          source: string;
          question_grant_key: string | null;
          question_grant_history: string | null;
        }
      | undefined;
    if (options.questionAnswer !== undefined) {
      const submitted = questionAnswerSchema.parse(options.questionAnswer);
      if (
        !options.replyToMessageId ||
        !text.trim() ||
        (options.prompt !== undefined && options.prompt !== text)
      )
        throw httpError('Answer the question with the text you want to send.', 400);
      const question = (
        await client.query(
          `SELECT u.id,u.session_id,u.background,u.source,u.question_grant_key,u.question_grant_history,m.answer_choices FROM messages m
          JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
          WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND ${pendingAnswerChoicesSql}`,
          [options.replyToMessageId, ownerId, thread.id],
        )
      ).rows[0];
      if (!question)
        throw Object.assign(httpError('This question is no longer waiting for an answer.', 409), {
          code: 'question_unavailable',
        });
      const choices = answerChoicesSchema.parse(question.answer_choices);
      if ('choiceIds' in submitted) {
        const ids = new Set(submitted.choiceIds);
        const selected = choices.options.filter((option) => ids.has(option.id));
        if (
          ids.size !== submitted.choiceIds.length ||
          selected.length !== ids.size ||
          (!choices.multiple && (selected.length !== 1 || submitted.custom)) ||
          (submitted.custom ? !writtenAnswer(selected, text) : text !== choiceAnswerText(selected))
        )
          throw httpError('Choose an available answer or write your own.', 400);
      }
      choiceQuestion = question;
      /*
       * A question a scheduled turn asked is answered into that turn: the answer resumes the turn
       * that asked instead of opening a second one beside it, which would run the same action and
       * ask the person again for something they have just approved.
       */
      if (question.source === 'schedule') questionTurnId = question.id;
    }
    if (
      options.replyQuote !== undefined &&
      (!options.replyToMessageId || !options.replyQuote.trim() || options.replyQuote.length > 4000)
    )
      throw httpError('Select a passage of 4,000 characters or fewer.');
    const live = !stop.aborted;
    const confirmed =
      options.questionAnswer || !live
        ? undefined
        : await confirmAction?.accept(
            client,
            {
              ...confirmation,
              threadId: thread.id,
              answer,
              ...(options.approvalAnswer ? { clicked: true } : {}),
            },
            markInserted,
          );
    await assertReplyTarget(client, thread.id, options.replyToMessageId, true);
    if (confirmed && 'turnId' in confirmed) return confirmed;
    if (options.approvalAnswer)
      throw Object.assign(httpError('This approval is no longer waiting for an answer.', 409), {
        code: 'approval_unavailable',
      });
    await localArtifacts.retainArtifacts(
      attachments.map((attachment) => attachment.id),
      client,
    );
    const messageId = options.clientMessageId ?? randomUUID();
    /* An answer to a scheduled turn's question keeps that turn's id; anything else opens a turn. */
    const turnId = questionTurnId ?? randomUUID();
    const taskTarget =
      live &&
      options.replyToMessageId &&
      (await taskReply?.(client, thread.id, options.replyToMessageId));
    const question = live
      ? taskTarget ||
        choiceQuestion ||
        confirmed?.waiting ||
        (
          await client.query(
            `SELECT u.id,u.session_id,u.background FROM turns u JOIN messages m ON m.turn_id=u.id AND m.owner_id=u.owner_id
       WHERE u.owner_id=$1 AND u.thread_id=$2 AND (u.channel=$3 OR $4::uuid IS NOT NULL) AND u.status='waiting' AND u.waiting_reason='question'
         AND m.role='assistant' AND (($4::uuid IS NOT NULL AND m.id=$4) OR ($4::uuid IS NULL AND u.session_id=$2))
         AND m.id=(SELECT q.id FROM messages q WHERE q.turn_id=u.id AND q.owner_id=u.owner_id AND q.role='assistant' ORDER BY q.created_at DESC,q.id DESC LIMIT 1)
         AND NOT ${laterSupersedingTurnSql}
       ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
            [ownerId, thread.id, channel, options.replyToMessageId ?? null],
          )
        ).rows[0]
      : undefined;
    const sessionId = question?.session_id ?? thread.id;
    const coalesce =
      live &&
      burstCoalesceMs > 0 &&
      !question &&
      !options.questionAnswer &&
      !options.approvalAnswer &&
      sessionId === thread.id &&
      !String(options.sourceId ?? '').startsWith('reaction-reply:');
    const startAfter = coalesce ? new Date(Date.now() + burstCoalesceMs) : null;
    const resuming = Boolean(choiceQuestion && choiceQuestion.source === 'schedule');
    if (!resuming)
      await client.query(
        `INSERT INTO turns(id,owner_id,thread_id,source,source_id,message_id,prompt,channel,session_id,background,parent_turn_id,status,finished_at,withdrawn,start_after,received_at)
       VALUES($1,$2,$3,'user',$4,$5,$6,$7,$8,$9,$10,$11,CASE WHEN $11='cancelled' THEN now() END,$11='cancelled',
         COALESCE($12,(SELECT max(t.start_after) FROM turns t WHERE t.owner_id=$2 AND t.session_id=$8 AND t.start_after>now())),now())`,
        [
          turnId,
          ownerId,
          thread.id,
          options.sourceId ?? null,
          messageId,
          options.prompt ?? text,
          channel,
          sessionId,
          question?.background ?? false,
          question?.id ?? null,
          live ? 'queued' : 'cancelled',
          startAfter,
        ],
      );
    if (taskTarget && !resuming) await taskTarget.record(turnId);
    if (live) {
      await confirmAction?.close(client, sessionId, turnId);
      if (
        choiceQuestion &&
        options.replyToMessageId &&
        options.questionAnswer &&
        'choiceIds' in options.questionAnswer
      ) {
        await client.query(
          `UPDATE card_interactions SET status='selected',selected_option_ids=$3::jsonb,updated_at=now()
           WHERE owner_id=$1 AND message_id=$2 AND status='open'`,
          [ownerId, options.replyToMessageId, JSON.stringify(options.questionAnswer.choiceIds)],
        );
      } else {
        await cardInteractions.supersedeSession(client, sessionId, turnId, 'superseded');
      }
    }
    const prepared = (await options.prepareAttachments?.(client, thread.id)) ?? [];
    await client.query(
      "INSERT INTO messages(id,owner_id,role,text,display_text,thread_id,turn_id,attachments,reply_to_message_id,reply_quote,audio_caption,question_answer,card_choice) VALUES($1,$2,'user',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
      [
        messageId,
        ownerId,
        text,
        options.displayText ?? null,
        thread.id,
        turnId,
        JSON.stringify([...attachments, ...prepared]),
        options.replyToMessageId ?? null,
        options.replyQuote ?? null,
        options.audioCaption ?? null,
        options.questionAnswer ? JSON.stringify(options.questionAnswer) : null,
        options.cardChoice === true,
      ],
    );
    if (resuming && choiceQuestion && options.replyToMessageId)
      await answerScheduledQuestion(client, {
        ownerId,
        threadId: thread.id,
        turnId,
        questionMessageId: options.replyToMessageId,
        previousSignature: choiceQuestion.question_grant_key,
        previousHistory: choiceQuestion.question_grant_history,
      });
    if (live) await sendDrain(client, thread.id, startAfter ?? undefined);
    markInserted();
    ack({ ownerId, threadId: thread.id, turnId });
    return { threadId: thread.id, turnId, messageId };
  };
  let result: SubmitUserMessageResult;
  try {
    const persist = async (client: PoolClient) => {
      const result = await submit(client);
      await options.persistSubmission?.(client, result);
      return result;
    };
    result = options.client ? await persist(options.client) : await transaction(persist, pool);
  } catch (error) {
    const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
    if (options.clientMessageId && code === '23505' && constraint === 'messages_pkey')
      throw messageIdInUse();
    throw error;
  }
  if (!options.client && inserted) {
    try {
      onAccepted?.(channel);
    } catch {}
  }
  if (!options.client) refresh();
  return result;
}

async function withdraw(client: PoolClient, turnIds: string[], wholeRequest: boolean) {
  if (!turnIds.length) return;
  await client.query(
    `WITH RECURSIVE line(id,parent,session_id,start) AS (
       SELECT id,parent_turn_id,session_id,id FROM turns WHERE owner_id=$2 AND id=ANY($1::uuid[])
       UNION
       SELECT p.id,p.parent_turn_id,p.session_id,l.start FROM line l
       JOIN turns p ON $3 AND p.id=l.parent AND p.owner_id=$2 AND p.session_id=l.session_id)
     UPDATE turns t SET withdrawn=true FROM line l
     WHERE t.id=l.id AND EXISTS(SELECT 1 FROM line said JOIN turns c ON c.id=said.id WHERE said.start=l.start
       AND (c.message_id IS NOT NULL OR EXISTS(SELECT 1 FROM messages m WHERE m.owner_id=c.owner_id AND m.turn_id=c.id AND m.role='user')))`,
    [turnIds, ownerId, wholeRequest],
  );
}

/**
 * End turns as cancelled, and write the line that says why, in the same transaction.
 *
 * Every cancellation in the engine is the same two facts - the row moved and the owner is owed a
 * sentence - and the ones written apart are how a turn ends up cancelled with nothing on its record
 * to explain it. The status guard belongs to the caller, because a cancel that matches nothing must
 * not write a sentence about a turn that never moved.
 */
export async function cancelTurn(
  client: PoolClient,
  turnIds: readonly string[],
  reason: string,
  options: {
    statuses?: readonly string[];
    waitingReason?: string;
    /* A stopped worker's lease is cleared and its fence moved, so nothing writes after the stop. */
    lease?: boolean;
  } = {},
): Promise<{ id: string; session_id: string | null }[]> {
  if (!turnIds.length) return [];
  const cancelled = await client.query<{ id: string; session_id: string | null }>(
    `UPDATE turns SET status='cancelled',waiting_reason=NULL,finished_at=now()
       ${options.lease ? ',lease_expires_at=NULL,fence_token=fence_token+1' : ''}
     WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND status=ANY($3::text[])
       ${options.waitingReason ? 'AND waiting_reason=$4' : ''}
     RETURNING id,session_id`,
    options.waitingReason
      ? [
          ownerId,
          [...turnIds],
          [...(options.statuses ?? ['queued', 'running', 'waiting'])],
          options.waitingReason,
        ]
      : [ownerId, [...turnIds], [...(options.statuses ?? ['queued', 'running', 'waiting'])]],
  );
  for (const row of cancelled.rows) await insertEvent(client, row.id, 'cancelled', reason);
  return cancelled.rows;
}

export async function cancelTurns(
  client: PoolClient,
  threadId: string,
  scope: {
    sessionId?: string;
    background?: boolean;
    withdrawRequest?: boolean;
    /* The turns a run started, named by the prefix of their source id. */
    sourcePrefix?: string;
  } = {},
  analytics?: CaptureAnalytics,
  actor: 'owner' | 'agent' = 'owner',
) {
  const capture = snapshotAnalytics(analytics);
  if (!scope.sessionId && !scope.background) {
    nextStop.abort();
    nextStop = new AbortController();
  }
  const values = [
    threadId,
    ownerId,
    scope.sessionId ?? null,
    scope.background ?? false,
    scope.sourcePrefix ?? null,
  ];
  /*
   * A pre-filter, not the guard: this list also decides which approvals are settled and which
   * sessions are aborted below, so it is narrowed here. What actually cancels a row is the
   * `statuses` predicate inside `cancelTurn`'s UPDATE, which is the statement that can enforce it.
   */
  const candidates = await client.query<{ id: string; live: boolean }>(
    `SELECT u.id,u.status<>'waiting' OR NOT ${laterSupersedingTurnSql} AS live FROM turns u
     WHERE u.thread_id=$1 AND u.owner_id=$2 AND ($3::uuid IS NULL OR u.session_id=$3) AND (NOT $4 OR u.session_id<>$1)
       AND ($5::text IS NULL OR u.source_id LIKE $5 || '%') AND u.status IN ('queued','running','waiting')`,
    values,
  );
  const cancelledIds = candidates.rows.map(({ id }) => id);
  abortTurns(cancelledIds);
  afterCommit(client, () => abortTurns(cancelledIds));
  const current = {
    rows: await cancelTurn(
      client,
      cancelledIds,
      actor === 'agent'
        ? 'Stopped: the work was replaced before it finished.'
        : 'Stopped: you stopped this work before it finished.',
    ),
  };
  /*
   * An approval the owner confirmed whose execution turn is cancelled here will never run. Left
   * alone the row keeps saying 'confirmed' for ever: not done, not refused, not uncertain, and a
   * second request for the same action is refused because the row still looks pending. The owner
   * said yes and cannot tell whether it happened, so the row is settled where the cancel happens.
   */
  if (cancelledIds.length)
    await client.query(
      `UPDATE approvals a SET status='uncertain' FROM turns u
       WHERE u.id=a.execution_turn_id AND a.owner_id=$2 AND a.status='confirmed'
         AND u.owner_id=$2 AND u.id=ANY($1::uuid[])`,
      [cancelledIds, ownerId],
    );
  if (actor === 'owner' && scope.withdrawRequest !== false) {
    const stopped = new Set(current.rows.map((row) => row.id as string));
    await withdraw(
      client,
      candidates.rows.flatMap(({ id, live }) => (live && stopped.has(id) ? [id] : [])),
      true,
    );
  }
  const taskIds = (
    await client.query(
      `SELECT DISTINCT to_jsonb(u)->>'task_id' AS id FROM turns u
       WHERE u.thread_id=$1 AND u.owner_id=$2 AND ($3::uuid IS NULL OR u.session_id=$3) AND (NOT $4 OR u.session_id<>$1)
         AND ($5::text IS NULL OR u.source_id LIKE $5 || '%')
         AND to_jsonb(u)->>'task_id' IS NOT NULL`,
      values,
    )
  ).rows.map((row) => row.id);
  const tasks = taskIds.length
    ? (
        await client.query(
          "UPDATE tasks SET state='cancelled',closed_at=now(),updated_at=now() WHERE id=ANY($1::uuid[]) AND owner_id=$2 AND state='open' RETURNING title,session_id",
          [taskIds, ownerId],
        )
      ).rows.map((row) => ({ title: row.title as string, sessionId: row.session_id as string }))
    : [];
  if (tasks.length) {
    // A stopped task's folder says stopped, with the turn that was cancelled named in it.
    for (const id of taskIds) await recordTaskFolder(client, id as string);
    afterCommit(client, () => {
      for (const _task of tasks)
        capture?.({ event: 'task_finished', properties: { status: 'cancelled', actor } });
    });
  }
  /*
   * A task whose closing turn is cancelled here keeps its state and is only annotated.
   *
   * The close that committed was the agent's statement that the work was done, and the stop came
   * after it: undoing the close would resurrect the work the stop was meant to stop, and a stop that
   * re-drains the queue is a worse failure than the disagreement it would fix. So nothing reopens.
   * What the record gains is the disagreement itself - the task says done, the turn says cancelled,
   * and a line names the turn that closed it - because an invisible disagreement is the thing that
   * cannot be read afterwards. A task with no closing turn recorded is annotated the same way, and
   * its sentence says the record does not know rather than naming a turn: provenance that was never
   * written is not evidence for reopening, and it is not evidence for who closed it either.
   */
  if (cancelledIds.length) {
    /*
     * The annotation is best effort, and the check is a question rather than a caught error: a
     * failed query inside this transaction would abort it, and the rollback would take the
     * cancellation the caller asked for with it. A schema with no tasks table - a test's minimal
     * one, or a database from before tasks existed - has nothing to annotate.
     */
    const hasTasks = await client.query<{ present: boolean }>(
      `SELECT to_regclass('tasks') IS NOT NULL AS present`,
    );
    if (hasTasks.rows[0]?.present) {
      const kept = await client.query<{
        turn_id: string;
        title: string;
        closed_by_turn: string | null;
      }>(
        `SELECT DISTINCT u.id AS turn_id,t.title,t.closed_by_turn FROM turns u
         JOIN tasks t ON t.id=u.task_id AND t.owner_id=u.owner_id
         WHERE u.owner_id=$2 AND u.id=ANY($1::uuid[]) AND t.state='done'`,
        [cancelledIds, ownerId],
      );
      for (const row of kept.rows) {
        /*
         * Three cases, three sentences. `closed_by_turn` is a column added with this change, so
         * every task closed before it existed carries NULL there - which, on the day this lands, is
         * most of the closed tasks. NULL means the record does not say which turn closed it, and
         * that is a different fact from "another turn did": claiming a provenance nothing wrote
         * down would put a confident sentence on the majority of the table.
         */
        const closedBy = row.closed_by_turn;
        const sentence =
          closedBy === row.turn_id
            ? `Task "${row.title}" stays closed: this turn closed it, and this turn was then cancelled, so the task's done and this turn's cancelled disagree.`
            : closedBy
              ? `Task "${row.title}" stays closed: another turn closed it, and cancelling this one does not change the task.`
              : `Task "${row.title}" stays closed: the record does not say which turn closed it, and cancelling this one does not reopen it.`;
        await insertEvent(client, row.turn_id, 'task_close_kept', sentence);
      }
    }
  }
  return {
    tasks,
    ids: current.rows.map((row) => row.id as string),
    browsers: [
      ...new Set(
        current.rows.map((row) => row.session_id as string).filter((id) => id !== threadId),
      ),
    ],
  };
}

export function abortTurns(ids: string[]) {
  cancelTurnOperations(ids);
  for (const id of ids) running.get(id)?.abort();
}

export async function stopThread(analytics?: CaptureAnalytics) {
  const capture = snapshotAnalytics(analytics);
  const cancelled = await cancellationTransaction(
    async (client) => cancelTurns(client, (await lockThread(client)).id, {}, capture),
    pool,
  );
  abortTurns(cancelled.ids);
  refresh();
  return { browsers: cancelled.browsers };
}

export async function resetThread(expectedThreadId: string, analytics?: CaptureAnalytics) {
  const capture = snapshotAnalytics(analytics);
  const result = await cancellationTransaction(async (client) => {
    const thread = await lockThread(client);
    if (thread.id !== expectedThreadId)
      throw httpError('This conversation has changed. Reload it before clearing messages.');
    const cancelled = await cancelTurns(client, thread.id, {}, capture);
    await client.query('UPDATE threads SET archived_at=now(),updated_at=now() WHERE id=$1', [
      thread.id,
    ]);
    return { cancelled, previousThreadId: thread.id, threadId: (await activeThread(client)).id };
  }, pool);
  abortTurns(result.cancelled.ids);
  const { browsers } = result.cancelled;
  refresh();
  return {
    ok: true,
    threadId: result.threadId,
    previousThreadId: result.previousThreadId,
    browsers,
  };
}

export async function chatRecovery(threadId: string, database: Pool | PoolClient = pool) {
  const { rows } = await database.query<{ turnId: string }>(
    `SELECT u.id AS "turnId" FROM (
       SELECT id,status,context_exhausted,created_at FROM turns
       WHERE owner_id=$1 AND thread_id=$2 AND session_id=$2
       ORDER BY created_at DESC,id DESC LIMIT 1
     ) u JOIN threads th ON th.id=$2 AND th.owner_id=$1 AND th.archived_at IS NULL
     WHERE u.status='failed' AND u.context_exhausted
       AND u.created_at>COALESCE(th.chat_restarted_at,'-infinity')
       AND NOT EXISTS (SELECT 1 FROM turns active WHERE active.owner_id=$1 AND active.thread_id=$2
         AND active.session_id=$2 AND active.status IN ('queued','running'))`,
    [ownerId, threadId],
  );
  return rows[0];
}

export async function restartChatContext(threadId: string, turnId: string) {
  await transaction(async (client) => {
    if (
      (await lockThread(client)).id !== threadId ||
      (await chatRecovery(threadId, client))?.turnId !== turnId
    )
      throw httpError(
        'This chat no longer needs a context restart. Reload it before trying again.',
      );
    await client.query(
      'UPDATE threads SET chat_restarted_at=now(),updated_at=now() WHERE id=$1 AND owner_id=$2',
      [threadId, ownerId],
    );
  }, pool);
  refresh();
  return { ok: true };
}

export const chatClearedMessage =
  'Started a fresh chat. Your tasks, files, accounts and memory are still here. Previous messages are available in search.';

export async function clearChatContext(
  expectedThreadId: string | undefined,
  messageId: string,
  options: { channel?: string; client?: PoolClient; acknowledge?: boolean } = {},
): Promise<SubmitUserMessageResult> {
  const channel = options.channel ?? 'web';
  const clear = async (client: PoolClient) => {
    const thread = await lockThread(client);
    if (expectedThreadId !== undefined && expectedThreadId !== thread.id)
      throw httpError('This conversation changed. Reload it before starting a fresh chat.', 409);
    const previous = (
      await client.query(
        'SELECT m.owner_id,m.thread_id,m.turn_id,u.source_id,u.channel FROM messages m LEFT JOIN turns u ON u.id=m.turn_id WHERE m.id=$1',
        [messageId],
      )
    ).rows[0];
    if (previous) {
      if (
        previous.owner_id !== ownerId ||
        previous.thread_id !== thread.id ||
        previous.source_id !== `clear:${messageId}` ||
        previous.channel !== channel
      )
        throw httpError('This message ID was already used for another request.', 409);
      return { threadId: thread.id, turnId: previous.turn_id as string, messageId };
    }
    afterCommit(client, () => {
      const previous = chatStop;
      chatStop = new AbortController();
      previous.abort(clearedIntakeError());
    });
    await cancelTurns(client, thread.id, { sessionId: thread.id, withdrawRequest: false });
    const turnId = randomUUID();
    await client.query(
      `INSERT INTO turns(id,owner_id,thread_id,session_id,source,source_id,message_id,prompt,channel,status,finished_at)
       VALUES($1,$2,$3,$3,'user',$4,$5,'/clear',$6,'succeeded',now())`,
      [turnId, ownerId, thread.id, `clear:${messageId}`, messageId, channel],
    );
    await client.query(
      'UPDATE threads SET chat_restarted_at=clock_timestamp(),chat_cleared_at=clock_timestamp(),updated_at=now() WHERE id=$1 AND owner_id=$2',
      [thread.id, ownerId],
    );
    await client.query(
      "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text,created_at) VALUES($1,$2,$3,$4,'user','/clear',clock_timestamp())",
      [messageId, ownerId, thread.id, turnId],
    );
    if (options.acknowledge !== false)
      await client.query(
        "INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text,created_at) VALUES($1,$2,$3,$4,'assistant',$5,clock_timestamp())",
        [randomUUID(), ownerId, thread.id, turnId, chatClearedMessage],
      );
    afterCommit(client, refresh);
    return { threadId: thread.id, turnId, messageId };
  };
  return options.client ? clear(options.client) : cancellationTransaction(clear, pool);
}

export async function reactToAssistantMessage(
  messageId: string,
  reaction: MessageReaction | null,
  wake = true,
  messages: Pick<
    ReturnType<typeof createUserMessageService>,
    'answer' | 'submit' | 'accepted'
  > = createUserMessageService(),
  replyChannel?: string,
) {
  if (reaction !== null && !isMessageReaction(reaction))
    throw httpError('Choose one emoji reaction.', 400);
  validateSource(undefined, replyChannel);
  const arrival = stopSignal();
  const target =
    reaction && wake
      ? (
          await pool.query<{ channel: string }>(
            `SELECT COALESCE(u.channel,m.delivered_channel,'web') AS channel FROM messages m
             JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
             LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
             WHERE m.id=$1 AND m.owner_id=$2 AND m.role='assistant' AND th.archived_at IS NULL AND m.hidden_at IS NULL`,
            [messageId, ownerId],
          )
        ).rows[0]
      : undefined;
  const answer =
    reaction && wake && target
      ? await messages.answer(reaction, {
          channel: replyChannel ?? target.channel,
          replyToMessageId: messageId,
        })
      : undefined;
  let accepted: ((channel: string) => void) | undefined;
  let acceptedChannel: string | undefined;
  const result = await transaction(async (client) => {
    const thread = await lockThread(client);
    const message = (
      await client.query(
        `SELECT m.id,m.reaction,m.reaction_revision,COALESCE(u.channel,m.delivered_channel,'web') AS channel FROM messages m LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
         WHERE m.id=$1 AND m.owner_id=$2 AND m.role='assistant' AND m.thread_id=$3 AND m.hidden_at IS NULL`,
        [messageId, ownerId, thread.id],
      )
    ).rows[0];
    if (!message) throw httpError('Message not found.', 404);
    if (
      message.reaction === reaction ||
      (message.reaction && reaction && reactionEmoji(message.reaction) === reactionEmoji(reaction))
    )
      return { ok: true, reaction: message.reaction };
    const revision = message.reaction_revision + 1;
    if (reaction && wake) {
      const channel = replyChannel ?? message.channel;
      accepted = messages.accepted?.();
      await messages.submit(reaction, [], {
        sourceId: `reaction-reply:${messageId}:${revision}`,
        channel,
        client,
        replyToMessageId: messageId,
        answer,
        stopSignal: arrival,
      });
      acceptedChannel = channel;
    }
    const updated = await client.query(
      'UPDATE messages SET reaction=$2,reaction_revision=$3 WHERE id=$1 AND owner_id=$4 AND thread_id=$5 AND hidden_at IS NULL',
      [messageId, reaction, revision, ownerId, thread.id],
    );
    if (!updated.rowCount) throw httpError('Message not found.', 404);
    return { ok: true, reaction };
  }, pool);
  if (acceptedChannel) {
    try {
      accepted?.(acceptedChannel);
    } catch {}
  }
  refresh();
  return result;
}

export async function workOrigin(turnId: string, client: Pool | PoolClient = pool) {
  const row = (
    await client.query<{
      kind: WorkKind;
      task: ModelSelection | null;
      schedule: ModelSelection | null;
    }>(
      `SELECT ${workKindSql('cur')} AS kind,work_task.model AS task,work_schedule.model AS schedule
       FROM turns cur ${workOriginSql('cur')} WHERE cur.id=$1 AND cur.owner_id=$2`,
      [turnId, ownerId],
    )
  ).rows[0];
  return row && { kind: row.kind, task: row.task, schedule: row.schedule };
}

export async function resumeTurn(
  turnId: string,
  sourceId: string,
  prompt: string,
  pendingOnly = false,
  client?: PoolClient,
) {
  const create = async (client: PoolClient) => {
    await lockThread(client);
    const turn = (
      await client.query(
        `WITH RECURSIVE copied AS (
           SELECT id,parent_turn_id,session_id,source,withdrawn FROM turns WHERE id=$1 AND owner_id=$2
           UNION
           SELECT p.id,p.parent_turn_id,p.session_id,p.source,p.withdrawn FROM turns p JOIN copied c
             ON c.source='resume' AND p.id=c.parent_turn_id AND p.session_id=c.session_id WHERE p.owner_id=$2
         )
         SELECT u.channel,u.status,u.background,u.prompt,u.session_id,
           EXISTS(SELECT 1 FROM copied WHERE withdrawn) AS withdrawn,th.archived_at IS NULL AS active FROM turns u JOIN threads th ON th.id=u.thread_id
         WHERE u.id=$1 AND u.owner_id=$2`,
        [turnId, ownerId],
      )
    ).rows[0];
    if (pendingOnly && (!turn?.active || !['running', 'waiting'].includes(turn.status)))
      return false;
    await enqueueTurn(
      turn?.background && !turn.withdrawn ? `${prompt}\nThe request was: ${turn.prompt}` : prompt,
      {
        source: 'resume',
        sourceId,
        channel: turn?.channel ?? 'web',
        background: turn?.background ?? false,
        sessionId: turn?.session_id,
        parentTurnId: turnId,
        client,
      },
    );
    return true;
  };
  const resumed = client ? await create(client) : await transaction(create, pool);
  if (resumed && !client) refresh();
  return resumed;
}

/**
 * Settle every turn held on the model on this computer.
 *
 * A held turn is a `waiting` row with reason `model`, so it holds no lease and no wall clock: its
 * execution ended where it would have started. Ready resumes each one as an ordinary resume turn, in
 * the order the messages were sent; a phase that stopped trying ends each one as failed with the
 * phase's own sentence, because a hold that never ends is worse than a card, since the person cannot
 * tell it from a slow answer.
 *
 * The reason is rewritten before the work so a second settle cannot settle the same turn twice.
 */
export async function releaseHeldTurns(settle: { ready: true } | { message: string }) {
  const { rows } = await pool.query<{ id: string; prompt: string; thread_id: string }>(
    `SELECT id,prompt,thread_id FROM turns
      WHERE owner_id=$1 AND status='waiting' AND waiting_reason='model'
      ORDER BY created_at,id`,
    [ownerId],
  );
  let settled = 0;
  for (const row of rows) {
    const claimed = await pool.query(
      `UPDATE turns SET waiting_reason=$3
        WHERE id=$1 AND owner_id=$2 AND status='waiting' AND waiting_reason='model'`,
      [row.id, ownerId, 'ready' in settle ? 'model-resumed' : 'model-failed'],
    );
    if (!claimed.rowCount) continue;
    settled += 1;
    if ('ready' in settle) {
      await resumeTurn(row.id, `model:${row.id}`, row.prompt, true);
      continue;
    }
    /*
     * The status, the turn's own record of it and the line the owner is owed, in one transaction.
     * A failure written beside the path that records the turn is how a turn ends up failed with no
     * event row and, when the second write fails, with no line either - and the sweep should never
     * have to find one of these.
     */
    await transaction(async (client) => {
      const failed = await client.query(
        `UPDATE turns SET status='failed',finished_at=now() WHERE id=$1 AND owner_id=$2 AND status='waiting' RETURNING id`,
        [row.id, ownerId],
      );
      if (!failed.rowCount) return;
      await insertEvent(client, row.id, 'failed', settle.message);
      await insertAssistantMessage(
        client,
        { threadId: row.thread_id, turnId: row.id },
        settle.message,
      );
    }, pool);
  }
  if (settled) refresh();
  return settled;
}

export async function resumeAfterPayment(turnId: string, prompt: string, client?: PoolClient) {
  await resumeTurn(turnId, `credentials:${turnId}`, prompt, true, client);
}

export const activeHandoffSql = `u.status='waiting' AND u.waiting_reason='question' AND u.handoff_browser_id IS NOT NULL
    AND NOT ${laterSupersedingTurnSql}`;

export async function resumeAfterHandoff(turnId: string) {
  const resumed = await transaction(async (client) => {
    await lockThread(client);
    const open = await client.query(
      `SELECT 1 FROM turns u JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id
       WHERE u.owner_id=$1 AND u.id=$2 AND th.archived_at IS NULL AND ${activeHandoffSql}`,
      [ownerId, turnId],
    );
    return (
      Boolean(open.rowCount) &&
      resumeTurn(
        turnId,
        `handoff:${turnId}`,
        'The owner returned control of the browser you handed them. Look at the current page to see what they did there, if anything, then continue the request.',
        false,
        client,
      )
    );
  }, pool);
  if (resumed) refresh();
  return resumed;
}

export function resumeAfterConnection(turnId: string, service: string) {
  return resumeTurn(
    turnId,
    `connection:${turnId}`,
    `The ${service} connection is ready. Continue the request.`,
    true,
  );
}

export async function initializeThreads() {
  stopping = false;
  boss.on('error', (error) => logFailure('thread_queue_failed', error));
  await boss.start();
  await boss.createQueue(queue);
}

/**
 * What the turn's own event says about a turn that finished without the action it was asked for.
 * A claim with no tool behind it and an admission that it did not happen are both unfinished work,
 * and the record says which one it was.
 */
function unconfirmedEvent(stored: string) {
  // The row can hold the claims themselves; naming them is the difference between a line the
  // Owner can judge and one that only says something was not confirmed.
  const claim = unverifiedClaimView(stored);
  if (claim) return unverifiedClaimLine(claim);
  try {
    return (JSON.parse(stored) as { kind?: string }).kind === 'gave-up'
      ? 'Turn finished without doing what it was asked to do.'
      : 'Turn finished without a confirmed action.';
  } catch {
    return 'Turn finished without a confirmed action.';
  }
}

async function finishTurn(
  client: PoolClient,
  turnId: string,
  status: string,
  fields: {
    waitingReason?: string;
    error?: string;
    handoffBrowserId?: string;
    contextExhausted?: boolean;
    unverifiedClaim?: string;
    stopCause?: string;
    /*
     * The reason a turn stopped is written with the status, not after it. Written afterwards it is
     * a second statement that can fail on its own, which leaves a failed row whose reason exists
     * nowhere - the exact shape the sweep then has to guess at.
     */
    stopReason?: string;
  } = {},
) {
  const updated = await client.query<{ id: string; task_id: string | null }>(
    "UPDATE turns SET status=$2,waiting_reason=$3,error=$4,handoff_browser_id=$5,context_exhausted=$6,unverified_claim=COALESCE($7,unverified_claim),stop_cause=COALESCE($8,stop_cause),stop_reason=COALESCE($9,stop_reason),lease_expires_at=NULL,fence_token=fence_token+1,finished_at=now(),complete_at=COALESCE(complete_at,now()) WHERE id=$1 AND status='running' RETURNING id,to_jsonb(turns)->>'task_id' AS task_id",
    [
      turnId,
      status,
      fields.waitingReason ?? null,
      fields.error ?? null,
      fields.handoffBrowserId ?? null,
      fields.contextExhausted ?? false,
      fields.unverifiedClaim ?? null,
      fields.stopCause ?? null,
      fields.stopReason ?? null,
    ],
  );
  if (updated.rowCount) {
    // The file is a view of the row that just moved, written in the same transaction: a turn that
    // did not reach this statement has no folder line either.
    const taskId = updated.rows[0]?.task_id;
    if (taskId) await recordTaskFolder(client, taskId);
    /*
     * A give-up already wrote its own row, with its own sentence, before this ran - and it writes
     * only when the run sent something, so a silent give-up stays one row rather than two. Writing
     * the status row here as well is what put two `gave_up` rows on one turn, which is the exact
     * thing that record's own comment says must never happen.
     */
    if (status !== 'gave_up')
      await insertEvent(
        client,
        turnId,
        status,
        status === 'succeeded'
          ? fields.unverifiedClaim
            ? unconfirmedEvent(fields.unverifiedClaim)
            : 'Turn finished.'
          : status === 'waiting'
            ? 'Waiting for your input.'
            : (fields.error ?? status),
      );
  }
  return Boolean(updated.rowCount);
}

/**
 * The outcome a turn's own row records, for a turn whose ending could not be written.
 *
 * `finishTurn` only updates a running row, so a Stop or a lost lease that ended the turn first
 * leaves the row as the only record of how it ended. Reading it back keeps a turn the database
 * cancelled out of the succeeded count.
 */
async function storedTurnOutcome(
  turnId: string,
): Promise<Extract<AnalyticsEvent, { event: 'turn_completed' }>['properties']['outcome']> {
  const status = (
    await pool.query<{ status: string }>('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [
      turnId,
      ownerId,
    ])
  ).rows[0]?.status;
  if (status === 'gave_up') return 'gave_up';
  if (status === 'succeeded' || status === 'cancelled' || status === 'interrupted') return status;
  if (status === 'waiting') return 'waiting_user';
  return 'failed';
}

const interrupted = 'Interrupted.';

function interruption(paused: boolean, desktop: boolean | undefined) {
  if (!paused)
    return {
      reason: 'It stopped partway because Mute was closed or restarted while it was running',
    };
  return desktop
    ? {
        reason:
          'It stopped partway because Mute was paused for more than a minute, usually because this computer went to sleep',
        link: 'server' as const,
      }
    : { reason: 'It stopped partway because Mute was paused for more than a minute' };
}

const offlineCause =
  /\(transport cause: (ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN)\)\s*\[request phase: [^\]]*\]$/;
const offlineHint = `Scheduled tasks run only while this computer is awake and online. To keep them running while it sleeps, [run Mute on a server](https://nod.n8n.io/docs/deploy/self-host/).`;

function offlineFailure(error: unknown, provider: string | undefined) {
  if (
    !(error instanceof ModelRequestError) ||
    ['compatible', 'azure', 'amazon-bedrock'].includes(String(provider))
  )
    return;
  const code = offlineCause.exec(error.message)?.[1];
  if (!code) return;
  const name =
    (modelProviderNames as Record<string, string>)[provider ?? ''] ?? 'the model provider';
  return {
    reason: `Mute couldn't reach ${name} because this computer had no internet connection`,
    code,
  };
}

let scheduleRunNotices = false;

async function scheduleRunNotice(
  client: PoolClient,
  turnId: string,
  run: Pick<ScheduleRunPresentation, 'outcome' | 'reason' | 'code' | 'link'>,
) {
  scheduleRunNotices ||= Boolean(
    (
      await client.query(
        "SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('schedule_runs') AND attname='notice_shown'",
      )
    ).rowCount,
  );
  if (!scheduleRunNotices) return;
  const row = (
    await client.query<{
      scheduleId: string;
      revision: number;
      title: string;
      dueAt: Date;
      startedAt: Date;
      skipped: ScheduleRunPresentation['skipped'];
      timeZone: string;
      nextRunAt: Date | null;
    }>(
      `UPDATE schedule_runs r SET notice_shown=true FROM turns u, schedules s
       WHERE u.id=$1 AND u.owner_id=$2 AND r.owner_id=u.owner_id AND r.turn_id=u.session_id AND NOT r.notice_shown
         AND s.id=r.schedule_id AND s.owner_id=r.owner_id
         AND ${run.outcome === 'failed' ? 'u.id=u.session_id' : "(jsonb_array_length(r.skipped)>0 OR r.created_at-r.scheduled_for>interval '10 minutes')"}
       RETURNING r.schedule_id AS "scheduleId",r.schedule_revision AS revision,r.title,r.scheduled_for AS "dueAt",r.created_at AS "startedAt",
         r.skipped,r.time_zone AS "timeZone",CASE WHEN s.enabled THEN s.next_run_at END AS "nextRunAt"`,
      [turnId, ownerId],
    )
  ).rows[0];
  if (!row) return;
  return presentationSchema.parse({
    version: 1,
    type: 'schedule-run',
    title: row.title.slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''),
    sources: [],
    scheduleId: row.scheduleId,
    revision: row.revision,
    dueAt: row.dueAt.toISOString(),
    startedAt: row.startedAt.toISOString(),
    skipped: row.skipped,
    timeZone: row.timeZone,
    ...(run.outcome === 'failed' && row.nextRunAt
      ? { nextRunAt: row.nextRunAt.toISOString() }
      : {}),
    ...Object.fromEntries(Object.entries(run).filter(([, value]) => value !== undefined)),
  });
}

/**
 * The text the owner reads for a failed turn, and the road it failed on as a field.
 *
 * The bit travels beside the sentence rather than only inside it: a card built by matching the
 * phrase stops appearing the day someone rewords the phrase, and nothing fails when it does. The
 * phrase is still there, because the card is drawn from text on the other side of the wire.
 */
export function failureParts(error: unknown) {
  let text = error instanceof Error ? error.message || error.name : String(error);
  let localRoad = false;
  if (error instanceof ModelRequestError) {
    // A size refusal names the connection, the model behind it and a paid upsell. The
    // Owner reads one plain sentence; the provider's own words go to the log.
    if (requestTooLong(text))
      console.error(
        JSON.stringify({
          event: 'request_over_provider_limit',
          detail: redactSecretText(text).slice(0, 2_000),
        }),
      );
    // The owner reads one plain sentence for a size refusal; the provider's own words stay in
    // The log line above, and in every structured field that records them.
    const tooLong = requestTooLong(text);
    text = tooLong ?? modelFailureReason(text);
    // The record's own bit is the only thing that knows this ran on the model on this computer, and
    // the card is built from this sentence. A size refusal keeps its own sentence: that is a fact
    // about the message, not about the road.
    if (error.failure?.localRoad && !tooLong && error.failure.kind !== 'context_too_large') {
      text = localRoadFailureText(text);
      localRoad = true;
    }
  }
  const advice = error instanceof ModelRequestError ? modelFailureAdvice(text) : '';
  const safe = redactSecretText(text).trim().slice(0, 2_000);
  if (!advice || safe.length + advice.length >= 2_000)
    return { text: safe || 'Unknown error.', advised: false, localRoad };
  return { text: `${safe} ${advice}`, advised: true, localRoad };
}

function failureText(error: unknown) {
  return failureParts(error).text;
}

function hostFailure(error: unknown) {
  for (const value of [error, (error as { cause?: unknown } | null | undefined)?.cause]) {
    const { code, address, syscall } = (value ?? {}) as {
      code?: unknown;
      address?: unknown;
      syscall?: unknown;
    };
    if (code === 'ENOSPC' || code === 'EDQUOT')
      return {
        expected: true,
        text: `This computer is out of disk space, so Mute couldn't save its work (${failureText(error)}). Free up some space, then reply to continue.`,
      };
    if (syscall === 'connect' && typeof address === 'string' && loopbackHost(address))
      return {
        expected: false,
        text: `Mute lost the connection to a service it runs on this computer (${failureText(error)}). Restart Mute, then reply to continue. If it keeps happening, restart this computer.`,
      };
  }
}

function errorType(error: unknown) {
  const name = !(error instanceof Error)
    ? undefined
    : error.name === 'Error'
      ? error.constructor.name
      : error.name;
  return (
    errorCode(error) ??
    (name && name !== 'Error' && /^[A-Z][A-Za-z]{0,39}Error$/.test(name) ? name : undefined)
  );
}

/**
 * Records why the clock stopped a turn, on the row that is still running. The timer no longer
 * calls this - it settles the row itself, and writes the reason last so that seeing the reason
 * means the row is settled and the person has been told. What still needs it is the backstop: a
 * process that died mid-turn leaves a running row, and this is how the reason reaches the sweep
 * that finds it.
 */
export async function recordClockStop(turnId: string, fenceToken: number | undefined) {
  await pool.query(
    `UPDATE turns SET stop_reason=$2
     WHERE id=$1 AND owner_id=$3 AND status='running'
       AND ($4::integer IS NULL OR fence_token=$4)`,
    [turnId, 'runtime_limit', ownerId, fenceToken ?? null],
  );
}

async function failTurn(
  turnId: string,
  present: ThreadDependencies['present'],
  error = interrupted,
  {
    next,
    failure,
    contextExhausted,
    cause,
    expected = false,
    type,
    stopCause,
    stopReason,
  }: {
    next?: string;
    failure?: 'model' | 'offline' | 'unknown';
    contextExhausted?: boolean;
    cause?: Pick<ScheduleRunPresentation, 'reason' | 'code' | 'link'>;
    expected?: boolean;
    type?: string;
    stopCause?: string;
    /**
     * Why something other than the turn's own work stopped it, written here rather than by a
     * separate call so the reason is published only once the row is settled and the person told.
     * Measured 2026-12-26: the timer wrote the reason on its own, a synchronous reader saw it
     * before the settle, and one run in four the settle that won was the lease sweep, which had
     * nobody to present to - so the reason was visible, the row was failed, and no message existed.
     */
    stopReason?: string;
  } = {},
) {
  const modelFailure = failure === 'model' || failure === 'offline';
  const failureStream = contextExhausted
    ? 'context-failure'
    : failure === 'offline'
      ? 'offline-failure'
      : modelFailure
        ? 'model-failure'
        : 'failure';
  const turn = await transaction(async (client) => {
    const thread = await lockThread(client);
    const turn = (
      await client.query<{
        thread_id: string;
        source: string;
        owner_started: boolean;
        task_id: string | null;
        work: string | null;
        latest_user_message_id: string | null;
        outside_action: 'none' | 'ran' | 'unknown';
        outside_done: { action?: string; outcome?: string | null; note?: string | null } | null;
        handed_off: boolean;
      }>(
        `${turnChainSql()}, origin AS (
          SELECT u.created_at,u.id FROM turns u JOIN chain c ON c.id=u.id
          ORDER BY u.created_at,u.id LIMIT 1
        ) SELECT u.thread_id,u.source,${ownerStarted()} AS owner_started,to_jsonb(u)->>'task_id' AS task_id,
         COALESCE((SELECT t.title FROM tasks t WHERE t.id=(to_jsonb(u)->>'task_id')::uuid AND t.owner_id=u.owner_id),
           CASE WHEN u.source='schedule' THEN split_part(u.prompt,E'\n',1) END) AS work,
         (SELECT m.id FROM messages m LEFT JOIN turns author ON author.id=m.turn_id AND author.owner_id=m.owner_id
          WHERE m.owner_id=$2 AND m.thread_id=u.thread_id AND m.role='user'
            AND (m.turn_id IN (SELECT id FROM chain)
              OR (author.created_at,author.id)<(SELECT created_at,id FROM origin)
              OR (author.id IS NULL AND m.created_at<(SELECT created_at FROM origin)))
          ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS latest_user_message_id
         ,CASE
           WHEN EXISTS (SELECT 1 FROM turns x JOIN chain c ON c.id=x.id WHERE x.outside_action_at IS NOT NULL)
             THEN 'unknown'
           WHEN EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
             WHERE a.owner_id=u.owner_id AND a.status IN ('confirmed','executing','uncertain'))
             THEN 'unknown'
           WHEN EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
             WHERE a.owner_id=u.owner_id AND (a.status='completed'
               OR (a.status='resolved' AND COALESCE(a.resolved_outcome,'')<>'did_not_run')))
             THEN 'ran'
           ELSE 'none'
         END AS outside_action
         ,(SELECT jsonb_build_object('action',a.action,'outcome',a.resolved_outcome,'note',a.resolved_note)
           FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
           WHERE a.owner_id=u.owner_id AND (a.status='completed'
             OR (a.status='resolved' AND COALESCE(a.resolved_outcome,'')<>'did_not_run'))
           ORDER BY a.created_at DESC LIMIT 1) AS outside_done
         ,(to_jsonb(u)->>'task_id' IS NULL
           AND EXISTS (SELECT 1 FROM messages m JOIN chain c ON c.id=m.turn_id WHERE m.owner_id=$2 AND m.role='user')
           AND NOT EXISTS (SELECT 1 FROM messages m JOIN chain c ON c.id=m.turn_id
             WHERE m.owner_id=$2 AND m.role='user'
               AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.owner_id=$2 AND t.source_message_id=m.id AND t.state='open'))) AS handed_off
         FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.status='running' FOR UPDATE`,
        [turnId, ownerId, thread.id],
      )
    ).rows[0];
    if (!turn) return;
    await finishTurn(client, turnId, 'failed', { error, contextExhausted, stopCause, stopReason });
    if (modelFailure) await withdraw(client, [turnId], false);
    const task = turn.task_id
      ? (
          await client.query(
            'UPDATE tasks SET updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING message_id',
            [turn.task_id, ownerId],
          )
        ).rows[0]
      : undefined;
    return { ...turn, taskMessageId: task?.message_id as string | undefined };
  }, pool);
  if (!turn) return false;
  /*
   * The reason now travels with the status in the one UPDATE that settles the row (finishTurn
   * above), so a failed turn cannot exist with its reason lost to a second write. That reverses the
   * old order on purpose: the reason used to be written last so that seeing it meant the notice had
   * been written too, and it could instead be lost for ever when the second statement failed. A
   * reason without its notice is recoverable - reconcileFailedNotices finds exactly that row and
   * records it as notice_lost - and a reason lost is not.
   */
  const withReason = async (settled: boolean) => settled;
  if (!turn.owner_started && !turn.work) return withReason(true);
  if (error === interrupted && turn.handed_off) return withReason(true);
  const work = turn.owner_started && !turn.task_id ? undefined : (turn.work ?? undefined);
  const owed = failureLineOwed({ task_id: turn.task_id, work, source: turn.source });
  const presented = modelFailure
    ? undefined
    : await present?.(
        turn.thread_id,
        error === interrupted
          ? {
              kind: 'interrupted',
              outsideAction: turn.outside_action,
              ...(turn.outside_done ? { outsideDone: turn.outside_done } : {}),
              ...(work ? { work } : {}),
            }
          : { kind: 'failed', error, ...(next ? { next } : {}), ...(work ? { work } : {}) },
        undefined,
        turnId,
      ).catch(() => undefined);
  const body =
    typeof presented === 'string' && presented.trim()
      ? presented
      : error === interrupted
        ? `I was interrupted before I finished${work ? ` “${work}”` : ''}. ${interruptedOutside(turn.outside_action, turn.outside_done)}`
        : `I couldn't finish ${work ? `“${work}”` : 'this'}. ${error}${next && (work || failure !== 'offline') ? ` ${next}` : ''}`;
  const message =
    failure === 'model'
      ? `${body}\n\n[Change the model or check its connection in ${appPages['/settings/models']}](/settings/models).`
      : body;
  await transaction(async (client) => {
    if ((await lockThread(client)).id !== turn.thread_id) {
      // The turn's thread is no longer the owner's live one: they started a fresh conversation.
      logFailure(
        'turn_failure_thread_closed',
        new Error('The failed turn is in a closed thread.'),
        { threadId: turn.thread_id, turnId },
      );
      return;
    }
    const current = await client.query(
      `SELECT u.id FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.thread_id=$3
       AND status='failed' AND error=$7
       AND ((NOT $6::boolean AND (SELECT id FROM messages WHERE owner_id=$2 AND thread_id=$3 AND role='user'
            ORDER BY created_at DESC,id DESC LIMIT 1) IS NOT DISTINCT FROM $5::uuid)
         OR ($6::boolean AND NOT ${laterSupersedingTurnSql}))
       AND NOT EXISTS (SELECT 1 FROM messages WHERE owner_id=$2 AND thread_id=$3 AND stream_id=$4) FOR UPDATE`,
      [
        turnId,
        ownerId,
        turn.thread_id,
        `${failureStream}:${turnId}`,
        turn.latest_user_message_id,
        owed,
        error,
      ],
    );
    if (!current.rowCount) {
      // A superseded turn, or the same failure already posted: the owner has the newer turn.
      logFailure('turn_failure_dropped', new Error('The failure line was not owed.'), {
        threadId: turn.thread_id,
        turnId,
        owed,
        message: error,
      });
      return;
    }
    const ref = { threadId: turn.thread_id, turnId, taskMessageId: turn.taskMessageId };
    const streamId = `${failureStream}:${turnId}`;
    if (failure === 'unknown' && !expected)
      await insertBugReportDraft(
        client,
        ref,
        message.trim(),
        `Mute stopped on an unexpected error${type ? ` (${type})` : ''} while working on a request.`,
        streamId,
      );
    else
      await insertAssistantMessage(
        client,
        ref,
        message.trim(),
        [],
        streamId,
        undefined,
        cause
          ? await scheduleRunNotice(client, turnId, { outcome: 'failed', ...cause })
          : undefined,
      );
  }, pool).catch((failure) => {
    /*
     * The turn is already failed and its record is written. A failure line that could not be
     * written must not vanish without a trace: this is the last place that can say so.
     */
    logFailure('turn_failure_line_lost', failure, {
      threadId: turn.thread_id,
      turnId,
      message: message.trim().slice(0, 200),
    });
  });
  return withReason(true);
}

function failAtLimit(turnId: string, monthlyUsd?: number) {
  return failTurn(
    turnId,
    undefined,
    monthlyUsd === undefined ? spendingLimitReached : spendingLimitText(monthlyUsd),
    { next: 'Raise or remove it in [Usage](/usage), or tell me here.' },
  );
}

/*
 * A turn whose reply was committed and whose process then went away has answered: the message is in
 * the thread. Nothing may run it again, because it would say the same thing twice, and nothing may
 * tell the owner it was interrupted, because it was not. The row is settled as finished with
 * finished_at and no complete_at, which is all the record can honestly say: the turn finished, and
 * the run never got to record that it completed.
 */
async function settleAnsweredTurn(turnId: string) {
  /*
   * The status and the line that explains it are one write. They were two, and the second one
   * could fail on its own: the row then read 'succeeded' with no event, and the only place that
   * said why was a log line on another host. One transaction means either the owner gets both or
   * the turn stays running for the next sweep to try again.
   */
  const settled = await transaction(async (client) => {
    const updated = await client.query(
      `UPDATE turns SET status='succeeded',finished_at=now(),lease_expires_at=NULL,fence_token=fence_token+1
        WHERE id=$1 AND owner_id=$2 AND status='running' AND answered_at IS NOT NULL RETURNING id`,
      [turnId, ownerId],
    );
    if (!updated.rowCount) return false;
    await insertEvent(
      client,
      turnId,
      'finished',
      'Finished: its answer was already sent, and the end of the turn was not recorded.',
    );
    return true;
  }, pool).catch((error) => {
    logFailure('turn_settle_event', error, { turnId });
    return false;
  });
  if (settled) refresh();
  return settled;
}

async function failStrandedTurns(dependencies: ThreadDependencies) {
  const stranded = await pool.query<{ id: string; answered_at: Date | null }>(
    "SELECT id,answered_at FROM turns WHERE owner_id=$1 AND status='running'",
    [ownerId],
  );
  for (const turn of stranded.rows) {
    if (turn.answered_at) {
      await settleAnsweredTurn(turn.id);
      continue;
    }
    await failTurn(turn.id, dependencies.present, interrupted, {
      cause: interruption(false, dependencies.desktopRuntime),
    });
  }
}

// A restart leaves turns marked running that no process is working on.
// A turn that started nothing outside continues by itself, once; anything else fails with the
// Notice the owner already knows, so nothing is repeated behind their back.
/**
 * Put a turn that a restart left running back in the queue, and record why, in one transaction.
 *
 * The requeue and its line used to be two writes: the row moved to `queued` and the event was
 * written afterwards in its own transaction whose failure was only logged, so a resumed turn could
 * read as queued with nothing on its record saying a restart put it there.
 */
export async function resumeRestartedTurn(turnId: string): Promise<boolean> {
  return transaction(async (client) => {
    const moved = await requeueRestartedTurn({ database: client, ownerId, turnId }).catch(
      () => false,
    );
    if (moved) await insertEvent(client, turnId, 'resume', 'Continuing after a restart.');
    return moved;
  }, pool).catch((error) => {
    logFailure('restart_resume_event', error, { turnId });
    return false;
  });
}

async function resumeAfterRestart(dependencies: ThreadDependencies) {
  const store = dependencies.pendingCalls;
  if (!store) return failStrandedTurns(dependencies);
  const planned = await planRestarts({
    database: pool,
    ownerId,
    decide: (turnId) => store.decide(turnId),
  }).catch(async (error) => {
    logFailure('restart_resume_plan', error);
    await failStrandedTurns(dependencies);
    return [];
  });
  for (const turn of planned) {
    // A turn that answered is settled, not failed and not continued: the owner has its reply.
    if (turn.decision.resume === false && turn.decision.refusal === 'already-answered') {
      await settleAnsweredTurn(turn.turnId);
      continue;
    }
    const resumed = turn.decision.resume && (await resumeRestartedTurn(turn.turnId));
    if (resumed) continue;
    await failTurn(turn.turnId, dependencies.present, interrupted, {
      cause: interruption(false, dependencies.desktopRuntime),
    });
  }
}

export async function startThreadWorkers(dependencies: ThreadDependencies) {
  await resumeAfterRestart(dependencies);
  /*
   * Start coverage for the debt a failed write could not record. The periodic sweep already finds
   * these, but a process that starts and dies before its first tick would reconcile nothing while
   * looking like it does, and a process that dies is the case this sweep exists for.
   */
  await reconcileFailedNotices().catch((error) =>
    logFailure('turn_failed_notice_reconcile', error),
  );
  await sendDrain(undefined, (await activeThread()).id);
  const start = async () =>
    (drainWorker = await boss.work<{ threadId: string }>(
      queue,
      { localConcurrency: 1, pollingIntervalSeconds: 0.5, batchSize: 20, burstWhenBatchFull: true },
      async (jobs) => {
        for (const threadId of new Set(jobs.map((job) => job.data.threadId)))
          await drainThread(threadId, dependencies);
      },
    ));
  if (initiativeEnabled()) {
    await boss.createQueue(initiativeQueue);
    const startInitiative = async () =>
      (initiativeWorker = await boss.work<{ threadId: string }>(
        initiativeQueue,
        {
          localConcurrency: 1,
          pollingIntervalSeconds: 0.5,
          batchSize: 20,
          burstWhenBatchFull: true,
        },
        async (jobs) => {
          for (const threadId of new Set(jobs.map((job) => job.data.threadId)))
            await drainThread(threadId, dependencies, 'initiative');
        },
      ));
    if (dependencies.consumers)
      await dependencies.consumers.register({
        start: startInitiative,
        stop: async (id) => {
          await boss.offWork(initiativeQueue, { id, wait: true });
        },
      });
    else await startInitiative();
  }
  if (dependencies.consumers)
    await dependencies.consumers.register({
      start,
      stop: async (id) => {
        await boss.offWork(queue, { id, wait: true });
        await Promise.allSettled([...inflight]);
      },
    });
  else await start();
  /*
   * Cleared after the workers are started, not at the top of this function: a start that throws
   * before this point must leave the process believing it is stopped, because a false "running" is
   * the failure this flag exists to prevent.
   *
   * stopThreadWorkers sets it and initializeThreads was the only place that cleared it, so a stop
   * followed by a start left every drain guard reading "stopped": reconcileQueuedTurns returned
   * nothing, no drain was sent, and the queue accepted work it never drained, with no error
   * anywhere to say so.
   */
  stopping = false;
}

/** `initiative` claims only turns nobody asked for; the owner lane claims everything else. */
export type DrainLane = 'owner' | 'initiative';

export async function claimTurns(threadId: string, lane: DrainLane = 'owner') {
  try {
    return await withLockRetry(() => claimTurnsOnce(threadId, lane));
  } catch (error) {
    // A claim that could not get the thread lock in three tries is a thread whose queue has
    // stopped moving, and the log is the only place that says so: the job that called this fails
    // and is retried, and nothing else in the process is watching this lock.
    if (error instanceof LockBusyError) logFailure('thread_claim_stuck', error, { threadId });
    throw error;
  }
}

async function claimTurnsOnce(threadId: string, lane: DrainLane) {
  return transaction(async (client) => {
    if ((await lockThread(client)).id !== threadId) return [];
    const busy = await client.query(
      "SELECT session_id,proactive FROM turns WHERE thread_id=$1 AND owner_id=$2 AND status='running'",
      [threadId, ownerId],
    );
    const { rows } = await client.query(
      `SELECT * FROM turns u WHERE thread_id=$1 AND owner_id=$2 AND status='queued'
       AND (u.source = 'initiative') = $3
       AND NOT EXISTS (SELECT 1 FROM turns d WHERE d.owner_id=$2 AND d.session_id=u.session_id AND d.status='queued' AND d.start_after>now())
       ORDER BY created_at,id FOR UPDATE`,
      [threadId, ownerId, lane === 'initiative'],
    );
    const sessions = new Set(busy.rows.map((row) => row.session_id as string));
    const claimed = rows.filter((row) => {
      if (sessions.has(row.session_id)) return false;
      sessions.add(row.session_id);
      return true;
    });
    const updated = await client.query<{ id: string; fence_token: number }>(
      `UPDATE turns SET status='running',started_at=now(),fence_token=fence_token+1,
       lease_expires_at=now()+($2::bigint * interval '1 millisecond')
       WHERE id=ANY($1::uuid[]) RETURNING id,fence_token`,
      [claimed.map((row) => row.id), turnLeaseMs],
    );
    const fences = new Map(updated.rows.map((row) => [row.id, row.fence_token]));
    for (const row of claimed) {
      const taskId = (row as { task_id?: string | null }).task_id;
      if (taskId) await recordTaskFolder(client, taskId);
    }
    return claimed.map((row) => ({
      ...row,
      fence_token: fences.get(row.id) ?? row.fence_token ?? 0,
    }));
  }, pool);
}

export async function sweepExpiredTurns({
  present,
  desktop,
}: { present?: ThreadDependencies['present']; desktop?: boolean } = {}) {
  await cardInteractions.expireOffers().catch(() => {});
  const { rows } = await pool.query<{
    id: string;
    answered_at: Date | null;
    stop_reason: string | null;
  }>(
    `SELECT id,answered_at,stop_reason FROM turns
     WHERE owner_id=$1 AND status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at<=now()`,
    [ownerId],
  );
  let swept = 0;
  for (const row of rows) {
    const expired = await pool
      .query<{ id: string }>(
        `SELECT id FROM turns
         WHERE id=$1 AND owner_id=$2 AND status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at<=now()`,
        [row.id, ownerId],
      )
      .then((res) => res.rowCount ?? 0);
    if (expired) {
      /*
       * An expired lease on a turn that answered is not an interruption: the owner has the reply,
       * and telling him it stopped partway is a lie about a finished answer. It is settled as
       * finished with the end of the turn unrecorded, which is what is true.
       */
      if (row.answered_at) {
        if (await settleAnsweredTurn(row.id)) swept++;
      } else {
        /*
         * A reason recorded by whatever stopped the turn is used as it stands, and the cause the
         * notice reads is chosen from that reason too. The cause is not the path that settled the
         * row: a scheduled run the clock stopped is not one that stopped partway because Mute was
         * closed, and the notice is the one place a scheduled run talks to the person.
         */
        const recorded = stopReasonText(row.stop_reason, turnMaxWallClockMs);
        const notice = stopNoticeReason(row.stop_reason, turnMaxWallClockMs);
        const cause = notice ? { reason: notice } : interruption(running.has(row.id), desktop);
        if (
          await failTurn(row.id, present, recorded ?? interrupted, {
            cause,
            ...(recorded ? { expected: true, failure: 'unknown' as const } : {}),
          })
        )
          swept++;
      }
    }
    abortTurns([row.id]);
  }
  return swept;
}

export async function reconcileQueuedTurns() {
  if (stopping) return [];
  // Rule 2 runs before the sends below: a stale drain is removed first, so a thread that still has
  // queued turns gets a fresh drain instead of an old one, and a thread that is drained already
  // does not keep a job that will run an hour late.
  await dropStaleDrains();
  const { rows } = await pool.query<{ thread_id: string }>(
    `SELECT DISTINCT u.thread_id FROM turns u JOIN threads th ON th.id=u.thread_id
     WHERE u.owner_id=$1 AND th.archived_at IS NULL AND u.status='queued'
       AND (u.start_after IS NULL OR u.start_after<=now())
       AND NOT EXISTS (
         SELECT 1 FROM turns r WHERE r.owner_id=$1 AND r.thread_id=u.thread_id
           AND r.session_id=u.session_id AND r.status='running'
       )
       AND NOT EXISTS (
         SELECT 1 FROM turns d WHERE d.owner_id=$1 AND d.session_id=u.session_id
           AND d.status='queued' AND d.start_after>now()
       )`,
    [ownerId],
  );
  for (const row of rows) await sendDrain(undefined, row.thread_id);
  return rows.map((row) => row.thread_id);
}

export async function sweepTurns({
  present,
  desktop,
}: { present?: ThreadDependencies['present']; desktop?: boolean } = {}) {
  await sweepExpiredTurns({ present, desktop }).catch((error) =>
    logFailure('turn_lease_sweep', error),
  );
  const marked = await reconcileFailedNotices().catch((error) => {
    logFailure('turn_failed_notice_reconcile', error);
    return 0;
  });
  const drained = await reconcileQueuedTurns().catch((error) => {
    logFailure('thread_drain_failed', error);
    return [] as string[];
  });
  return { drained, marked };
}

/*
 * A turn that failed and never told the owner is a debt, and it is paid here rather than where the
 * failure happened.
 *
 * The failure line is written inside a transaction, and the last place that can say the write failed
 * is the same database that just refused it: a row written there is a hope, not a record, and it is
 * empty exactly in the case that matters. This sweep runs later, when the database is answering
 * again, and finds what the moment could not write: a failed turn with no failure line and no
 * notice_lost row of its own.
 *
 * It writes the row and not the line. Whether a line is still owed after the fact means deciding
 * again what failTurn decided - the owner may have moved on, the work may have been superseded - and
 * a sweep that guesses wrong posts a failure line for a turn nobody is waiting on. The row says what
 * is true without speaking for the owner's conversation, and the page shows it.
 *
 * The window is a day, and it is a trade: shorter misses a turn whose process was down long enough
 * for the failure to be written the next day, longer rewrites older history on every sweep. A turn
 * older than the window keeps whatever record it has.
 */
export async function reconcileFailedNotices({
  since = '24 hours',
  limit = 50,
}: { since?: string; limit?: number } = {}) {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT u.id FROM turns u
      WHERE u.owner_id=$1 AND u.status='failed' AND u.finished_at>=now()-$2::interval
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=u.owner_id AND m.turn_id=u.id
          AND m.role='assistant'
          AND m.stream_id IN ('failure:'||u.id,'model-failure:'||u.id,
            'offline-failure:'||u.id,'context-failure:'||u.id))
        AND NOT EXISTS (SELECT 1 FROM turn_events e WHERE e.turn_id=u.id AND e.type='notice_lost')
      ORDER BY u.finished_at DESC LIMIT $3`,
    [ownerId, since, limit],
  );
  let marked = 0;
  for (const row of rows) {
    const written = await pool
      .query(
        `INSERT INTO turn_events(id,turn_id,type,summary)
         SELECT $1,u.id,'notice_lost',$4 FROM turns u
          WHERE u.id=$2 AND u.owner_id=$3 AND u.status='failed'
            AND NOT EXISTS (SELECT 1 FROM turn_events e WHERE e.turn_id=u.id AND e.type='notice_lost')`,
        [randomUUID(), row.id, ownerId, 'This turn failed and the owner was never told.'],
      )
      .catch((error) => {
        logFailure('turn_failed_notice_write', error, { turnId: row.id });
        return { rowCount: 0 } as { rowCount: number | null };
      });
    if (written.rowCount) marked++;
  }
  return marked;
}

async function takeQueuedMessages(turnId: string, sessionId: string, channel: string) {
  return transaction(async (client) => {
    const thread = await lockThread(client);
    const { rows } = await client.query(
      `SELECT u.id,u.status,u.source,u.channel,u.message_id,u.prompt,to_jsonb(u)->>'task_id' AS task_id,(to_jsonb(u)->>'task_revision')::integer AS task_revision FROM turns u
       WHERE u.thread_id=$1 AND u.owner_id=$2 AND u.session_id=$4 AND (u.status='queued' OR u.id=$3)
       ORDER BY u.created_at,u.id FOR UPDATE OF u`,
      [thread.id, ownerId, turnId, sessionId],
    );
    if (!rows.some((row) => row.id === turnId && row.status === 'running')) throw turnStopped();
    const queued = rows.filter((row) => row.status === 'queued');
    const end = queued.findIndex(
      (row) => !['user', 'task'].includes(row.source) || row.channel !== channel || !row.message_id,
    );
    const taken = end < 0 ? queued : queued.slice(0, end);
    if (!taken.length) return [];
    const ids = taken.map((row) => row.id);
    await client.query(
      'UPDATE messages SET turn_id=$1 WHERE turn_id=ANY($2::uuid[]) AND owner_id=$3',
      [turnId, ids, ownerId],
    );
    await client.query(
      "UPDATE turns SET status='succeeded',finished_at=now(),complete_at=COALESCE(complete_at,now()) WHERE id=ANY($1::uuid[])",
      [ids],
    );
    /*
     * A folded message is not a turn that did anything: its words were answered by the turn that was
     * already running, and it is marked succeeded because it is done, not because it worked. Without
     * this line the row reads as a turn of its own that succeeded, which is the one status that
     * stops anyone looking.
     */
    for (const id of ids)
      await insertEvent(
        client,
        id,
        'folded',
        'Folded into the turn that was already running: this message was answered there.',
      );
    for (const row of taken) {
      if (row.task_id)
        await client.query(
          `UPDATE tasks SET applied_revision=GREATEST(applied_revision,$2),
           turn_id=CASE WHEN turn_id=ANY($4::uuid[]) THEN $5 ELSE turn_id END WHERE id=$1 AND owner_id=$3`,
          [row.task_id, row.task_revision, ownerId, ids, turnId],
        );
    }
    return taken.map((row) => ({
      id: row.message_id as string,
      text: row.prompt as string,
    }));
  }, pool);
}

async function hasQueuedMessages(sessionId: string, channel: string) {
  const { rows } = await pool.query<{ source: string; channel: string; message_id: string | null }>(
    `SELECT u.source,u.channel,u.message_id FROM turns u
     WHERE u.owner_id=$1 AND u.session_id=$2 AND u.status='queued'
     ORDER BY u.created_at,u.id LIMIT 1`,
    [ownerId, sessionId],
  );
  const next = rows[0];
  return Boolean(
    next && ['user', 'task'].includes(next.source) && next.channel === channel && next.message_id,
  );
}

async function drainThread(
  threadId: string,
  dependencies: ThreadDependencies,
  lane: DrainLane = 'owner',
) {
  if (stopping) return;
  await dependencies.taskChecks?.(threadId).catch(async (error) => {
    logFailure('task_check_failed', error, { threadId });
    await sendDrain(undefined, threadId, new Date(Date.now() + 60_000)).catch(() => {});
  });
  const claimed = await claimTurns(threadId, lane);
  if (claimed.length) refresh();
  for (const turn of claimed) {
    const execute = () => executeTurn(turn, dependencies);
    const work = (
      dependencies.observeTurn
        ? dependencies.observeTurn(turn.id, execute, turn.session_id)
        : execute()
    )
      .catch((error) => logFailure('turn_unfinished', error, { threadId, turnId: turn.id }))
      .then(() => drainNext(threadId))
      .finally(refresh);
    inflight.add(work);
    void work.finally(() => inflight.delete(work));
  }
}

async function drainNext(threadId: string) {
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await sendDrain(undefined, threadId);
    } catch (error) {
      failure = error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
  logFailure('thread_drain_failed', failure, { threadId });
}

type StoredAttachment = Partial<Pick<Artifact, 'id' | 'name' | 'mimeType' | 'source'>>;

async function loadMessage(messageId: string | null) {
  const message = messageId
    ? (
        await pool.query(
          `SELECT s.attachments,s.audio_caption,r.audio_caption AS reply_audio_caption,r.id,r.role,COALESCE(s.reply_quote,r.text) AS text,r.attachments AS reply_attachments,r.presentation,r.answer_choices,
           s.role='user' AND NOT EXISTS (
             SELECT 1 FROM messages earlier WHERE earlier.owner_id=s.owner_id AND earlier.thread_id=s.thread_id
               AND earlier.role='user' AND (earlier.created_at,earlier.id)<(s.created_at,s.id)
           ) AS first_conversation_turn
           FROM messages s LEFT JOIN messages r ON r.id=s.reply_to_message_id AND r.owner_id=s.owner_id AND r.thread_id=s.thread_id AND r.hidden_at IS NULL
           WHERE s.id=$1 AND s.owner_id=$2`,
          [messageId, ownerId],
        )
      ).rows[0]
    : undefined;
  const replyTo = message?.id
    ? {
        id: message.id as string,
        role: message.role as string,
        text: message.text as string,
        ...(typeof message.reply_audio_caption === 'string'
          ? { audioCaption: message.reply_audio_caption }
          : {}),
        attachments: message.reply_attachments,
        presentation: message.presentation,
        answerChoices: message.answer_choices,
      }
    : undefined;
  return {
    ...(typeof message?.audio_caption === 'string'
      ? { audioCaption: message.audio_caption as string }
      : {}),
    voice: ((message?.attachments ?? []) as StoredAttachment[]).some((file) =>
      file.mimeType?.startsWith('audio/'),
    ),
    firstConversationTurn: message?.first_conversation_turn === true,
    inputAttachments: (message?.attachments ?? []) as StoredAttachment[],
    uploads: [
      ...((message?.attachments ?? []) as StoredAttachment[]),
      ...((replyTo?.attachments ?? []) as StoredAttachment[]),
    ],
    replyTo,
  };
}

async function loadTurnContext(turn: any, dependencies: ThreadDependencies) {
  const threadId = turn.thread_id as string;
  const sourceMessageId: string | null = turn.message_id ?? null;
  const [
    source,
    history,
    previous,
    preferences,
    account,
    memory,
    learnedSkills,
    connectedApps,
    mcpServers,
    confirmedActions,
    restarted,
    language,
    approvals,
  ] = await Promise.all([
    loadMessage(sourceMessageId),
    pool.query(
      `WITH seen AS (SELECT max(started_at) AS at FROM turns
         WHERE owner_id=$1 AND thread_id=$2 AND session_id=$6 AND id<>$4),
       ${backgroundBoundarySql('$1', '$2', '$4')}
       SELECT role,text,audio_caption AS "audioCaption",created_at AS "createdAt",reaction,attachments,presentation,answer_choices AS "answerChoices",unseen,turn_id AS "turnId" FROM (
       SELECT m.role,m.text,m.audio_caption,m.created_at,m.id,m.reaction,m.attachments,m.presentation,m.answer_choices,m.turn_id,
       COALESCE(u.background AND m.created_at > COALESCE(seen.at,'-infinity'),false) AS unseen
       FROM messages m JOIN threads th ON th.id=m.thread_id CROSS JOIN seen CROSS JOIN boundary
       LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.hidden_at IS NULL AND m.id IS DISTINCT FROM $3::uuid
       AND m.approval_answer IS NULL AND NOT (m.role='user' AND ${withdrawnSql('m')})
       AND NOT (m.role='user' AND u.status='queued')
       AND ($6::uuid<>$2::uuid OR m.created_at>COALESCE(th.chat_restarted_at,'-infinity'))
       AND (NOT $5::boolean OR ${backgroundVisibilitySql('$6')})
       ORDER BY m.created_at DESC,m.id DESC LIMIT 30) m ORDER BY created_at,id`,
      [ownerId, threadId, sourceMessageId, turn.id, Boolean(turn.background), turn.session_id],
    ),
    pool.query<{
      id: string;
      status: string;
      error: string | null;
      withdrawn: boolean;
      stop_cause: string | null;
    }>(
      `SELECT id,status,error,withdrawn,stop_cause FROM turns WHERE owner_id=$1 AND session_id=$2 AND id<>$3 AND started_at IS NOT NULL
         AND (created_at,id)<(SELECT created_at,id FROM turns WHERE id=$3)
         ORDER BY created_at DESC,id DESC LIMIT 1`,
      [ownerId, turn.session_id, turn.id],
    ),
    pool.query(
      'SELECT time_zone,locale,hour_cycle,notification_rule,rules,quiet_hours_enabled,quiet_start,quiet_end,computer_use,reply_language FROM preferences WHERE owner_id=$1',
      [ownerId],
    ),
    dependencies.accountProfile?.().catch(() => undefined),
    dependencies.memoryContext?.().catch(() => ''),
    dependencies.learnedSkills?.().catch(() => undefined),
    turn.background
      ? dependencies.connectedApps?.()
      : dependencies.connectedApps?.().catch(() => undefined),
    dependencies.mcpServers?.().catch(() => undefined),
    dependencies.stoppedOutcomes?.(turn.id),
    turn.session_id === threadId
      ? pool.query<{ at: Date | null }>(
          'SELECT chat_restarted_at AS at FROM threads WHERE id=$1 AND owner_id=$2',
          [threadId, ownerId],
        )
      : undefined,
    loadConversationLanguage(
      pool,
      ownerId,
      threadId,
      undefined,
      turn.background ? { turnId: turn.id, sessionId: turn.session_id } : undefined,
    ),
    pool.query<{ title: string; status: string; createdAt: Date }>(
      `SELECT COALESCE(title,action) AS title,status,created_at AS "createdAt" FROM approvals
         WHERE owner_id=$1 AND thread_id=$2 AND created_at>now()-interval '24 hours'
         ORDER BY created_at DESC,id DESC LIMIT 10`,
      [ownerId, threadId],
    ),
  ]);
  const cappedHistory = capHistory(history.rows, historyWindowChars);
  const preference = preferences.rows[0];
  const related =
    !turn.background && sourceMessageId && dependencies.recall
      ? await dependencies
          .recall(String(turn.prompt ?? ''), history.rows[0]?.createdAt, sourceMessageId)
          .catch(() => [])
      : [];
  const timeZone: string | undefined = preference?.time_zone || undefined;
  // A row that holds a language this build no longer offers is treated as Automatic: the column
  // Keeps its old value until the next save, and nothing in the prompt path assumes one is set.
  const pinned: ReplyLanguage | undefined =
    preference?.reply_language === 'English' ? 'English' : undefined;
  const replyLanguage =
    pinned ?? (turn.source === 'user' ? detectReplyLanguage(String(turn.prompt ?? '')) : undefined);
  return {
    sourceMessageId,
    ...source,
    history: cappedHistory.rows,
    context: {
      ...(restarted?.rows[0]?.at ? { contextRestart: restarted.rows[0].at.toISOString() } : {}),
      firstConversationTurn: source.firstConversationTurn,
      ...(cappedHistory.omitted ? { historyOmitted: cappedHistory.omitted } : {}),
      timeZone,
      locale: preference?.locale || formattingLocale(timeZone ? timeZoneRegion(timeZone) : null),
      hourCycle: preference?.hour_cycle || defaultPreferences.hourCycle,
      notificationRule: preference?.notification_rule ?? defaultPreferences.notificationRule,
      rules: preference?.rules ?? defaultPreferences.rules,
      quietHours: isQuietTime({
        ...defaultPreferences,
        timeZone: timeZone ?? null,
        quietHoursEnabled: preference?.quiet_hours_enabled ?? defaultPreferences.quietHoursEnabled,
        quietStart: preference?.quiet_start ?? defaultPreferences.quietStart,
        quietEnd: preference?.quiet_end ?? defaultPreferences.quietEnd,
      }),
      ...(account ? { account } : {}),
      memory: memory ?? '',
      ...(previous.rows[0]?.status === 'failed' && previous.rows[0].error
        ? { previousFailure: previous.rows[0].error, previousFailureTurn: previous.rows[0].id }
        : {}),
      ...(previous.rows[0]?.stop_cause ? { previousStop: previous.rows[0].stop_cause } : {}),
      ...(previous.rows[0]?.withdrawn
        ? {
            withdrawnRequest:
              previous.rows[0].status === 'failed' ? ('failed' as const) : ('stopped' as const),
          }
        : {}),
      ...(confirmedActions?.length ? { confirmedActions } : {}),
      ...(approvals.rows.length
        ? {
            approvals: approvals.rows.map(({ title, status, createdAt }) => ({
              title,
              status,
              createdAt: createdAt.toISOString(),
            })),
          }
        : {}),
      ...(related.length ? { relatedConversation: related } : {}),
      conversationLanguage: language,
      ...(replyLanguage ? { replyLanguage } : {}),
      ...(learnedSkills?.length ? { learnedSkills } : {}),
      ...(connectedApps ? { connectedApps } : {}),
      ...(dependencies.localFiles ? { localFiles: true } : {}),
      ...(dependencies.computerUse && preference?.computer_use ? { computerUse: true } : {}),
      ...(dependencies.desktopHand ? { desktopHand: dependencies.desktopHand } : {}),
      ...(mcpServers?.length ? { mcpServers } : {}),
    },
  };
}

async function analyticsWork(turn: any) {
  const chain = await pool.query<{
    source: TurnSource;
    background: boolean;
    session_id: string;
    depth: number;
    owner_requested: boolean;
  }>(
    `WITH RECURSIVE chain AS (
      SELECT u.id,u.parent_turn_id,u.source,u.background,u.session_id,u.message_id,0 AS depth,ARRAY[u.id] AS path
      FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.thread_id=$3
      UNION ALL
      SELECT u.id,u.parent_turn_id,u.source,u.background,u.session_id,u.message_id,c.depth+1,c.path||u.id
      FROM chain c JOIN turns u ON u.id=c.parent_turn_id AND u.owner_id=$2 AND u.thread_id=$3
      WHERE NOT u.id=ANY(c.path)
    ) SELECT source,background,session_id,depth,
      source='user' OR (source IN ('task','resume') AND EXISTS (
        SELECT 1 FROM messages m WHERE m.id=chain.message_id AND m.owner_id=$2 AND m.thread_id=$3 AND m.role='user'
      )) AS owner_requested
      FROM chain WHERE session_id=$4 ORDER BY depth`,
    [turn.id, ownerId, turn.thread_id, turn.session_id],
  );
  const root = chain.rows.at(-1) ?? turn;
  const request = chain.rows.find((row) => row.source !== 'resume' || row.owner_requested);
  return {
    work_type: (root.source === 'schedule'
      ? 'scheduled'
      : root.background || root.source === 'event' || root.source === 'task'
        ? 'background'
        : 'immediate') as 'immediate' | 'scheduled' | 'background',
    owner_requested: request?.owner_requested ?? turn.source === 'user',
  };
}

async function executeTurn(turn: any, dependencies: ThreadDependencies) {
  const startedAt = Date.now();
  const providerChannel = String(turn.channel).split(':')[0];
  let routed: Awaited<ReturnType<NonNullable<ThreadDependencies['workModel']>>>;
  let routeError: unknown;
  try {
    routed = await dependencies.workModel?.(turn.id);
  } catch (error) {
    routeError = error;
  }
  const selectedModel = routed
    ? { provider: routed.provider, name: routed.name, configured: true }
    : dependencies.currentModel?.();
  const model = selectedModel?.configured
    ? analyticsModel(selectedModel.provider, selectedModel.name)
    : undefined;
  const work = dependencies.analytics
    ? await analyticsWork(turn).catch(() => undefined)
    : undefined;
  const analyticsProperties = {
    ...work,
    ...(dependencies.taskClassification ? { task_taxonomy_version: 1 as const } : {}),
    source: turn.source as TurnSource,
    channel: (['web', 'telegram', 'whatsapp'].includes(providerChannel)
      ? providerChannel
      : 'other') as 'web' | 'telegram' | 'whatsapp' | 'other',
    background: Boolean(turn.background),
    ...model,
  };
  let outcome: Extract<AnalyticsEvent, { event: 'turn_completed' }>['properties']['outcome'] =
    'failed';
  let waitingReason: 'question' | 'approval' | 'credentials' | 'model' | undefined;
  let limited = false;
  // Files the turn publishes are drafts until the turn ends. A task that fails leaves nothing in the file list, while the message that showed the file is already written.
  const captured = new Set<string>();
  const captureBudget = createCaptureBudget();
  const capture = (name: string, source?: string, path?: string) => {
    const policy = captureDecision({ name, source, path });
    const decision = policy.captured ? captureBudget.take() : policy;
    if (!decision.captured)
      logFailure('artifact_capture_skipped', new Error(decision.reason), {
        threadId,
        turnId,
        name,
      });
    return decision.captured;
  };
  let failure: 'model' | 'offline' | 'unknown' = 'unknown';
  let modelFailure: ModelFailure = { kind: 'unknown' };
  let modelOutput = false;
  if (work)
    dependencies.analytics?.({
      event: 'turn_started',
      properties: { ...analyticsProperties, ...work },
    });
  const turnId = turn.id as string;
  // The conversation's language, kept for the failure text if the model call fails.
  let conversationLanguageText = '';
  const fenceToken = typeof turn.fence_token === 'number' ? turn.fence_token : undefined;
  const threadId = turn.thread_id as string;
  const ref: TurnRef = { threadId, turnId, browserId: turn.session_id };
  const artifacts = dependencies.artifacts ?? localArtifacts;
  const controller = new AbortController();
  const { signal } = controller;
  running.set(turnId, controller);
  if (stopping) controller.abort();
  let leaseLost = false;
  const renewLease = () => {
    if (signal.aborted || stopping) return;
    void pool
      .query(
        `UPDATE turns SET lease_expires_at=now()+($3::bigint * interval '1 millisecond')
         WHERE id=$1 AND owner_id=$2 AND status='running'
           AND (lease_expires_at IS NULL OR lease_expires_at>now())
           AND ($4::integer IS NULL OR fence_token=$4)`,
        [turnId, ownerId, turnLeaseMs, fenceToken ?? null],
      )
      .then(({ rowCount }) => {
        if (!rowCount) {
          leaseLost = true;
          abortTurns([turnId]);
        }
      })
      .catch(() => {});
  };
  const leaseTimer = setInterval(renewLease, turnHeartbeatMs);
  leaseTimer.unref();
  const clock = dependencies.clock ?? { setTimeout, clearTimeout };
  let timedOut = false;
  const wallClockTimer = clock.setTimeout(() => {
    timedOut = true;
    /*
     * The clock settles the row itself, here, rather than leaving it to whoever notices the abort.
     * abortTurns only signals the turn's controller, and work that ignores a signal never comes back,
     * so waiting for the turn to notice leaves the row saying running until the lease expires and the
     * sweep reads the reason above. finishTurn only updates a running row (`WHERE id=$1 AND
     * status='running'`), so this settle and the turn's own later one cannot both write: the second
     * finds no running row and does nothing. There is no lock here and none is needed.
     */
    void failTurn(turnId, dependencies.present, runtimeLimitText(turnMaxWallClockMs), {
      expected: true,
      failure: 'unknown',
      stopCause: 'limit',
      // The notice a scheduled run posts reads this: without it the row says runtime_limit and the
      // sentence the person meets says nothing about a limit at all.
      cause: { reason: runtimeLimitNotice(turnMaxWallClockMs) },
      /*
       * One call, one settle, one notice. The reason used to be written by a separate statement
       * before this one, so a reader could see runtime_limit on a row that was not yet settled, and
       * when the lease sweep won that race it settled the row with nobody to present to and wrote
       * no message at all. Writing it here, last, makes the reason mean the settle and the telling
       * both happened.
       */
      stopReason: 'runtime_limit',
    }).catch((error) =>
      /*
       * The row write and the line the owner reads share one transaction, so a failed settle took the
       * line with it. The process log is what survives, and it names the turn so the row can be found
       * and settled by hand.
       */
      logFailure('turn_clock_settle_failed', error, { turnId }),
    );
    abortTurns([turnId]);
  }, turnMaxWallClockMs);
  wallClockTimer.unref?.();
  const current = async <T>(operation: (client: PoolClient) => Promise<T>) => {
    if (signal.aborted) throw turnStopped();
    return withTurnLock({ turnId, signal, fenceToken }, operation);
  };
  const ensureCurrent = () => current(async () => {});
  const intentLine =
    dependencies.activityLine &&
    !turn.background &&
    turn.session_id === threadId &&
    providerChannel === 'web'
      ? dependencies.activityLine
      : undefined;
  const intentFailed = (error: unknown) => {
    if (!signal.aborted) logFailure('activity_line_failed', error, { threadId, turnId });
  };
  if (
    intentLine &&
    turn.source === 'user' &&
    !String(turn.source_id ?? '').startsWith('reaction-reply:') &&
    String(turn.prompt ?? '').trim()
  )
    void showIntent(turn, turn.prompt, 0, intentLine, signal, current).catch(intentFailed);
  const fenced =
    <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      await ensureCurrent();
      return call(...args);
    };
  const replies: Array<{ id: string; text: string; source: string }> = [];
  let attachmentsStored = 0;
  let replyCommitted = false;
  let taskStarted = false;
  let explicitAudio = false;
  const published = new Map<string, Artifact>();
  let sourceMessageId: string | null = null;
  const ownerMessageIds: string[] = [];
  const burst: string[] = [];
  const merged = (id: string) => (burst.includes(id) ? burst.at(-1)! : id);
  const ownerRequest = (request: unknown) => {
    if (request !== undefined) {
      if (typeof request !== 'string' || !ownerMessageIds.includes(request))
        throw new Error(
          'request must be currentMessageId or the messageId of an owner message sent while you worked.',
        );
      return merged(request);
    }
    if (new Set(ownerMessageIds.map(merged)).size > 1)
      throw new Error(
        'The owner sent several messages during this turn. Set request to the messageId of the one this work serves.',
      );
    return sourceMessageId;
  };
  const plainReplies: Array<{
    id: string;
    text: string;
    sourceMessageId: string | null;
    handoff: boolean;
  }> = [];
  const replyGate = createReplyGate();
  const post = async (
    text: string,
    attachments: Artifact[] = [],
    streamId?: string,
    replyToMessageId?: string | null,
    presentation?: Presentation,
    handoff = false,
    retryable = false,
  ) => {
    text = replyGate.check(text, !attachments.length && !presentation, retryable);
    const source = text;
    const postedFor = sourceMessageId;
    let plain = !attachments.length && !presentation;
    const created = new Map<string, Artifact>();
    const cleanup: Array<() => Promise<void>> = [];
    let rolledBack = false;
    const [pictures, map] = await Promise.all([
      cardPictures(presentation, dependencies.cardImage, signal),
      cardMap(presentation, dependencies.mapTile, signal),
    ]);
    const references = replyFileReferences(text);
    const stagedFiles = new Map<string, { bytes: Buffer; fileName: string; mimeType: string }>();
    const skippedPaths = new Set<string>();
    for (const reference of references) {
      const path = posix.resolve(`/workspace/${threadId}`, reference.path);
      if (published.has(path) || stagedFiles.has(path) || skippedPaths.has(path)) continue;
      const read = dependencies.readArtifact;
      if (!read) throw new Error('Workspace file delivery is unavailable.');
      await ensureCurrent();
      try {
        const resolved = artifacts.resolvePublication(threadId, path);
        const bytes = Buffer.from(
          await read(threadId, resolved.relativePath, fileBytes, 'publication'),
        );
        stagedFiles.set(path, {
          bytes,
          fileName: resolved.fileName,
          mimeType: resolved.mimeType,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        skippedPaths.add(path);
        logFailure('reply_file_skipped', error, { threadId, turnId });
      }
    }
    try {
      const id = await current(async (client) => {
        afterRollback(client, () => {
          rolledBack = true;
        });
        if (presentation) {
          const stored = [];
          for (const [index, picture] of pictures.entries()) {
            if (!picture) {
              stored.push(null);
              continue;
            }
            const alt = pictureAlt(presentation, index);
            const artifact = await artifacts.storeArtifact(
              Buffer.from(picture.bytes),
              `${alt}.${picture.mimeType.split('/')[1]}`,
              picture.mimeType,
              threadId,
              client,
              (remove) => cleanup.push(remove),
            );
            stored.push({ artifactId: artifact.id, alt });
          }
          presentation = withPictures(presentation, stored);
        }
        if (presentation?.type === 'items') {
          const { map: _map, ...card } = presentation;
          const tiles = [];
          for (const [index, tile] of (map?.tiles ?? []).entries()) {
            const stored = await artifacts.storeArtifact(
              Buffer.from(tile.bytes),
              `map-tile-${index + 1}.${tile.mimeType.split('/')[1]}`,
              tile.mimeType,
              threadId,
              client,
              (remove) => cleanup.push(remove),
            );
            tiles.push({ artifactId: stored.id, alt: 'Map tile' });
          }
          presentation = {
            ...card,
            ...(map && {
              map: {
                zoom: map.frame.zoom,
                x: map.frame.x,
                y: map.frame.y,
                columns: map.frame.columns,
                tiles,
              },
            }),
          };
        }
        const files = new Map(attachments.map((file) => [file.id, file]));
        const replacements: Array<{ start: number; end: number; artifact: Artifact }> = [];
        for (const reference of references) {
          const path = posix.resolve(`/workspace/${threadId}`, reference.path);
          if (skippedPaths.has(path)) continue;
          let artifact = created.get(path) ?? published.get(path);
          if (!artifact) {
            const staged = stagedFiles.get(path);
            if (!staged) continue;
            await client.query('SAVEPOINT reply_file');
            try {
              artifact = await artifacts.storeArtifact(
                staged.bytes,
                staged.fileName,
                staged.mimeType,
                threadId,
                client,
                (remove) => cleanup.push(remove),
                false,
                'publish',
              );
              await client.query('RELEASE SAVEPOINT reply_file');
            } catch (error) {
              if (signal.aborted) throw error;
              await client.query('ROLLBACK TO SAVEPOINT reply_file');
              await client.query('RELEASE SAVEPOINT reply_file');
              logFailure('reply_file_skipped', error, { threadId, turnId });
              continue;
            }
            created.set(path, artifact);
          }
          files.set(artifact.id, artifact);
          replacements.push({ ...reference, artifact });
        }
        if (files.size) plain = false;
        for (const { start, end, artifact } of replacements.reverse()) {
          const label = artifact.name.replace(/([\\`*_<>\[\]])/g, '\\$1');
          text = `${text.slice(0, start)}[${label}](${artifact.url})${text.slice(end)}`;
        }
        signal.throwIfAborted();
        return insertAssistantMessage(
          client,
          ref,
          text,
          [...files.values()],
          streamId,
          replyToMessageId,
          presentation,
          undefined,
          dependencies.analytics,
        );
      });
      const spoken = presentation && !text.trim() ? presentationText(presentation) : text;
      replyCommitted ||= Boolean(text.trim() || attachments.length || created.size || presentation);
      if (spoken.trim()) replies.push({ id, text: spoken, source });
      if (plain && spoken.trim())
        plainReplies.push({ id, text: spoken, sourceMessageId: postedFor, handoff });
    } catch (error) {
      if (rolledBack) await Promise.allSettled(cleanup.map((remove) => remove()));
      throw error;
    }
    for (const [path, artifact] of created) published.set(path, artifact);
    refresh();
  };
  const shared: Artifact[] = [];
  /*
   * What would close the turn's task, decided from the runtime's result here and closed inside the
   * transaction that records the turn as succeeded. Closing it at this point - before the row was
   * written - is what let a Stop between the result and the row leave a task marked done by a turn
   * recorded as cancelled: the record said the work finished when it did not.
   */
  let taskSettle: string | undefined;
  try {
    if (turn.source_id && (await dependencies.skipTurn?.(turn.source_id))) {
      await current((client) => finishTurn(client, turnId, 'cancelled'));
      outcome = 'skipped';
      return;
    }
    await dependencies.startTurn?.(ref);
    const taskContext = await dependencies.taskContext?.(ref);
    if (taskContext?.messageId) ref.taskMessageId = taskContext.messageId;
    const ownerTask = Boolean(taskContext) && ownerTaskSources.includes(turn.source);
    const tasks = await dependencies.taskLedger?.(threadId);
    const workspacePath = join(dataRoot, 'workspaces', threadId);
    await mkdir(workspacePath, { recursive: true });
    const workspaceReference = (path: string) =>
      taskContext ? `/workspace/${threadId}/${path}` : path;
    const stage = async (
      id: string,
      fileName: string,
      bytes: Uint8Array,
      operation?: AbortSignal,
    ) => {
      operation?.throwIfAborted();
      const name = `${id}-${basename(fileName)}`;
      if (dependencies.writeArtifact)
        await dependencies.writeArtifact(threadId, name, bytes, operation);
      else
        await writeFile(join(workspacePath, name), bytes, {
          mode: 0o600,
          flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
          signal: operation,
        });
      operation?.throwIfAborted();
      return name;
    };
    const inline = async (action: string, result: unknown, operation = signal, nested = false) => {
      operation.throwIfAborted();
      const value = await inlineAppResult(
        result,
        async (text) => {
          if (dependencies.workspaceAvailable?.() === false)
            throw new Error('Mute’s workspace is unavailable right now');
          return workspaceReference(
            await stage(
              randomUUID(),
              `${action.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)}.json`,
              Buffer.from(text),
              operation,
            ),
          );
        },
        dependencies.mailCheck ?? noMailCheck,
        operation,
        nested,
      );
      operation.throwIfAborted();
      replyGate.record(action, value);
      return value;
    };
    const confirmed = await dependencies.executeConfirmation?.(turnId, signal);
    if (confirmed) turn.prompt = confirmed.prompt;
    await ensureCurrent();
    const loaded = await loadTurnContext(turn, dependencies);
    conversationLanguageText = loaded.context.conversationLanguage?.owner?.text ?? '';
    console.log(
      `[language] turn=${turnId} detected=${loaded.context.replyLanguage ?? 'none'} required=${loaded.context.replyLanguage ?? 'none'} regenerated=no`,
    );
    replyGate.setRequestedLocale(requestedLocaleForReplyLanguage(loaded.context.replyLanguage));
    const proactivity = await dependencies.proactivity?.(ref, signal);
    sourceMessageId = loaded.sourceMessageId;
    if (sourceMessageId) {
      ownerMessageIds.push(sourceMessageId);
      burst.push(sourceMessageId);
    }
    let initialPrompt = String(turn.prompt ?? '');
    if (
      burstCoalesceMs > 0 &&
      turn.source === 'user' &&
      !turn.background &&
      turn.session_id === threadId
    ) {
      const extra = await takeQueuedMessages(turnId, turn.session_id, turn.channel);
      if (extra.length) {
        sourceMessageId = extra.at(-1)!.id;
        ownerMessageIds.push(...extra.map((message) => message.id));
        burst.push(...extra.map((message) => message.id));
        const parts = [{ text: initialPrompt, audioCaption: loaded.audioCaption }];
        for (const message of extra) {
          const loadedExtra = await loadMessage(message.id);
          loaded.uploads.push(...loadedExtra.uploads);
          loaded.inputAttachments.push(...loadedExtra.inputAttachments);
          loaded.voice ||= loadedExtra.voice;
          loaded.replyTo ??= loadedExtra.replyTo;
          parts.push({ text: message.text, audioCaption: loadedExtra.audioCaption });
        }
        const join = (lines: string[]) => lines.filter((part) => part.trim()).join('\n');
        initialPrompt = join(parts.map((part) => part.text));
        if (parts.some((part) => part.audioCaption !== undefined))
          loaded.audioCaption = join(parts.map((part) => part.audioCaption ?? part.text));
        refresh();
      }
    }
    let voice = loaded.voice;
    let ownerMessage = turn.source === 'user';
    const stagedFiles = new Map<string, string>();
    const stageUploads = async (
      items: StoredAttachment[],
      inputAttachments: StoredAttachment[] = [],
      options: { transcribeAudio?: boolean } = {},
    ) => {
      const ids = items.map((item) => String(item?.id ?? '')).filter(Boolean);
      const uploads = ids.length
        ? (
            await pool.query(
              'SELECT id,name,mime_type FROM artifacts WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND deleting_at IS NULL',
              [ownerId, ids],
            )
          ).rows
        : [];
      const staged: RuntimeContext['attachments'] = [];
      for (const upload of uploads) {
        const name = await stage(
          upload.id,
          upload.name,
          await artifacts.readArtifact(upload.id),
          signal,
        ).catch((error: unknown) => {
          if (signal.aborted || dependencies.workspaceAvailable?.() !== false) throw error;
          logFailure('attachment_staging_skipped', error, {
            threadId,
            turnId,
            // Without the message the line said {"event":"attachment_staging_skipped","name":"Error"}
            // And nothing else, so a file that never reached the workspace left no trace of why.
            message: error instanceof Error ? error.message : String(error),
          });
        });
        if (name) stagedFiles.set(upload.id, name);
        const source = items.find((item) => item.id === upload.id)?.source;
        staged.push({
          id: upload.id,
          input: inputAttachments.some((file) => file.id === upload.id),
          path: join(workspacePath, name ?? `${upload.id}-${basename(upload.name)}`),
          mimeType: upload.mime_type,
          ...(name ? { workspaceFile: `/workspace/${threadId}/${name}` } : {}),
          ...(source ? { source } : {}),
        });
      }
      // A voice note is transcribed before it reaches a turn; a file attached as audio was not,
      // So a model that cannot listen to it saw only the file name.
      if (options.transcribeAudio === false) return staged;
      for (const item of staged) {
        if (!item.id || !item.mimeType.startsWith('audio/')) continue;
        if (!dependencies.speech.transcriptionConfigured || !dependencies.speech.transcribe) {
          item.transcriptError = 'no speech-to-text is set up on this device';
          continue;
        }
        try {
          const bytes = await artifacts.readArtifact(item.id);
          const text = await dependencies.speech.transcribe(
            { bytes, mimeType: item.mimeType, name: basename(item.path) },
            signal,
          );
          if (text.trim()) item.transcript = text.trim();
        } catch (error) {
          logFailure('attachment_transcription_skipped', error, { threadId, turnId });
          item.transcriptError = 'the speech-to-text pass failed';
        }
      }
      return staged;
    };
    const readAttachment = async (
      file: { id: string; mimeType: string },
      maxBytes: number,
      requestSignal: AbortSignal,
      kind = 'image/',
    ) => {
      const operation = AbortSignal.any([signal, requestSignal]);
      operation.throwIfAborted();
      await ensureCurrent();
      const stored = (
        await pool.query(
          `SELECT a.mime_type,a.size FROM artifacts a WHERE a.id=$1 AND a.owner_id=$2 AND a.deleting_at IS NULL
           AND EXISTS (SELECT 1 FROM messages m WHERE m.owner_id=$2 AND m.thread_id=$3
             AND m.attachments @> jsonb_build_array(jsonb_build_object('id',a.id::text)))`,
          [file.id, ownerId, threadId],
        )
      ).rows[0];
      if (
        !stored ||
        stored.mime_type !== file.mimeType ||
        !stored.mime_type.startsWith(kind) ||
        stored.size > maxBytes
      )
        throw new Error(
          kind === 'audio/' ? 'This recording is unavailable.' : 'This attachment is unavailable.',
        );
      const bytes = await artifacts.readArtifact(file.id);
      operation.throwIfAborted();
      await ensureCurrent();
      return bytes;
    };
    const attachments = await stageUploads(loaded.uploads, loaded.inputAttachments, {
      transcribeAudio: loaded.audioCaption === undefined,
    });
    const describe = ({
      attachments,
      presentation,
      answerChoices,
      ...row
    }: Record<string, any>): any => {
      const visual =
        row.role === 'assistant' ? presentationSchema.safeParse(presentation) : undefined;
      if (visual?.success)
        row.text = [row.text, presentationText(visual.data)].filter(Boolean).join('\n\n');
      const choices =
        row.role === 'assistant' ? answerChoicesSchema.safeParse(answerChoices) : undefined;
      if (choices?.success) row.text = questionWithChoices(row.text, choices.data);
      const files = (Array.isArray(attachments) ? attachments : []) as StoredAttachment[];
      return files.length
        ? {
            ...row,
            attachments: files.map((file) => ({
              name: String(file?.name ?? ''),
              mimeType: String(file?.mimeType ?? ''),
              ...(file.source ? { source: file.source } : {}),
              ...(file?.id && stagedFiles.has(file.id)
                ? { workspaceFile: workspaceReference(stagedFiles.get(file.id)!) }
                : {}),
            })),
          }
        : row;
    };
    const attach = async (
      bytes: Uint8Array,
      name: string,
      mimeType: string,
      text = '',
      publish = true,
      source?: Artifact['source'],
    ) => {
      const artifact = await current(async (client) => {
        attachmentsStored += 1;
        const kept = capture(name, source);
        const artifact = {
          ...(await artifacts.storeArtifact(
            Buffer.from(bytes),
            name,
            mimeType,
            threadId,
            client,
            undefined,
            false,
            'store',
            'draft',
            kept,
          )),
          ...(source ? { source } : {}),
        };
        captured.add(artifact.id);
        if (publish)
          await insertAssistantMessage(
            client,
            ref,
            text,
            [artifact],
            undefined,
            undefined,
            undefined,
            undefined,
            dependencies.analytics,
          );
        return artifact;
      });
      if (publish) replyCommitted = true;
      refresh();
      return artifact;
    };
    const attachFile = async (file: { bytes: Uint8Array; name: string; mimeType: string }) => {
      const withReply = !turn.background && rasterTypes.has(file.mimeType);
      const artifact = await attach(
        file.bytes,
        file.name,
        file.mimeType,
        '',
        !turn.background && !withReply,
      );
      if (withReply) shared.push(artifact);
      return {
        ...artifact,
        workspaceFile: workspaceReference(
          await stage(artifact.id, artifact.name, file.bytes, turn.background ? signal : undefined),
        ),
      };
    };
    /*
     * A turn's own record of what happened, written wherever the turn has got to.
     *
     * The lock refuses a turn that is over, and a stopped turn is exactly when the model is still
     * speaking, so the late events - the last step, the final, the drop - are the ones the lock
     * would lose. They are facts about the turn and append to turn_events, so they are written
     * without it, and only while the turn still exists for this owner.
     */
    const emit = async (type: string, summary: string, event?: ExecutionEvent) => {
      try {
        await current((client) => insertEvent(client, turnId, type, summary, event));
      } catch (error) {
        if (!isTurnStopped(error)) throw error;
        await insertSettledEvent(turnId, ownerId, type, summary, event).catch((failure) =>
          logFailure('turn_event_write_failed', failure, { threadId, turnId, type }),
        );
      }
      working();
    };
    const { reactToMessage, connections } = dependencies;
    const limit = await dependencies.spendingLimit?.();
    if (limit && turn.source !== 'user') {
      limited = true;
      await failAtLimit(turnId, limit.monthlyUsd);
      return;
    }
    await emit('started', 'Turn started.');
    const checkIn = await dependencies.checkIn?.(turn.session_id, turnId);
    const meter = await dependencies
      .turnMeter?.(turnId, turn.session_id, loaded.context.timeZone)
      .catch(() => undefined);
    const stretch =
      turn.source === 'user' || turn.source === 'resume' || turn.source === 'schedule'
        ? await dependencies.sessionStretch?.(turn.session_id, turnId).catch(() => undefined)
        : undefined;
    const ceilingKind: 'chat' | 'run' | undefined =
      turn.source === 'schedule' || turn.source === 'event' ? 'run' : 'chat';
    /*
     * Work the owner scheduled, or a task he started, is work he is waiting on. Background work
     * nobody asked for is the only kind that may stay silent, so the two are told apart here once
     * and the gate, the runtime and the dropped answer all read the same answer.
     */
    const ownerScheduled =
      turn.source === 'schedule' ||
      turn.source === 'task' ||
      Boolean((turn as { task_id?: string | null }).task_id);
    const speech = {
      mode: (await dependencies.audioReplies?.()) ?? defaultPreferences.speechReply,
      available: Boolean(dependencies.speech.configured),
    };
    let scheduleCache: RuntimeContext['scheduleCache'];
    if (turn.source === 'schedule')
      try {
        scheduleCache = await dependencies.scheduleCache?.(turnId);
      } catch (error) {
        logFailure('schedule_cache_policy_failed', error, { threadId, turnId });
      }
    if (routeError) throw routeError;
    // The turn's spend is what its own requests reported, so the store is open for the whole run.
    const result = await withinTurnUsage(() =>
      dependencies.runTurn({
        threadId,
        turnId,
        sessionId: turn.session_id,
        resumed:
          turn.source === 'resume' ||
          Boolean(turn.parent_turn_id) ||
          Number(turn.restart_resumes) > 0,
        prompt: initialPrompt,
        background: turn.background,
        /*
         * The gate reads the turn's kind. A turn the owner started, or one his own schedule
         * started, has him behind it; background work nobody asked for does not.
         */
        turnKind: ownerScheduled
          ? ('owner-scheduled' as const)
          : turn.background
            ? ('initiative' as const)
            : ('interactive' as const),
        /*
         * Whether this turn can put a question to the owner. A turn with nobody behind it cannot: a
         * scheduled turn has nobody in front of it, and neither does a background turn nobody asked
         * for, so both refuse and the route stays ask_user, which is a new interactive turn when he
         * answers. A task he started can: he was in a live session one message ago, so the card is
         * raised and waits rather than the work being refused.
         *
         * A card with nobody to answer it is a hang wearing a question's clothes: the turn parks,
         * the thread never drains, and the failure surfaces somewhere else. So this is asked once,
         * here, before any card is considered, and it is the turn's own answer rather than a guess
         * made by each layer that raises one.
         */
        asks: ownerScheduled && turn.source !== 'schedule',
        ...(scheduleCache ? { scheduleCache } : {}),
        ...(routed ? { model: routed.selection } : {}),
        channel: String(turn.channel).split(':')[0],
        ...loaded.context,
        speech,
        ...(proactivity ? { proactivity } : {}),
        taskContext,
        tasks,
        ...(checkIn ? { checkIn } : {}),
        ...(meter ? { meter } : {}),
        ...(stretch
          ? {
              sessionCeiling: {
                kind: ceilingKind,
                maxCalls: ceilingKind === 'run' ? runCeilingCalls : sessionCeilingCalls,
                maxMinutes: ceilingKind === 'run' ? runCeilingMinutes : sessionCeilingMinutes,
                callsUsed: stretch.calls,
                startedAt: stretch.startedAt,
              },
            }
          : {}),
        ...(limit ? { spendingLimitReached: { monthlyUsd: limit.monthlyUsd } } : {}),
        currentMessageId: burst.at(-1),
        automatic:
          !loaded.sourceMessageId &&
          (turn.source !== 'resume' || String(turn.source_id).startsWith('task-check:')),
        ...(loaded.audioCaption !== undefined ? { audioCaption: loaded.audioCaption } : {}),
        replyTo: loaded.replyTo && describe(loaded.replyTo),
        history: loaded.history.map(describe),
        workspacePath,
        signal,
        attachments,
        readAttachment,
        readAudio: (audio, requestSignal) =>
          readAttachment(audio, 25 * 1024 * 1024, requestSignal, 'audio/'),
        emit,
        reply: async (text, streamId, replyToMessageId, presentation, handoff, options) => {
          const pending = shared.slice();
          await post(
            text,
            pending,
            streamId,
            replyToMessageId,
            presentation,
            handoff,
            options?.retryable === true,
          );
          shared.splice(0, pending.length);
        },
        recordToolResult: (tool, output) => replyGate.record(tool, output),
        delta: (text, streamId, done) => {
          if (!signal.aborted) markFirstToken(turnId);
          if (!signal.aborted && !turn.background && turn.channel === 'web') {
            delta({ ownerId, channel: turn.channel, threadId, turnId, text, streamId, done });
          }
        },
        reactToMessage:
          reactToMessage &&
          fenced((messageId, reaction) =>
            reactToMessage({ threadId, turnId, messageId, reaction, signal }),
          ),
        connections:
          connections &&
          fenced((action, service, proposal, newAccount, query, connectionId) =>
            connections(action, service, ref, proposal, newAccount, query, connectionId),
          ),
        requestCredential: fenced((input, admit) =>
          dependencies.requestCredential(ref, input, admit),
        ),
        browserStep: fenced(
          (request: BrowserStep, admit?: (asks: boolean, read?: boolean) => Promise<void>) =>
            dependencies.browserStep(
              ref,
              request.step.action === 'upload' && taskContext
                ? {
                    ...request,
                    step: {
                      ...request.step,
                      path: posix.resolve(
                        `/workspace/${threadId}/tasks/${taskContext.id}`,
                        request.step.path,
                      ),
                    },
                  }
                : request,
              signal,
              admit,
            ),
        ),
        ...(dependencies.selfImprovement
          ? {
              selfImprovement: fenced((action: string, args: Record<string, unknown>) =>
                dependencies.selfImprovement!(ref, action, args),
              ),
            }
          : {}),
        ...(dependencies.requestPayment
          ? {
              requestPayment: fenced(
                (input: unknown, admit?: (asks: boolean, read?: boolean) => Promise<void>) =>
                  dependencies.requestPayment!(
                    ref,
                    input,
                    async (image) => {
                      if (turn.channel === 'web')
                        await attach(
                          image,
                          'checkout.jpg',
                          'image/jpeg',
                          '',
                          true,
                          'browser_screenshot',
                        );
                    },
                    admit,
                  ),
              ),
            }
          : {}),
        integration: fenced(async (action, args, callSignal?: AbortSignal, admit?, nested?) => {
          const operation = callSignal ? AbortSignal.any([signal, callSignal]) : signal;
          operation.throwIfAborted();
          const result = await dependencies.integration(ref, action, args, {
            signal: operation,
            admit,
          });
          operation.throwIfAborted();
          if (result && typeof result === 'object' && appConfirmation in result) return result;
          const saved = await saveIntegrationFiles(result, async (file) =>
            workspaceReference(await stage(randomUUID(), file.name, file.bytes, operation)),
          );
          const value = await inline(action, saved.value, operation, nested);
          return saved.images.length
            ? { content: [{ type: 'text', text: JSON.stringify(value) }, ...saved.images] }
            : value;
        }),
        manage: fenced((action, args, admit) =>
          dependencies.manage(ref, action, args, { sourceMessageId, signal, admit }),
        ),
        saveOffers: fenced((kind, offers) =>
          cardInteractions.saveOffers(pool, threadId, kind, offers),
        ),
        loadOffers: fenced((kind, ids) => cardInteractions.loadOffers(pool, threadId, kind, ids)),
        task:
          dependencies.task &&
          fenced(async (raw) => {
            const { request, ...input } = (raw ?? {}) as {
              request?: unknown;
              action?: unknown;
              message?: string;
              now?: string;
              title?: string;
            };
            const bound =
              input.action === 'start' || input.action === 'reply'
                ? ownerRequest(request)
                : sourceMessageId;
            const prior =
              input.action === 'start' && bound
                ? plainReplies.findLast(
                    (reply) =>
                      reply.sourceMessageId === bound &&
                      resemblesTaskAcknowledgement(
                        reply.text,
                        String(input.message ?? input.now ?? input.title ?? ''),
                        reply.handoff,
                      ),
                  )
                : undefined;
            const sourcePrompt =
              bound && burst.length > 1 && bound === burst.at(-1) ? initialPrompt : undefined;
            return dependencies.task!(
              ref,
              input,
              bound,
              prior?.id,
              prior?.handoff,
              sourcePrompt,
            ).then((res) => {
              if (input.action === 'start') taskStarted = true;
              return res;
            });
          }),
        takeMessages:
          turn.background && !taskContext
            ? undefined
            : async () => {
                if (signal.aborted) throw turnStopped();
                try {
                  if (await dependencies.spendingLimit?.()) return [];
                } catch (error) {
                  logFailure('queued_message_limit_failed', error, { threadId, turnId });
                  return [];
                }
                const taken = await takeQueuedMessages(turnId, turn.session_id, turn.channel);
                if (taken.length) {
                  sourceMessageId = taken.at(-1)!.id;
                  ownerMessageIds.push(...taken.map((message) => message.id));
                  refresh();
                  if (intentLine && taken.at(-1)!.text.trim()) {
                    const steers = (
                      await pool.query<{ n: number }>(
                        "SELECT count(*)::int AS n FROM turn_events WHERE turn_id=$1 AND type='steered'",
                        [turnId],
                      )
                    ).rows[0]!.n;
                    void showIntent(
                      turn,
                      taken.at(-1)!.text,
                      steers + 1,
                      intentLine,
                      signal,
                      current,
                    ).catch(intentFailed);
                  }
                }
                const messages = [];
                for (const message of taken) {
                  const loadedMessage = await loadMessage(message.id);
                  const { uploads, replyTo } = loadedMessage;
                  voice ||= loadedMessage.voice;
                  ownerMessage = true;
                  messages.push({
                    ...message,
                    ...(loadedMessage.audioCaption !== undefined
                      ? { audioCaption: loadedMessage.audioCaption }
                      : {}),
                    attachments: await stageUploads(uploads, loadedMessage.inputAttachments, {
                      transcribeAudio: loadedMessage.audioCaption === undefined,
                    }),
                    ...(replyTo ? { replyTo: describe(replyTo) } : {}),
                  });
                }
                return messages;
              },
        hasQueuedMessages:
          turn.background && !taskContext
            ? undefined
            : async () =>
                !(await Promise.resolve(dependencies.spendingLimit?.()).catch(() => true)) &&
                hasQueuedMessages(turn.session_id, turn.channel),
        currentLanguage:
          turn.background && ownerTask
            ? () =>
                loadConversationLanguage(pool, ownerId, threadId, undefined, {
                  turnId,
                  sessionId: turn.session_id,
                })
            : undefined,
        createAudio: async (text) => {
          explicitAudio = true;
          const audio = await fenced(() => dependencies.speech.synthesize(text, signal))();
          return attach(audio.bytes, audio.fileName, audio.mimeType);
        },
        publish: async (path, name) => {
          const read = dependencies.readArtifact;
          if (!read) throw new Error('Workspace file delivery is unavailable.');
          const targetPath = taskContext
            ? posix.resolve(`/workspace/${threadId}/tasks/${taskContext.id}`, path)
            : path;
          const resolved = artifacts.resolvePublication(threadId, targetPath, name);
          await ensureCurrent();
          const bytes = Buffer.from(
            await read(threadId, resolved.relativePath, fileBytes, 'publication'),
          );
          const kept = capture(resolved.fileName, undefined, resolved.relativePath);
          const artifact = await current((client) =>
            artifacts.storeArtifact(
              bytes,
              resolved.fileName,
              resolved.mimeType,
              threadId,
              client,
              undefined,
              false,
              'publish',
              'draft',
              kept,
            ),
          );
          captured.add(artifact.id);
          published.set(
            posix.resolve(
              `/workspace/${threadId}${taskContext ? `/tasks/${taskContext.id}` : ''}`,
              path,
            ),
            artifact,
          );
          shared.push(artifact);
          return artifact;
        },
        readProjectIndex: async () => {
          try {
            return await readFile(join(dataRoot, 'projects', 'index.md'), 'utf8');
          } catch {
            return '';
          }
        },
        readProjectFile: async (slug: string) => {
          try {
            return await readFile(join(dataRoot, 'projects', `${slug}.md`), 'utf8');
          } catch {
            return null;
          }
        },
        readWorkspaceFile:
          dependencies.readArtifact &&
          fenced(async (path, maxBytes) => {
            const bytes = await dependencies.readArtifact!(
              threadId,
              taskContext
                ? posix.resolve(`/workspace/${threadId}/tasks/${taskContext.id}`, path)
                : path,
              maxBytes,
            );
            replyGate.record('read_workspace_file', bytes);
            return bytes;
          }),
        publishScreenshot: async (bytes, name) => {
          const fileName =
            name && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.png$/.test(name) ? name : 'screenshot.png';
          const artifact = await attach(
            bytes,
            fileName,
            'image/png',
            '',
            false,
            'browser_screenshot',
          );
          shared.push(artifact);
          return artifact;
        },
        publishBrowserFile: attachFile,
      }),
    );
    const tokens = turnUsage();
    if (tokens)
      await pool
        .query(
          'UPDATE turns SET prompt_tokens=$1, completion_tokens=$2 WHERE id=$3 AND owner_id=$4',
          [tokens.prompt, tokens.completion, turnId, ownerId],
        )
        .catch((error) => logFailure('turn_usage_write_failed', error, { threadId, turnId }));
    if (result.trimmedContext && turn.channel === 'web' && !turn.background) {
      /*
       * One statement, so the marker exists only where the stamp was newly set: a second turn
       * cannot post it twice, and a failed insert cannot leave a stamp that means "already told"
       * with nothing told. The transient line under the composer says what this reply is missing;
       * this row is the durable half, at the boundary, for when the person scrolls back to it.
       *
       * The stamp is set by a turn the person is part of, never by a background or scheduled one:
       * nobody was watching that turn, so it does not spend the notice. The next turn they are in
       * posts the marker. That is deliberate - do not "fix" it by stamping the background turn,
       * which would tell a person about a boundary they never saw start.
       */
      const noticed = await pool.query<{ id: string }>(contextGapInsertSql, [
        threadId,
        randomUUID(),
        ownerId,
        threadId,
        turnId,
        contextGapMessage(loaded.context.replyLanguage),
        contextGapStreamId(turnId),
      ]);
      if (noticed.rowCount)
        trimmed({
          ownerId,
          threadId,
          turnId,
          ...(result.starvedContext ? { starved: true } : {}),
        });
    }
    if (!['succeeded', 'waiting_credentials', 'waiting_user'].includes(result.status))
      throw new Error('Invalid turn result.');
    // A turn that stopped before the work was done is not a result, whatever its reply says. The
    // Runtime names the cause it stopped for (the session ceiling, a model-call cap), so the record
    // Keeps that cause instead of reading one out of the reply's words.
    if (result.status === 'succeeded' && result.incomplete)
      throw Object.assign(new Error(`The turn ended unfinished: ${result.incomplete}`), {
        deferred: true,
      });
    // A reply that only promises the work is not a result: the turn is recorded as failed with
    // The phrase that gave it away, so no later measurement counts it as a capability that worked.
    if (result.status === 'succeeded' && !result.toolsRan) {
      const deferred = deferredReply(result.spokenReply ?? '');
      if (deferred)
        throw Object.assign(
          new Error(`The turn ended with a promise instead of a result: ${deferred}`),
          { deferred: true },
        );
    }
    if (taskContext && result.status === 'succeeded' && result.result)
      await post(result.result, shared.splice(0));
    /*
     * The reply admitted the work did not happen. The turn ended cleanly, so its status stays
     * succeeded, but a turn that says it did not do the thing is not a turn that did it: it must
     * not close a task as done, and its record must name this ending rather than only the status.
     */
    const gaveUp = result.unverifiedClaim?.kind === 'gave-up';
    /*
     * The close is guarded by the admission, and not only the fallback below: a turn can report a
     * task result and admit failure in the same reply, so closing on the first while recording the
     * second would answer "did that work" with done in the row the owner reads.
     */
    if (taskContext && result.completed && !gaveUp) taskSettle = result.completed;
    // A scheduled run can open a task of its own; the run's end is what closes it.
    const opened =
      !taskContext && result.status === 'succeeded'
        ? await dependencies.taskContext?.(ref)
        : undefined;
    if (opened && !taskSettle && !gaveUp) taskSettle = replies.at(-1)?.text.trim() || opened.title;
    // A reply the owner never received is a failure: the model wrote words and nothing carried
    // Them to the screen, so the request disappears with an answer nobody saw.
    const spoken = (result.spokenReply ?? '').trim();
    if (
      result.status === 'succeeded' &&
      spoken &&
      !replies.some(({ source }) => source.trim() === spoken)
    )
      throw new Error('The turn wrote a reply that never reached the owner.');
    // Silence is allowed only when the run declares it and nothing else reached the owner either.
    // A handover is read from what the code records rather than inferred from the shape: a task
    // This run opened, a child turn carrying the work on, or a reply posted as a handoff.
    if (
      result.status === 'succeeded' &&
      turn.source === 'user' &&
      !turn.background &&
      !spoken &&
      !result.silent &&
      replies.length === 0 &&
      shared.length === 0 &&
      published.size === 0 &&
      attachmentsStored === 0 &&
      !opened &&
      !plainReplies.some(({ handoff }) => handoff) &&
      !(
        await pool.query('SELECT 1 FROM turns WHERE owner_id=$1 AND parent_turn_id=$2 LIMIT 1', [
          ownerId,
          turnId,
        ])
      ).rowCount
    )
      throw new Error('The turn ended with an empty reply: nothing reached the owner.');
    if (shared.length && (result.status === 'succeeded' || !result.message))
      await post('', shared.splice(0));
    const finalReply = result.spokenReply
      ? replies.findLast(({ source }) => source.trim() === result.spokenReply!.trim())
      : replies.at(-1);
    const questionText =
      result.status === 'waiting_user' &&
      (result.waitingFor ?? 'question') === 'question' &&
      !result.handoffBrowserId
        ? result.message
        : undefined;
    const answerChoices =
      questionText && result.answerChoices
        ? answerChoicesSchema.parse(result.answerChoices)
        : undefined;
    let questionAudio: GeneratedAudio | undefined;
    const speechText = (
      questionText && answerChoices
        ? questionWithChoices(questionText, answerChoices)
        : (questionText ?? finalReply?.text)
    )
      ?.replace(/```[\s\S]*?```/g, '')
      .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/:[ \t]*$/gm, '')
      .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, '')
      .replace(/(\*\*|__|`)(.*?)\1/g, '$2')
      .trim();
    if (
      (result.status === 'succeeded' || questionText) &&
      ownerMessage &&
      speechText &&
      speechText.length <= 4096 &&
      !explicitAudio &&
      dependencies.speech.configured
    ) {
      try {
        const mode = await dependencies.audioReplies?.();
        if (mode === 'always' || (mode === 'voice' && voice)) {
          const audio = await fenced(() => dependencies.speech.synthesize(speechText, signal))();
          if (questionText) questionAudio = audio;
          else if (finalReply) {
            await current(async (client) => {
              const artifact = await artifacts.storeArtifact(
                audio.bytes,
                audio.fileName,
                audio.mimeType,
                threadId,
                client,
              );
              await insertAssistantMessage(
                client,
                ref,
                '',
                [artifact],
                undefined,
                finalReply.id,
                undefined,
                undefined,
                dependencies.analytics,
              );
            });
            refresh();
          }
        }
      } catch (error) {
        signal.throwIfAborted();
        logFailure('speech_reply_failed', error, { threadId, turnId });
      }
    }
    const written = await current(async (client) => {
      /*
       * A dropped final is recorded on the turn whatever the turn ends as: the drop happened before
       * the status was decided, and a record that only covers the success path would lose exactly
       * the case that matters, a turn stopped with an answer in hand.
       */
      /*
       * The other half of the runtime's `final dropped` line: what this result actually carried.
       * A stopped turn whose answer vanished shows up in a job log as a runtime line with no writer
       * warning after it. A turn that dropped nothing still leaves a trace, at info and without the
       * word `drop`, so the warning means a drop happened. Nothing here changes behaviour.
       */
      logDroppedFinalAtWriter({
        turnId,
        status: result.status,
        ...(result.droppedFinalStopped ? { stoppedChars: result.droppedFinalStopped } : {}),
      });
      if (result.status === 'succeeded') {
        const dropped = deliversDroppedFinal({
          status: result.status,
          ...(result.droppedFinal ? { droppedFinal: result.droppedFinal } : {}),
          ownerScheduled,
          delivered:
            replies.length > 0 ||
            shared.length > 0 ||
            published.size > 0 ||
            attachmentsStored > 0 ||
            Boolean(opened),
        });
        if (dropped) {
          await insertAssistantMessage(
            client,
            ref,
            dropped,
            [],
            undefined,
            undefined,
            undefined,
            undefined,
            dependencies.analytics,
          );
          /*
           * Counted on the turn, not just in a log line: if this fires on most scheduled runs then
           * the schedule prompt is teaching the model to answer in text it never sends, and the
           * prompt is the defect rather than the delivery.
           */
          await insertEvent(
            client,
            turnId,
            'delivered',
            'Delivered the answer the run wrote without sending it.',
          );
        }
        /*
         * A background run that delivered nothing and declared nothing has no trace of its silence:
         * the turn reads as a clean success, which the owner cannot tell from a run with nothing to
         * report. The fact is recorded here rather than a message invented to fill it, because a
         * silent run is allowed and a silent run that looks like a success is not.
         */
        else if (
          recordsSilentRun({
            background: turn.background,
            declaredSilent: Boolean(result.silent),
            delivered:
              replies.length > 0 ||
              shared.length > 0 ||
              published.size > 0 ||
              attachmentsStored > 0 ||
              Boolean(opened),
            dropped: Boolean(dropped),
          })
        )
          await insertEvent(client, turnId, 'silent', 'The run finished without sending anything.');
        /*
         * The ending is written under its own name, for the same reason the silent and delivered
         * rows exist: the status cannot tell this turn from one that did the work, and a record
         * that only a hand-written query can read is not a record the page or a count can use.
         *
         * One row, never two: a run that gave up and sent nothing is already on the record as
         * silent, and two rows describing the same ending would make the page pick one by
         * timestamp.
         */
        else if (gaveUp)
          await insertEvent(
            client,
            turnId,
            'gave_up',
            'The turn finished without doing what it was asked to do.',
          );
        /*
         * The task closes here, inside the transaction that is about to record the turn as
         * succeeded, and before that write so the turn is still the running row this is allowed
         * under. A turn that ends any other way never reaches this line, and a write that fails
         * takes the closed task back with it.
         */
        if (taskSettle) {
          const settled = await dependencies.settleTask?.(ref, taskSettle, client);
          /*
           * A close that declined is written on the turn. Without this the only trace is the task
           * still being open, which looks exactly like a turn that never asked to close it.
           */
          if (settled && !settled.closed)
            await insertEvent(
              client,
              turnId,
              'task_close_declined',
              `Task left open: the close did not take (${settled.reason ?? 'unknown'}).`,
            );
        }
        await cardInteractions.fulfillSession(client, turn.session_id);
        /*
         * The row says what happened, not how the turn ended internally: a give-up reached the end
         * of its work and its reply is the truth, but the status the owner reads must not say the
         * thing was done. The value is the one the event row already uses, so the record and the
         * page do not keep two vocabularies for one ending.
         */
        return finishTurn(client, turnId, gaveUp ? 'gave_up' : 'succeeded', {
          ...(result.unverifiedClaim
            ? { unverifiedClaim: JSON.stringify(result.unverifiedClaim) }
            : {}),
        });
      }
      const waiting = await finishTurn(client, turnId, 'waiting', {
        waitingReason:
          result.status === 'waiting_credentials'
            ? 'credentials'
            : (result.waitingFor ?? 'question'),
        handoffBrowserId: result.handoffBrowserId,
      });
      if (waiting && result.message) {
        if (questionAudio)
          shared.push(
            await artifacts.storeArtifact(
              questionAudio.bytes,
              questionAudio.fileName,
              questionAudio.mimeType,
              threadId,
              client,
            ),
          );
        const messageId = await insertAssistantMessage(
          client,
          ref,
          result.message,
          shared.splice(0),
          undefined,
          result.replyToMessageId,
          undefined,
          answerChoices,
          dependencies.analytics,
        );
        if (answerChoices) {
          await cardInteractions.openInteraction(client, {
            threadId,
            messageId,
            turnId,
            sessionId: turn.session_id,
            taskId: taskContext?.id ?? null,
            taskRevision: taskContext?.revision ?? null,
            options: answerChoices.options.map((opt) => ({
              id: opt.id,
              label: opt.label,
              ...(opt.description ? { description: opt.description } : {}),
            })),
            multiple: answerChoices.multiple,
          });
        }
        if (result.status === 'waiting_credentials' || result.waitingFor === 'credentials')
          await dependencies.bindVerificationQuestion?.(turnId, messageId, client);
      }
      return waiting;
    }).catch((error) => {
      if (!signal.aborted || timedOut) throw error;
    });
    if (timedOut) {
      outcome = 'failed';
      /*
       * The cause travels with the row. A scheduled run the clock stopped tells the person it
       * reached the limit it actually ran under; without this the row said runtime_limit and the
       * notice said nothing, which is the record being honest and the sentence being empty.
       */
      await failTurn(turnId, dependencies.present, runtimeLimitText(turnMaxWallClockMs), {
        expected: true,
        failure: 'unknown',
        stopCause: 'limit',
        cause: { reason: runtimeLimitNotice(turnMaxWallClockMs) },
      });
      return;
    }
    // The row is the record, not the runtime's own status: the write that finishes a turn only
    // Matches a running row, so a turn a Stop or a lost lease ended first is reported as what it is.
    outcome =
      written === false
        ? await storedTurnOutcome(turnId)
        : signal.aborted
          ? 'cancelled'
          : gaveUp
            ? 'gave_up'
            : result.status;
    if (outcome === 'waiting_credentials') waitingReason = 'credentials';
    else if (outcome === 'waiting_user') waitingReason = result.waitingFor ?? 'question';
  } catch (error) {
    if (stopping) {
      outcome = 'interrupted';
      return;
    }
    /*
     * The clock's own stop is settled first, and before any check on signal.aborted: a turn the clock
     * stopped is not a turn the owner cancelled, and the shared post below can throw, which would have
     * escaped this function with no row written at all.
     *
     * This only decides when the timer has not already written the row, which cannot happen while the
     * timer's own settle above is in place - and no case outside this module can reach it, because the
     * timer only exists inside this function. It stays so that the row cannot say cancelled or aborted
     * when the clock is what stopped the turn, if the timer's settle ever moves or is removed.
     */
    if (timedOut) {
      outcome = 'failed';
      await failTurn(turnId, dependencies.present, runtimeLimitText(turnMaxWallClockMs), {
        expected: true,
        failure: 'unknown',
        stopCause: 'limit',
        cause: { reason: runtimeLimitNotice(turnMaxWallClockMs) },
      }).catch(() => undefined);
      return;
    }
    if (shared.length) await post('', shared.splice(0)).catch(() => {});
    if (signal.aborted) {
      if (leaseLost) {
        outcome = 'interrupted';
        await failTurn(turnId, dependencies.present, interrupted, {
          cause: interruption(true, dependencies.desktopRuntime),
        });
        return;
      }
      outcome = 'cancelled';
      return;
    }
    if (error instanceof Error && error.message === spendingLimitReached) {
      limited = true;
      const limit = await dependencies.spendingLimit?.().catch(() => null);
      await failAtLimit(turnId, limit?.monthlyUsd);
    } else {
      const offline = offlineFailure(error, selectedModel?.provider);
      failure = offline ? 'offline' : error instanceof ModelRequestError ? 'model' : 'unknown';
      if (error instanceof ModelRequestError) {
        const status = Number(error.failure?.status);
        modelFailure = {
          kind:
            error instanceof ContextLimitError
              ? 'context_too_large'
              : (error.failure?.kind ?? 'unknown'),
          ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
        };
      }
      const output = modelOutputFailure(error);
      if (output) {
        modelOutput = true;
        modelFailure = { kind: output };
      }
      const host = failure === 'unknown' ? hostFailure(error) : undefined;
      const composed = host ? { text: host.text, advised: false } : failureParts(error);
      const reasonText = offline ? `${offline.reason} (${offline.code}).` : composed.text;
      // The product speaks one language. A failure line is product text, not a translation of the
      // Owner's message, so it is English whatever language the conversation is in.
      const paused = failure === 'model' ? (dependencies.modelBusy?.() ?? []) : [];
      const soonest = paused.length ? Math.min(...paused.map((item) => item.retryAt)) : undefined;
      const busy = humanFailureText(reasonText, composed.advised);
      // A busy line names the wait when the record holds one, so the owner is not told to
      // Wait a minute when the connection is back in twelve seconds. A road that was refused for
      // Its own model name is not busy at all, and its wait may never end: it gets its own line.
      const refused = everyRoadRefusedItsModel(paused.map((item) => item.reason ?? ''));
      const text = busy === busyLine ? (refused ? refusedModelLine : busyLineFor(soonest)) : busy;
      const presented = presentedFailureText(text, replyCommitted);
      const alternative =
        failure === 'model' || output ? dependencies.modelAlternative?.() : undefined;
      const server = Boolean(offline && dependencies.desktopRuntime);
      logFailure('turn_failed', error, {
        message: redactSecretText(error instanceof Error ? error.message : String(error)),
        ...(paused.length ? { paused: busyLogLine(paused) } : {}),
        threadId,
        turnId,
        sessionId: turn.session_id,
        databasePool: {
          max: pool.options.max,
          total: pool.totalCount,
          idle: pool.idleCount,
          waiting: pool.waitingCount,
        },
      });
      const retryableReadOnly = retriesTransientFailure({
        failure,
        replyCommitted,
        taskStarted,
        ownerMessageCount: ownerMessageIds.length,
        error,
        attempt: Number(turn.retry_count ?? 0),
        output,
      });
      if (retryableReadOnly) {
        const requeued = await transaction(async (client) => {
          if ((await lockThread(client)).id !== threadId) return false;
          const safe = await client.query<{ id: string }>(
            `${turnChainSql()}
             SELECT u.id FROM turns u
             WHERE u.id=$1 AND u.owner_id=$2 AND u.status='running'
               AND ($4::integer IS NULL OR u.fence_token=$4)
               AND u.outside_action_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM turns x JOIN chain c ON c.id=x.id WHERE x.outside_action_at IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
                 WHERE a.owner_id=u.owner_id AND a.status IN ('confirmed','executing','uncertain','completed'))
               AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.owner_id=u.owner_id AND t.turn_id=u.id)
             FOR UPDATE`,
            [turnId, ownerId, threadId, fenceToken ?? null],
          );
          if (!safe.rowCount) return false;
          // A refusal that states when the provider's allowance frees up is held until then.
          // One hold per turn, 90 seconds at most, instead of retrying inside the closed window.
          const hold = statedRetryHoldMs(reasonText, Number(turn.retry_count ?? 0));
          const retryAt = new Date(
            Date.now() + (hold ?? transientRetryDelayMs(Number(turn.retry_count ?? 0))),
          );
          await client.query(
            `UPDATE turns SET status='queued',retry_count=retry_count+1,started_at=NULL,
             lease_expires_at=NULL,fence_token=fence_token+1,start_after=$3
             WHERE id=$1 AND owner_id=$2`,
            [turnId, ownerId, retryAt],
          );
          await insertEvent(client, turnId, 'retry', `Retrying after transient failure: ${text}`);
          await sendDrain(client, threadId, retryAt);
          return true;
        }, pool).catch(() => false);
        if (requeued) {
          outcome = 'interrupted';
          refresh();
          return;
        }
      }
      await failTurn(turnId, dependencies.present, presented, {
        failure,
        /*
         * An error that says it did not run is Mute stating a fact about the owner's own setup: a
         * schedule with no saved instruction, a page that changed, a source that moved. Mute raised
         * it deliberately to tell the owner what to fix, so it is not a bug to file against Mute.
         */
        expected:
          error instanceof ToolFailureError ||
          error instanceof RepeatedFailureError ||
          error instanceof OutputLimitError ||
          host?.expected ||
          (error as { notRun?: boolean } | null)?.notRun === true,
        type: errorType(error),
        stopCause: error instanceof RepeatedFailureError ? 'circles' : undefined,
        next: alternative ?? (server ? offlineHint : undefined),
        contextExhausted: error instanceof ContextLimitError,
        cause: offline
          ? { ...offline, ...(server ? { link: 'server' as const } : {}) }
          : failure === 'model'
            ? { reason: [text, alternative].filter(Boolean).join(' '), link: 'models' }
            : undefined,
      });
    }
  } finally {
    clearInterval(leaseTimer);
    clock.clearTimeout(wallClockTimer);
    if (captured.size)
      try {
        const status = (
          await pool.query('SELECT status FROM turns WHERE id=$1 AND owner_id=$2', [
            turnId,
            ownerId,
          ])
        ).rows[0]?.status as string | undefined;
        if (status === 'succeeded' || status === 'waiting')
          await artifacts.promoteArtifacts([...captured]);
        else await artifacts.abandonArtifacts([...captured]);
      } catch (error) {
        logFailure('turn_artifact_settle_failed', error, { threadId, turnId });
      }
    if (signal.aborted && !stopping && !timedOut && !leaseLost)
      await cancellationTransaction(async (client) => {
        const stopped = await cancelTurn(
          client,
          [turnId],
          'Stopped: the owner stopped the turn before it finished.',
          { statuses: ['running'], lease: true },
        );
        return { rowCount: stopped.length };
      })
        .then(({ rowCount }) => {
          if (rowCount) refresh();
        })
        .catch((error: unknown) => logFailure('turn_cancellation_failed', error));
    if (work)
      dependencies.analytics?.({
        event: 'turn_completed',
        properties: {
          ...analyticsProperties,
          ...work,
          outcome,
          result:
            outcome === 'succeeded'
              ? replyCommitted
                ? 'reply'
                : 'no_reply'
              : outcome === 'waiting_user' || outcome === 'waiting_credentials'
                ? 'needs_owner'
                : outcome,
          duration_ms: Math.max(0, Date.now() - startedAt),
          queue_duration_ms: Math.max(0, startedAt - new Date(turn.created_at).getTime()),
          ...(waitingReason ? { waiting_reason: waitingReason } : {}),
          ...(outcome === 'failed'
            ? {
                failure_reason: limited
                  ? ('spending_limit' as const)
                  : modelOutput
                    ? ('model' as const)
                    : failure,
                ...(failure === 'model' || modelOutput
                  ? {
                      failure_class: modelFailure.kind,
                      ...(modelFailure.status ? { provider_status: modelFailure.status } : {}),
                    }
                  : {}),
              }
            : {}),
        },
      });
    running.delete(turnId);
  }
}

export async function stopThreadWorkers() {
  stopping = true;
  for (const timer of delayedDrains.values()) clearTimeout(timer);
  delayedDrains.clear();
  cancelTurnOperations();
  for (const controller of running.values()) controller.abort();
  await boss.stop({ graceful: true, timeout: 5000 });
  await Promise.race([
    Promise.allSettled([...inflight]),
    new Promise((resolve) => setTimeout(resolve, 5000).unref()),
  ]);
}
