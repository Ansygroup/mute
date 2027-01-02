import type { FlightSearch } from '../ports/flights.ts';
import type { SiteReads } from '../ports/site-reads.ts';
import type { PageReader } from '../ports/page-read.ts';
import { asAnswer } from '../shared/request-priority.ts';
import {
  anchorReply,
  noteDelta,
  noteSend,
  replyTiming,
  replyTimingLine,
} from '../shared/reply-timing.ts';
import { enterTurn } from '../shared/turn-scope.ts';
import type { PartsPlan } from '../shared/parts-plan.ts';
import { runParts, type PartsRun } from './parts.ts';
import { cardKind, presentationInputSchema, type Presentation } from '../shared/presentation.ts';
import {
  askedToRemember,
  memoryFirstInstruction,
  memorySaveCounter,
  saveTurnTools,
  withheldForSave,
  withoutSaveClaim,
} from '../shared/memory-save-gate.ts';
import { pathsFromArguments } from '../shared/tool-paths.ts';
import { proactiveUpdateSchema, sourceReadSchema } from '../shared/proactivity.ts';
import { appPages } from '../shared/app-links.ts';
import { admittedFailures, judgeReply, noticeOwed, writtenPaths } from '../shared/action-claims.ts';
import { splitQuestion } from '../shared/answer-choices.ts';
import type { OutputEvidence } from '../shared/output-rules.ts';
import { claimsCompletion } from '../shared/output-rules.ts';
import { requestedLocaleForReplyLanguage } from '../shared/reply-locale.ts';
import type { Claim } from '../shared/corrections.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import { Value } from '@sinclair/typebox/value';
import { Kind, Type } from '@sinclair/typebox';
import type {
  Agent,
  AgentEvent,
  AgentImage,
  AgentSession,
  AgentSessionOptions,
  AgentTool,
  AgentToolOutcome,
  AgentToolResult,
  BrowserStep,
  Documentation,
  MessageFailure,
  ModelFailure,
  RuntimeContext,
  RuntimeObservation,
  RuntimeResult,
  SkillLibrary,
} from '../ports/agent.ts';
import {
  appConfirmation,
  ContextLimitError,
  ModelRequestError,
  InvalidToolCallsError,
  MessageRejectedError,
  OutputLimitError,
  ToolFailureError,
} from '../ports/agent.ts';
import type { Computer, Workspace, WorkspaceSession } from '../ports/computer.ts';
import { BrowserActionError } from '../ports/computer.ts';
import { threadIdentity } from '../ports/thread-identity.ts';
import {
  compactHistory,
  compactMemory,
  forgetSentMemory,
  prepareSentMemory,
  compactOwnerContext,
  firstInstruction,
  languageInstruction,
  observerInstruction,
  scheduledInstruction,
  ownerContext,
  steeredInstruction,
  systemPrompt,
  type SentMemoryStore,
} from './prompt.ts';
import { untrustedBlock } from '../shared/untrusted.ts';
import { documentCharacters, documentTexts } from './document-text.ts';
import { pageTexts, urlsIn } from './page-text.ts';
import { rejectedToolName } from '../shared/tool-rejection.ts';
import { resumeCallNote, type CallDecision, type PendingCall } from '../shared/pending-call.ts';
import { kindOfTool } from '../shared/call-kind.ts';
import { approvalFor, decideToolCall, readsOnly, targetOf } from '../shared/autonomy.ts';
import type { Approval } from '../shared/autonomy.ts';
import { shorten } from '../shared/text.ts';
import { droppedFinalEvent, logDroppedFinal } from '../shared/final-drop.ts';
import { currentUserTime, localResultTimes } from './time-context.ts';
import {
  connectedTools,
  mcpNamespaces,
  muteTools,
  normalizePresentationInput,
  taskToolAllowed,
} from './tools.ts';
import type { ReplyDelivery, Turn } from './turn.ts';
import type { ExecutionScope, WorkspaceCommandRecord } from '../shared/execution.ts';
import type { MemoryBrief } from '../ports/memory-recall.ts';
import { announce, nextBudgetAlert, type BudgetAlert } from '../shared/budget-alerts.ts';
import {
  sessionCeilingNotice,
  sessionCeilingReached,
  sessionCeilingText,
} from '../shared/session-ceiling.ts';
import { chargeUsage, createTaskBudget } from './task-budget.ts';
import { parallelTools as parallelReadTools } from './parallel-tools.ts';
import { cappedTimeout, taskLimits, taskSandbox, type TaskSandbox } from '../shared/task-limits.ts';
import { delimit } from './untrusted.ts';
import { repeatedFailure } from './repeated-failure.ts';
import { deferrablePause } from './pause-deferral.ts';
import { stepApproval } from './batch-gate.ts';
import type { BatchCall } from '../shared/batch-approval.ts';
import type { ClaimSnapshot } from '../shared/browser-claims.ts';
import { browserTools, delimitedTools, parallelTools } from '../shared/tool-classification.ts';

const imageBytes = (5 * 1024 * 1024 * 3) / 4;
const invalidToolCall =
  /^(?:Validation failed for tool |Invalid (?:arguments for tool |[\w ]+ (?:input[.:]|arguments(?: at|[.:])))|Tool \S+ not found)/;
const repeatedToolFailure =
  /^(?:This source (?:failed during this check|check has reached its read limit)|Mute could not confirm it was still on the page and control it checked|(?:This connected|The selected) account changed\.|The trust check couldn|The action review model is unavailable|Mute could not write an accurate confirmation|The workspace command did not run)/;
function toolProgress() {
  const failures = new Map<string, { count: number; error: string }>();
  const failed = () => [...failures].find(([, failure]) => failure.count >= 5);
  return {
    rejected(name: string) {
      const failure = failures.get(name);
      return Boolean(failure && invalidToolCall.test(failure.error));
    },
    failure(redact: (text: string) => string) {
      const stop = failed();
      if (!stop) return;
      const [name, { error }] = stop;
      const message = redact(
        `The ${name} tool failed five times without a successful call. Last failure: ${error}`,
      );
      return invalidToolCall.test(error)
        ? new InvalidToolCallsError(message)
        : new ToolFailureError(message);
    },
    stopped(results: AgentToolOutcome[] = []) {
      for (const result of results) {
        if (result.error === undefined) failures.delete(result.name);
        else if (invalidToolCall.test(result.error) || repeatedToolFailure.test(result.error)) {
          failures.set(result.name, {
            count: (failures.get(result.name)?.count ?? 0) + 1,
            error: result.error,
          });
        }
      }
      return failed() !== undefined;
    },
  };
}
function withoutCard(error: { path: string; schema: unknown }, params: unknown) {
  if (
    error.path !== '/presentation' ||
    (error.schema as Record<symbol, unknown>)[Kind] !== cardKind.presentation
  )
    return;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return;
  const { presentation, ...rest } = params as Record<string, unknown>;
  if (typeof rest.text !== 'string' || !rest.text.trim()) return;
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) return;
  if ('pick' in presentation) return;
  const content = cardText(
    (presentation as { type?: unknown }).type === 'draft'
      ? { ...presentation, status: undefined }
      : presentation,
  );
  return content ? { ...rest, text: `${rest.text.trim()}\n\n${content}` } : rest;
}
const cardChrome = new Set(['version', 'type', 'sources', 'tone', 'pick', 'id']);
function cardText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(cardText).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value)
    .filter(([key]) => !cardChrome.has(key) && !key.endsWith('Id'))
    .map(([, entry]) => cardText(entry))
    .filter(Boolean)
    .join('\n');
}
function withNote(output: unknown, note: string) {
  if (isToolResult(output))
    return { ...output, content: [...output.content, { type: 'text' as const, text: note }] };
  return output && typeof output === 'object' && !Array.isArray(output)
    ? { ...output, note }
    : { result: output, note };
}
const inlineChars = 40_000;
const imageBudget = 16 * 1024 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

const parentTools = new Set([
  'computer',
  'sign_in',
  'pay',
  'ask_user',
  'send_message',
  'create_audio',
  'manage_apps',
  'task',
]);
const orderedTools = new Set([
  'apps',
  'files',
  'computer',
  'memory',
  'mute',
  'skills',
  'read_source',
  'proactive_issue',
]);
const admissions = new AsyncLocalStorage<{
  asked: boolean;
  admit(asks: boolean, read?: boolean): Promise<void>;
}>();
const nestedCalls = new AsyncLocalStorage<boolean>();
const confirmationNotice = 'The confirmation question is in chat. Wait for the reply.';
const reportingTools = new Set(['ask_user', 'send_message', 'share_file']);
const reportingTaskActions = new Set(['finish', 'list', 'stop', 'update']);
const limitActions = new Set(['usage_get', 'limits_update']);
const handedOffTools = new Set([
  ...reportingTools,
  'create_audio',
  'memory',
  'nod',
  'react_to_message',
  'skills',
  'task',
]);
const dollars = (value: number) => `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
export function webTarget(name: string, params: unknown, redact: (text: string) => string) {
  const input = (params ?? {}) as Record<string, unknown>;
  const first = (one: unknown, many: unknown) =>
    [one, ...(Array.isArray(many) ? many : [])].find(
      (value): value is string => typeof value === 'string' && value.trim() !== '',
    );
  if (name === 'web_search') {
    const query = first(input.query, input.queries);
    if (!query) return {};
    const text = redact(query)
      .replace(/(^|\s)-?(?:[a-z]+:|site\.)\S+/gi, ' ')
      .replace(/["“”]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text ? { detail: shorten(text, 40) } : {};
  }
  if (name !== 'fetch_content') return {};
  const url = first(input.url, input.urls);
  if (!url || !URL.canParse(url)) return {};
  return { detail: new URL(url).hostname.replace(/^www\./, '') };
}

function textResult(value: unknown): AgentToolResult {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
    details: {},
  };
}

const commandOutputChars = 16_000;
const omittedOutput = '[Earlier output omitted]\n';

function commandOutput(redact: (text: string) => string, text: string) {
  const safe = redact(text);
  return safe.length > commandOutputChars
    ? `${omittedOutput}${safe.slice(-(commandOutputChars - omittedOutput.length))}`
    : safe;
}

function isToolResult(value: unknown): value is AgentToolResult {
  const content = value && typeof value === 'object' && (value as AgentToolResult).content;
  return (
    Array.isArray(content) &&
    content.every((part: unknown) => {
      const item = part as Record<string, unknown> | null;
      return (
        (item?.type === 'text' && typeof item.text === 'string') ||
        (item?.type === 'image' &&
          typeof item.data === 'string' &&
          typeof item.mimeType === 'string')
      );
    })
  );
}

function withFolders(
  session: WorkspaceSession,
  path: string,
  folders: string[],
  sandbox?: TaskSandbox,
): WorkspaceSession {
  let created: Promise<void> | undefined;
  const ensure = (signal?: AbortSignal) =>
    (created ??= session
      .exec(`mkdir -p -- ${folders.map((folder) => `'${folder}'`).join(' ')}`, {
        signal,
        ...(sandbox && { environment: sandbox.environment }),
      })
      .then((result) => {
        if (result.exitCode)
          throw new Error(
            `Mute could not create the working folders for this work (exit code ${result.exitCode}).`,
          );
      })
      .catch((error) => {
        created = undefined;
        throw error;
      }));
  return {
    ...session,
    path,
    exec: async (command, options) => {
      await ensure(options?.signal);
      return session.exec(command, {
        ...options,
        ...(sandbox && {
          environment: { ...sandbox.environment, ...options?.environment },
          timeoutMs: cappedTimeout(options?.timeoutMs, sandbox.timeoutMs),
        }),
      });
    },
    ...(session.runConnectedCli
      ? {
          runConnectedCli: async (cli, args, environment, timeoutSeconds) => {
            await ensure();
            return session.runConnectedCli!(cli, args, environment, timeoutSeconds);
          },
        }
      : {}),
  };
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export interface ReplyGate {
  record(tool: string, output: unknown): void;
  check(text: string, plain: boolean, retryable?: boolean): string;
  /** The locale this turn's reply was requested in; undefined clears it (fail open). */
  setRequestedLocale?(locale: string | undefined): void;
}

const MEMORY_SELECT_BOX_MS = 2_000;

/**
 * Thrown when a batch stops because the owner is being asked something. It is not a failure: the turn
 * is waiting for his answer, and the run reports the wait instead of dying.
 */
class TurnAsked extends Error {
  constructor() {
    super('This turn is waiting for the owner.');
    this.name = 'TurnAsked';
  }
}

export function createAgentRuntime(dependencies: {
  /** How long one subagent may work before it is stopped and its part reported unfinished. */
  childTimeoutMs?: number;
  agent: Agent;
  computer: Computer;
  workspace: Workspace;
  skills?: SkillLibrary;
  documentation?: Documentation;
  flights?: FlightSearch;
  siteReads?: SiteReads;
  /*
   * Keeps what a page said and where it said it, so the browser window can pin a claim to the row
   * it came from instead of guessing from the text afterwards. Optional: a runtime without it
   * simply records nothing, and a claim without a record gets no pin.
   */
  browserClaims?: { record(snapshot: ClaimSnapshot): Promise<number> };
  /*
   * Reads one public page as markup, with no key and no browser. Injected so a keyless turn can
   * read a link before the request is built, the way a document's text is read.
   */
  pageReader?: PageReader;
  redactError?(text: string): string;
  redactCommand?(text: string): string;
  /*
   * What an owner rule that asks before a command needs from the server: the rule's verdict, the card
   * that lets the owner say yes, and the yes itself, spent once. The runtime asks and obeys; it never
   * reads the rules or the approvals table itself.
   */
  commandAsk?(input: {
    command: string;
    directory: string;
    turnId: string;
  }): Promise<{ refusal?: string } | undefined>;
  observe?(turnId: string, event: RuntimeObservation): void;
  /*
   * The reply gate, built by the caller: the runtime may not import from the server layer. One gate
   * per thread is created here from this factory, fed every tool result, and asked before a message
   * leaves.
   */
  replyGate?: () => ReplyGate;
  /* The approval store an initiative turn asks before it reaches outside itself. */
  approvals?: import('../shared/autonomy.ts').ApprovalPort;
  /*
   * The risk floor, built by the caller: the runtime may not import from the server layer. It
   * answers one question for one call - would running this be impossible to take back - and a
   * scheduled turn runs such a call only when this says no, or when the owner already said yes.
   * Saying nothing is not a no: a call nobody declared reversible is treated as one that cannot
   * be undone.
   */
  irreversible?(tool: string, args: Record<string, unknown>, asks: boolean): boolean;
  /*
   * The floor's other answer: nobody could judge this call, because nothing in it said what it would
   * do. It is refused rather than put to the owner, and the two facts are kept apart here because
   * they lead to different behaviour in a turn that can ask.
   */
  unjudgeable?(tool: string, args: Record<string, unknown>, asks: boolean): boolean;
  pendingCalls?: {
    record(
      turnId: string,
      call: PendingCall & { attempt: number; idempotencyKey: string },
    ): Promise<void>;
    setStatus(turnId: string, callId: string, status: PendingCall['status']): Promise<void>;
    /* A call the gate refused: kept so what a blocked turn wanted to do stays visible. */
    recordBlocked?(
      turnId: string,
      call: {
        id: string;
        tool: string;
        kind: PendingCall['kind'];
        target: string;
        /* The arguments it would have run with, so an answer can be bound to them. */
        args: Record<string, unknown>;
        reason: string;
        idempotencyKey: string;
      },
    ): Promise<void>;
    decide(turnId: string): Promise<Array<{ call: PendingCall; decision: CallDecision }>>;
    clear(turnId: string): Promise<void>;
  };
  /*
   * Counts which tools a turn actually used, so what stays always-on is chosen from data.
   * It keeps names, sizes and the paths a call named: never arguments, results or message text.
   */
  toolUsage?: {
    record(
      turnId: string,
      entry: {
        name: string;
        argumentCharacters: number;
        resultCharacters: number;
        paths?: readonly string[];
      },
    ): void;
  };
  /**
   * Keeps what this turn asked, answered and touched past the session it ran in, so a later
   * request reaches it by words instead of re-reading the history. It writes from records the
   * turn already stored and is idempotent per turn, so a retry cannot duplicate a turn.
   */
  episodic?: { record(turnId: string): Promise<boolean> };
  keepWarm?(threadId: string): Promise<boolean>;
  prepareMemory?(
    context: RuntimeContext,
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
    canContinue: () => boolean,
  ): Promise<MemoryBrief | undefined>;
  /**
   * How long the answer waits for the memory select. The select is optional work and the answer is
   * not: a free-tier connection answers one request at a time, so a select that runs first spends
   * the slot the answer needed. Past this box the turn goes on without a brief and the select's
   * result waits for the next turn.
   */
  memorySelectBoxMs?: number;
  withExecution?<T>(
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
    work: () => T,
  ): T;
  analyzeImages?(
    images: AgentImage[],
    request: string,
    signal: AbortSignal,
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
  ): Promise<string | undefined>;
}) {
  /*
   * Claims already made, per thread, with the evidence behind them at the time. A later result that
   * supersedes that evidence forces a correction sentence before the next message can leave.
   */
  const claimsByThread = new Map<string, Claim[]>();
  /*
   * How many times a turn already refused a reply for a save that never ran. It is keyed by turn
   * Because a retried send can arrive on a fresh turn object, and the rule is one correction per
   * Turn, not one per object.
   */
  const memorySaveByTurn = new Map<string, ReturnType<typeof memorySaveCounter>>();
  /*
   * One reply gate per thread, so the shape rule compares a reply with the one before it. It is
   * fed every tool result that returns, which is what a finished claim is held to.
   */
  const gatesByThread = new Map<string, ReplyGate>();
  const gateFor = (threadId: string): ReplyGate | undefined => {
    if (!dependencies.replyGate) return undefined;
    const existing = gatesByThread.get(threadId);
    if (existing) return existing;
    const created = dependencies.replyGate();
    gatesByThread.set(threadId, created);
    return created;
  };
  const { agent, computer, skills } = dependencies;
  const activeTurns = new Map<string, { abort(): void; done: Promise<void> }>();
  const sentMemory: SentMemoryStore = new Map();
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const completedDisposals = new Set<string>();

  // A brief from a select that missed its box, waiting for the next turn in the same thread.
  const pendingMemory = new Map<string, MemoryBrief>();

  async function runTurn(input: RuntimeContext): Promise<RuntimeResult> {
    if (disposed) throw new Error('The runtime has stopped.');
    threadIdentity(input.threadId);
    if (activeTurns.has(input.turnId)) throw new Error('This turn is already active.');
    enterTurn(input.turnId);
    const lifecycle = new AbortController();
    const context = { ...input, signal: AbortSignal.any([input.signal, lifecycle.signal]) };
    const { signal, threadId } = context;
    const sessionId = threadIdentity(context.sessionId);
    const browserId = sessionId;
    const execution: ExecutionScope = {
      threadId,
      sessionId,
      turnId: context.turnId,
      runId: context.turnId,
      browserId,
    };
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    let browsed = false;
    let session: AgentSession | undefined;
    let status: RuntimeResult['status'] = 'succeeded';
    let waitingForUser = false;
    let waitingFor: RuntimeResult['waitingFor'];
    let waitingMessage: string | undefined;
    let answerChoices: RuntimeResult['answerChoices'];
    /*
     * Where the browser provider said it last visited, per browser. It is published as the activity
     * row's page fact, with the host as the provider gave it (including www.) and the www. stripped
     * at display, so a browser row reads "Browsing example.com" rather than "Using the browser".
     * Do not read it as the page on screen: it is where the provider last went, not where it is.
     */
    const sites = new Map<string, string>();
    let stopped = false;
    let modelError: string | undefined;
    let contextExhausted = false;
    let modelFailure: ModelFailure | undefined;
    let modelIncomplete: 'output' | 'context' | undefined;
    const progress = toolProgress();
    /*
     * The model's own malformed call is not the world failing: it keeps its own five-call budget and
     * its own message (invalidToolCall, InvalidToolCallsError), so it is not counted here.
     */
    const repeated = repeatedFailure((failure) => invalidToolCall.test(failure));
    let completed = false;
    let lastReply = '';
    let lastReplyTo: string | null | undefined;
    let lastPresentation = '';
    let fallbackNoted: string | undefined;
    let trimmedContext = false;
    let starvedContext = false;
    let checkInSpent = context.checkIn?.spentUsd ?? 0;
    let checkInPlan = context.checkIn?.planUsd ?? 0;
    let checkInBlocked = false;
    let checkInStrikes = 0;
    let checkInStopped = false;
    let announcedBudgetAlerts: BudgetAlert[] = [];
    let announcedTokenAlerts: BudgetAlert[] = [];
    let sessionCalls = 0;
    let ceilingStopped = false;
    let capStopped: string | undefined;
    const overBudget = () =>
      context.checkIn !== undefined &&
      // Unknown is not zero: a call the ledger could not price leaves the spend unmeasurable, so
      // the ceiling holds by stopping rather than by counting that call as free.
      ((context.checkIn.unpriced ?? 0) > 0 || checkInSpent >= context.checkIn.budgetUsd);
    const countUsage = (event: AgentEvent) => {
      const usage =
        event.type === 'model_usage'
          ? event
          : event.type === 'provider_usage'
            ? event.usage
            : undefined;
      if (usage) {
        checkInSpent += usage.costUsd ?? usage.estimateUsd ?? 0;
        if (usage.costUsd == null) checkInPlan += usage.estimateUsd ?? 0;
        // Every call is counted against the task's own ceiling here, which is the one place a
        // Model call's usage is seen. chargeUsage adds the cache fields the provider reports
        // apart from input, so a cached task is measured by what it spent, not by what missed.
        if (taskBudget) chargeUsage(taskBudget, usage);
      }
    };
    const checkInUsed = () => {
      const plan = Math.min(checkInPlan, checkInSpent);
      if (plan < 0.005) return dollars(checkInSpent);
      return checkInSpent - plan < 0.005
        ? `${dollars(checkInSpent)} of ChatGPT plan usage at API prices`
        : `${dollars(checkInSpent)} (${dollars(plan)} of it ChatGPT plan usage at API prices)`;
    };
    const taskBudget = context.taskContext ? createTaskBudget() : undefined;
    let pendingReplies = Promise.resolve();
    const persistedStreams = new Set<string>();
    let streamId: string | undefined;
    let bufferedText = '';
    const timing = replyTiming(performance.now());
    let timingReported = false;
    const reportTiming = () => {
      if (timingReported) return;
      const line = replyTimingLine(context.turnId, timing);
      if (!line) return;
      timingReported = true;
      console.log(line);
    };
    let streamedText = '';
    let streamSubmitted = false;
    let speakNext = !context.taskContext;
    let owed: string[] = [];
    let owedRefused = false;
    let spoke = false;
    let waitingReplyTo: string | undefined;
    let answered = false;
    let lastNote = '';
    let finalText = '';
    let toolsOk = 0;
    let toolsFailed = 0;
    let lastToolFailure: { name: string; error: string } | undefined;
    let reported = false;
    let taskRecorded = false;
    let scheduleObserved = false;
    let languageChecked = false;
    let finalDelivered = false;
    /* An answer written by a run that does not speak: kept so the turn can deliver it. */
    let droppedFinal: string | undefined;
    let droppedFinalStopped: number | undefined;
    /* Every character the run has written this turn, cleared by nothing but delivery. */
    let writtenText = '';
    // Whether anything at all reached the owner's thread this turn. A turn that ends with a failed
    // tool and an empty last step is only a dead turn when this is still false: a pause, a card or
    // a line of text is a visible outcome, and silence beside it is the turn working as designed.
    let deliveredToOwner = false;
    let requestRevision = 0;
    let taskStartRevision: number | undefined;
    const activeToolCalls = new Set<Promise<unknown>>();
    const observe = (event: RuntimeObservation) => {
      if (signal.aborted && !(event.type === 'tool_end' && event.status === 'cancelled')) return;
      try {
        dependencies.observe?.(context.turnId, event);
      } catch {}
    };
    const children = new Set<AgentSession>();
    const abortSession = () => {
      for (const child of [session, ...children])
        void Promise.resolve()
          .then(() => child?.abort())
          .catch(() => {});
    };
    /*
     * The record of an answer that was written and not shown.
     *
     * A stopped turn's words are dropped on purpose: the owner stopped it or asked something else.
     * What must not happen is the drop leaving no trace, because a reply that vanishes looks exactly
     * like a model that said nothing. The row is appended to turn_events and changes nothing about
     * the turn, so it is written once, wherever the drop is seen first, and the count goes on the
     * result for the turn's own record.
     */
    let dropRecorded = false;
    const recordDrop = (chars: number) => {
      if (dropRecorded) return;
      const line = droppedFinalEvent(chars);
      if (!line) return;
      dropRecorded = true;
      droppedFinalStopped = chars;
      void context.emit('dropped_final', line).catch(() => {});
    };
    const abort = () => {
      stopped = true;
      /*
       * The stream dies with the session, so words the run had already written when it was stopped
       * never reach the handler below: no final arrives, and the text goes with no trace. The count
       * is taken here, at the stop, from what the run wrote and had not delivered.
       */
      if (!finalDelivered) recordDrop(writtenText.trim().length);
      lifecycle.abort();
      abortSession();
    };
    activeTurns.set(context.turnId, { abort, done });
    signal.addEventListener('abort', abort, { once: true });

    const coordinator = !context.taskContext && !context.background && !context.proactivity;
    let taskResult = '';
    let screened = false;
    const speaks = !context.proactivity && (!context.background || Boolean(context.taskContext));
    const stripToolMarkup = (text: string) =>
      text
        .replace(/<invoke\b[\s\S]*?(?:<\/invoke>|$)/gi, '')
        .replace(/<\/?(?:invoke|parameter|function_calls|antml:[a-z_]+)\b[^>]*>/gi, '')
        .replace(/[\u200b\ufeff]+$/g, '')
        .trim();
    const words = (text: string) => new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
    const restates = (text: string, earlier: string) => {
      if (text === earlier) return true;
      if (!earlier) return false;
      const lower = (set: Set<string>) => new Set([...set].map((word) => word.toLowerCase()));
      const [a, b] = [lower(words(text)), lower(words(earlier))];
      if (a.size < 6 || !b.size) return false;
      for (const word of a) if (!b.has(word)) return false;
      return true;
    };
    const deliverReply = async (
      text: string,
      id?: string,
      replyToMessageId?: string | null,
      presentation?: Presentation,
      handoff?: boolean,
      retryable = false,
    ): Promise<ReplyDelivery> => {
      signal.throwIfAborted();
      const trimmed = stripToolMarkup(text);
      const visual = presentation ? JSON.stringify(presentation) : '';
      const outcome: ReplyDelivery['presentation'] = presentation ? 'original' : 'none';
      const sameTarget = !replyToMessageId || !lastReplyTo || replyToMessageId === lastReplyTo;
      if (
        (!trimmed && !visual) ||
        (sameTarget && restates(trimmed, lastReply) && (!visual || visual === lastPresentation))
      )
        return { delivered: false, presentation: outcome };
      const options = retryable ? { retryable: true } : undefined;
      if (handoff) await context.reply(trimmed, id, replyToMessageId, presentation, true, options);
      else await context.reply(trimmed, id, replyToMessageId, presentation, undefined, options);
      lastPresentation = visual;
      lastReplyTo = replyToMessageId;
      if (id) persistedStreams.add(id);
      lastReply = trimmed;
      deliveredToOwner = true;
      return { delivered: true, presentation: outcome };
    };
    const reply = deliverReply;
    const answerFirst = (question = false) => {
      if (!owed.length || owedRefused || !speaks) return;
      owedRefused = true;
      throw new Error(
        `Not run, and no question was asked: the owner's latest messages have no answer yet. ${question ? 'Answer anything else they asked first with send_message (or one short lead line before the question), keep the question short, and call this again. If the question is all they need, call it again unchanged' : 'Answer them in text now, then call this again'}.`,
      );
    };
    let unreadRefused = -1;
    const unread = async () =>
      speaks && Boolean(context.hasQueuedMessages) && (await context.hasQueuedMessages!());
    const readFirst = async () => {
      if (unreadRefused === requestRevision || !(await unread())) return;
      unreadRefused = requestRevision;
      throw new Error(
        'Not run, and no question was asked: the owner sent new messages you have not read yet. They follow this result; read them, then ask only if you still need to.',
      );
    };
    let handoffBrowserId: string | undefined;
    let deferredPause:
      | {
          reason: Parameters<Turn['pause']>[0];
          message?: string;
          choices?: Parameters<Turn['pause']>[2];
          replyToMessageId?: string;
        }
      | undefined;
    let pausePromise: Promise<void> | undefined;
    const commitPause = async (
      reason: Parameters<Turn['pause']>[0],
      message?: string,
      choices?: Parameters<Turn['pause']>[2],
      replyToMessageId?: string,
    ) => {
      if (browsed) {
        const hold = computer.hold(browserId, true);
        if (reason === 'browser') await hold;
        else await hold.catch(() => {});
      }
      status = reason === 'credentials' ? 'waiting_credentials' : 'waiting_user';
      waitingFor = reason === 'browser' ? 'question' : reason;
      waitingMessage = message;
      waitingReplyTo = reason === 'question' ? replyToMessageId : undefined;
      answerChoices = reason === 'question' ? choices : undefined;
      if (reason === 'browser') handoffBrowserId = browserId;
      stopped = true;
      abortSession();
    };
    const pause: Turn['pause'] = async (reason, message, choices, options) => {
      if (reason === 'question') {
        if (!options?.answered && !splitQuestion(message ?? '').lead) answerFirst(true);
        if (options?.answered && options.deferred && (await unread())) return false;
        await readFirst();
      }
      if (options?.deferred && deferrablePause(reason)) {
        deferredPause = {
          reason,
          message,
          choices,
          replyToMessageId: options.replyToMessageId,
        };
        return true;
      }
      deferredPause = undefined;
      await commitPause(reason, message, choices, options?.replyToMessageId);
      return true;
    };
    const confirm = async (result: unknown) => {
      if (!(result && typeof result === 'object' && appConfirmation in result)) return result;
      const gate = admissions.getStore();
      if (gate) gate.asked = true;
      await pause('approval');
      return confirmationNotice;
    };

    const flushText = () => {
      if (bufferedText && !stopped && speaks) {
        if ((speakNext || owed.length) && (taskStartRevision !== requestRevision || owed.length)) {
          noteSend(timing, performance.now(), bufferedText.length);
          context.delta(bufferedText, (streamId ??= randomUUID()));
          reportTiming();
        }
        streamedText += bufferedText;
      }
      bufferedText = '';
    };
    const queueStreamReply = (text: string, id: string) => {
      streamSubmitted = true;
      if (!context.taskContext) {
        spoke = true;
      }
      pendingReplies = pendingReplies
        .then(async () => {
          await reply(text, id);
        })
        .finally(() => {
          // The reply is delivered either way, so the terminal signal is always sent.
          // Without it a persisted reply leaves the client waiting on a stream that never reports itself finished.
          persistedStreams.delete(id);
          context.delta('', id, true);
        });
      void pendingReplies.catch(() => {});
    };
    const completeStream = () => {
      flushText();
      if (streamId && speaks && !streamSubmitted) context.delta('', streamId, true);
      streamId = undefined;
      streamedText = '';
      streamSubmitted = false;
    };

    const spill = async (text: string) => {
      if (text.length <= inlineChars) return text;
      if (dependencies.workspace.available?.() === false) return text.slice(0, inlineChars);
      const name = `${randomUUID()}-error.txt`;
      try {
        await dependencies.workspace.writeArtifact(threadId, name, Buffer.from(text), signal);
        return `${text.slice(0, 2000)}\nThe full error is saved in the workspace file ${context.taskContext ? `/workspace/${threadId}/${name}` : name}. Read it there.`;
      } catch {
        return text.slice(0, inlineChars);
      }
    };
    const assertActive = () => {
      signal.throwIfAborted();
      if (waitingFor) throw new TurnAsked();
      if (stopped || status !== 'succeeded') throw new Error('This execution segment has stopped.');
      if (finalDelivered) throw new Error('The final answer is already delivered.');
    };
    const servers = new Map(
      mcpNamespaces(context.mcpServers ?? []).map(({ server, namespace }) => [
        namespace,
        server.name,
      ]),
    );
    const computerApps = new Map<string, string>();
    const refSnapshot = (ref: unknown) => /^@?([^:\s]+):/.exec(String(ref ?? ''))?.[1];
    const learnComputerApps = (params: unknown, output: unknown) => {
      const { action, pid } = (params ?? {}) as { action?: unknown; pid?: unknown };
      const found = (output ?? {}) as {
        apps?: { pid?: unknown; bundle?: unknown; name?: unknown }[];
        pid?: unknown;
        bundle?: unknown;
        name?: unknown;
      };
      for (const app of action === 'apps' ? (found.apps ?? []) : action === 'open' ? [found] : [])
        if (typeof app.name === 'string') {
          computerApps.set(`pid:${app.pid}`, app.name);
          computerApps.set(`bundle:${app.bundle}`, app.name);
        }
      const app = computerApps.get(`pid:${pid}`);
      if (app && (action === 'snapshot' || action === 'find'))
        for (const [, snapshot] of JSON.stringify(output ?? '').matchAll(/@([a-z0-9]+):e\d/gi))
          computerApps.set(`ref:${snapshot}`, app);
    };
    const appName = (name: string, params: unknown) => {
      if (name.startsWith('mcp__')) return servers.get(name.split('__')[1]);
      if (name === 'files') return 'local files';
      if (name === 'computer') {
        const { pid, bundle, ref } = (params ?? {}) as Record<string, unknown>;
        return (
          computerApps.get(`ref:${refSnapshot(ref)}`) ??
          computerApps.get(`pid:${pid}`) ??
          computerApps.get(`bundle:${bundle}`)
        );
      }
      if (name !== 'apps') return undefined;
      const { action, args } = (params ?? {}) as {
        action?: unknown;
        args?: { connectionId?: unknown };
      };
      if (typeof action !== 'string' || action === 'SEARCH_TOOLS') return undefined;
      const apps = context.connectedApps ?? [];
      return (
        apps.find((app) => app.connectionId && app.connectionId === args?.connectionId) ??
        apps.find((app) => action.startsWith(`${app.slug.toUpperCase()}_`))
      )?.name;
    };
    const guard = (
      name: string,
      params: unknown,
      execute: () => Promise<unknown>,
      { nested = false, execution: source = execution } = {},
    ): Promise<AgentToolResult> => {
      const label = name.replaceAll('_', ' ');
      const pending = (async () => {
        assertActive();
        const revision = requestRevision;
        if (context.proactivity) {
          const safe =
            name === 'read_source' ||
            name === 'proactive_issue' ||
            name === 'task' ||
            (name === 'ask_user' && overBudget()) ||
            (name === 'memory' &&
              [
                'memory_read',
                'memory_find',
                'history_search',
                'notification_preferences_get',
              ].includes(String((params as { action?: unknown })?.action)));
          if (!safe)
            throw new Error(
              'This tool is unavailable in proactive work. Only supported reads and private preparation are allowed.',
            );
        }
        const allowedTools = context.taskContext?.tools;
        if (allowedTools && !taskToolAllowed(allowedTools, name))
          throw new Error(
            `This task may use only these tools: ${allowedTools.join(', ')}. The ${label} tool is not on that list, so it was not run.`,
          );
        if (
          context.taskContext &&
          context.currentLanguage &&
          !languageChecked &&
          name === 'send_message' &&
          (params as { intent?: unknown } | null)?.intent === 'final'
        ) {
          languageChecked = true;
          const latest = await context.currentLanguage().catch(() => undefined);
          if (latest?.owner && latest.owner.at > (context.conversationLanguage?.owner?.at ?? '')) {
            context.conversationLanguage = latest;
            throw new Error(
              `Not sent: the owner wrote again after this task started (${latest.owner.at}): ${JSON.stringify(latest.owner.text)}. Write this message in the language of that latest message unless it is too short to tell, then call send_message again.`,
            );
          }
        }
        if (
          coordinator &&
          !nested &&
          taskStartRevision === revision &&
          !owed.length &&
          !handedOffTools.has(name)
        )
          throw new Error(
            'Not run: this request is already handed to a task, which does this work. Do not repeat it in chat. Start a task for any other request, or end the turn.',
          );
        if (
          context.spendingLimitReached &&
          !reportingTools.has(name) &&
          !(name === 'mute' && limitActions.has(String((params as { action?: unknown })?.action)))
        )
          throw new Error(
            `The owner's ${dollars(context.spendingLimitReached.monthlyUsd)} monthly spending limit is reached, so only changing spending limits and replying work now.`,
          );
        const ceiling = context.sessionCeiling;
        if (
          ceiling &&
          !reportingTools.has(name) &&
          !(name === 'mute' && limitActions.has(String((params as { action?: unknown })?.action)))
        ) {
          const calls = ceiling.callsUsed + sessionCalls;
          const reached = sessionCeilingReached(ceiling, calls, Date.now());
          if (reached) {
            const text = sessionCeilingText(ceiling, calls, Date.now(), reached);
            if (!ceilingStopped) {
              ceilingStopped = true;
              await context.emit('limit_stopped', text);
              if (ceiling.kind === 'run')
                await deliverReply(sessionCeilingNotice(ceiling, calls, Date.now(), reached));
            }
            throw new Error(text);
          }
        }
        if (
          overBudget() &&
          !reportingTools.has(name) &&
          !(
            name === 'task' &&
            reportingTaskActions.has(String((params as { action?: unknown }).action))
          )
        ) {
          if (source === execution) checkInBlocked = true;
          const unpriced = context.checkIn!.unpriced ?? 0;
          throw new Error(
            unpriced > 0
              ? `This run's spend cannot be counted: ${unpriced} of its model ${unpriced === 1 ? 'call' : 'calls'} recorded no price, so Mute stopped at the run's ${dollars(context.checkIn!.budgetUsd)} ceiling rather than spend past a figure it cannot measure. Do no more work now. Call ask_user to say what continuing would do, and ask whether to keep going.`
              : `This work has passed the ${dollars(context.checkIn!.budgetUsd)} check-in since the owner's last message.${checkInPlan >= 0.005 ? ' Some of it is ChatGPT plan usage counted at API prices, which costs the owner nothing extra; write {plan} where you state that part.' : ''} Do no more work now. Call ask_user to state the cost and what continuing would do, then ask whether to keep going. Write {spent} exactly where the question states what this work has used; Mute puts in the current amount when it asks. Follow the shared reporting rules for any result you include.`,
          );
        }
        if (taskBudget && !reportingTools.has(name)) {
          const used = taskBudget.exceeded();
          if (used)
            throw new Error(
              `${used} Do no more work on this task: report what you have and what is left.`,
            );
        }
        sessionCalls += 1;
        const id = randomUUID();
        const started = performance.now();
        const eventLabel =
          (name === 'browser' || name === 'computer') &&
          typeof (params as { action?: unknown })?.action === 'string'
            ? `${label} ${(params as { action: string }).action}`
            : label;
        const redactCommand = name === 'bash' ? dependencies.redactCommand : undefined;
        const commandLine = (params as { command?: unknown } | null)?.command;
        const command =
          redactCommand && typeof commandLine === 'string'
            ? redactCommand(commandLine).slice(0, 4000)
            : undefined;
        const event = (record?: WorkspaceCommandRecord, outcome?: string) => {
          const web = webTarget(name, params, dependencies.redactError ?? String);
          const app = appName(name, params);
          /*
           * The app a call names, and never the page it was on: a browser's last visit is where it
           * last was, not where the call happened, so a host in the app field tells the reader the
           * page. The visit goes into the detail instead, which is where a place belongs.
           */
          const visited =
            browserTools.has(name) && sites.has(source.browserId)
              ? sites.get(source.browserId)
              : undefined;
          const detail = web.detail ?? visited;
          return {
            execution: source,
            callId: id,
            ...(app ? { app } : {}),
            ...(detail ? { detail } : {}),
            ...(record && command !== undefined ? { command: record } : {}),
            ...(outcome ? { outcome } : {}),
          };
        };
        /*
         * Every tool leaves a short outcome behind, not only the commands: the owner's report has
         * to say what a call produced, and "it succeeded" is not evidence. Redacted first,
         * flattened to one line, then capped so one row cannot grow with the output.
         */
        const outcomeText = (value: string) =>
          dependencies.redactError
            ? dependencies.redactError(value).replace(/\s+/g, ' ').trim().slice(0, 500)
            : undefined;
        const end = (fields: {
          status: 'succeeded' | 'failed' | 'cancelled';
          output?: unknown;
          error?: string;
          failure?: MessageFailure;
        }) => {
          // Every tool call ends here, including tools the provider runs itself, so usage is
          // Counted at this point: the name and two sizes, never the arguments or result.
          dependencies.toolUsage?.record(context.turnId, {
            name,
            argumentCharacters: JSON.stringify(params ?? null).length,
            resultCharacters: JSON.stringify(fields.output ?? fields.error ?? null).length,
            paths: pathsFromArguments(params),
          });
          return observe({
            execution: source,
            type: 'tool_end',
            id,
            name,
            ...fields,
            finishedAt: new Date().toISOString(),
            durationMs: performance.now() - started,
          });
        };
        observe({
          execution: source,
          type: 'tool_start',
          id,
          name,
          input: params,
          startedAt: new Date().toISOString(),
        });
        const catalogResult =
          name === 'manage_apps' && (params as { action?: unknown })?.action === 'discover';
        let result: AgentToolResult;
        try {
          assertActive();
          await untilAborted(pendingReplies, signal);
          assertActive();
          await context.emit('tool_start', label, event({ command }));
          assertActive();
          const output = await untilAborted(nestedCalls.run(nested, execute), signal);
          signal.throwIfAborted();
          if (name === 'computer') learnComputerApps(params, output);
          if (
            name === 'send_message' &&
            (params as { intent?: unknown } | null)?.intent === 'final'
          ) {
            const delivery = output as ReplyDelivery;
            if (delivery.delivered && revision === requestRevision) finalDelivered = true;
          }
          if (name === 'task' || name === 'share_file') taskRecorded = true;
          if (
            name === 'send_message' ||
            name === 'create_audio' ||
            (name === 'task' &&
              ['start', 'reply'].includes(String((params as { action?: unknown } | null)?.action)))
          )
            reported = true;
          if (
            name === 'task' &&
            ['start', 'reply'].includes(String((params as { action?: unknown } | null)?.action))
          ) {
            taskStartRevision = revision;
            const request = (params as { request?: unknown }).request;
            owed = owed.filter((owedId) => owedId !== request);
          }
          const { commandOutput: fullOutput, ...toolResult } = isToolResult(output)
            ? output
            : textResult(output);
          result = toolResult;
          taskBudget?.spend();
          if (!nested && !reportingTools.has(name))
            context.recordToolResult?.(
              name,
              fullOutput ??
                result.content
                  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                  .join('\n'),
            );
          if (!stopped)
            await context.emit(
              'tool_complete',
              eventLabel,
              event(
                redactCommand && {
                  ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
                  output: commandOutput(
                    redactCommand,
                    fullOutput ??
                      result.content
                        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                        .join('\n'),
                  ),
                },
                outcomeText(
                  fullOutput ??
                    result.content
                      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                      .join('\n'),
                ),
              ),
            );
          const notice =
            output === confirmationNotice ||
            (name === 'browser_run' &&
              typeof output === 'object' &&
              output !== null &&
              Object.keys(output).join() === 'steps,stopped,result' &&
              (output as { result?: unknown }).result === confirmationNotice);
          if (
            !nested &&
            !notice &&
            (delimitedTools.has(name) || name.startsWith('mcp__') || catalogResult)
          )
            result = delimit(
              name,
              result,
              name === 'apps' ||
                name === 'computer' ||
                name === 'read_source' ||
                name === 'proactive_issue' ||
                name === 'codemode' ||
                name.startsWith('mcp__')
                ? context.timeZone
                : undefined,
            );
          else if (!nested && !notice) {
            const times = localResultTimes(
              result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
              context.timeZone,
            );
            if (times)
              result = { ...result, content: [{ type: 'text', text: times }, ...result.content] };
          }
          if (context.checkIn && !reportingTools.has(name)) {
            const alert = nextBudgetAlert(
              checkInSpent,
              context.checkIn.budgetUsd,
              announcedBudgetAlerts,
            );
            if (alert) {
              announcedBudgetAlerts = announce(announcedBudgetAlerts, alert);
              result = {
                ...result,
                content: [
                  {
                    type: 'text',
                    text: `This work has used ${checkInUsed()} of its ${dollars(context.checkIn.budgetUsd)} ceiling. Tell the owner where it stands and what is left when you next report.`,
                  },
                  ...result.content,
                ],
              };
            }
          }
          // The task's own token ceiling, said out loud as a number while there is still room to
          // Change course, rather than only at the point where it stops the work.
          if (taskBudget && !reportingTools.has(name)) {
            const tokens = taskBudget.tokensUsed();
            const alert = nextBudgetAlert(tokens, taskBudget.tokensLimit(), announcedTokenAlerts);
            if (alert) {
              announcedTokenAlerts = announce(announcedTokenAlerts, alert);
              result = {
                ...result,
                content: [
                  {
                    type: 'text',
                    text: `This task has used ${tokens.toLocaleString('en-US')} of its ${taskBudget.tokensLimit().toLocaleString('en-US')} tokens. Tell the owner where it stands and what is left when you next report.`,
                  },
                  ...result.content,
                ],
              };
            }
          }
          toolsOk += 1;
          repeated.succeeded(name);
          end({ status: 'succeeded', output: fullOutput === undefined ? output : toolResult });
        } catch (error) {
          if (!stopped)
            await context
              .emit(
                'tool_failed',
                eventLabel,
                event(
                  redactCommand && {
                    output: commandOutput(
                      redactCommand,
                      error instanceof Error ? error.message : String(error),
                    ),
                  },
                  outcomeText(error instanceof Error ? error.message : String(error)),
                ),
              )
              .catch(() => {});
          const browserFailure = error instanceof BrowserActionError ? error.message : undefined;
          const failure = signal.aborted
            ? 'The action was cancelled.'
            : await spill(
                (dependencies.redactError ?? String)(
                  browserFailure ?? (error instanceof Error ? error.message : String(error)),
                ),
              );
          if (!signal.aborted) {
            toolsFailed += 1;
            repeated.failed(name, error, eventLabel);
            lastToolFailure = { name, error: failure };
          }
          end({
            status: signal.aborted ? 'cancelled' : 'failed',
            error: failure,
            ...(name === 'send_message' && !signal.aborted
              ? { failure: error instanceof MessageRejectedError ? error.reason : 'delivery' }
              : {}),
          });
          if (
            !signal.aborted &&
            !stopped &&
            status === 'succeeded' &&
            name === 'browser' &&
            (params as { action?: unknown }).action === 'click' &&
            error instanceof BrowserActionError &&
            error.code === 'browser_click_intercepted'
          )
            return textResult({ status: 'blocked', code: error.code, message: browserFailure });
          throw new Error(failure);
        }
        signal.throwIfAborted();
        return result;
      })();
      activeToolCalls.add(pending);
      void pending.finally(() => activeToolCalls.delete(pending)).catch(() => {});
      return pending;
    };
    let taskWorkspace: WorkspaceSession | undefined;
    try {
      signal.throwIfAborted();
      const screenSources = () =>
        context.proactivity?.screen?.(
          {
            notificationRule: context.notificationRule ?? null,
            rules: context.rules ?? null,
            memory: context.memory ?? '',
            timeZone: context.timeZone ?? null,
          },
          signal,
          () => !overBudget(),
        );
      const screening = await untilAborted(
        Promise.resolve(
          dependencies.withExecution
            ? dependencies.withExecution({ ...execution, onEvent: countUsage }, screenSources)
            : screenSources(),
        ),
        signal,
      );
      const sourceReads = Array.isArray(screening)
        ? delimit('read_source', textResult(screening), context.timeZone)
            .content.map((part) => (part.type === 'text' ? part.text : ''))
            .join('\n')
        : undefined;
      if (screening === true) {
        await context.emit('source_screened', '', { execution });
        completed = screened = true;
        return { status };
      }
      if (dependencies.prepareMemory && !overBudget() && !context.spendingLimitReached) {
        const box = dependencies.memorySelectBoxMs ?? MEMORY_SELECT_BOX_MS;
        const select = dependencies.prepareMemory(
          context,
          { ...execution, onEvent: countUsage },
          () => !stopped && !overBudget(),
        );
        // The select is not abandoned, only waited on for the box: it finishes in the background
        // And its brief waits for the next turn in this thread.
        const late = select.then(
          (brief) => {
            if (brief) pendingMemory.set(threadId, brief);
          },
          () => {},
        );
        let timer: ReturnType<typeof setTimeout> | undefined;
        const boxed = await untilAborted(
          Promise.race([
            select,
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => resolve(undefined), box);
            }),
          ]),
          signal,
        ).finally(() => clearTimeout(timer));
        signal.throwIfAborted();
        if (boxed) context.memoryBrief = boxed;
        else {
          const cached = pendingMemory.get(threadId);
          if (cached) context.memoryBrief = cached;
          console.warn(
            `[memory] the select missed its ${box}ms box; the answer went without a fresh brief`,
          );
        }
        void late;
        if (overBudget())
          throw new Error(
            `This work has used ${checkInUsed()}, past the ${dollars(context.checkIn!.budgetUsd)} check-in. Reply to keep going.`,
          );
      }
      await mkdir(context.workspacePath, { recursive: true, mode: 0o700 });
      const rootWorkspace = dependencies.workspace.open({
        threadId,
        workspacePath: context.workspacePath,
        signal,
        ...(context.taskContext && {
          task: {
            id: context.taskContext.id,
            limits: taskLimits(context.taskContext.tools),
          },
        }),
      });
      taskWorkspace = rootWorkspace;
      let workspace = rootWorkspace;
      if (context.taskContext) {
        const owned = rootWorkspace.path;
        const path = owned.endsWith(`/tasks/${context.taskContext.id}`)
          ? owned
          : `${owned}/tasks/${context.taskContext.id}`;
        const folders = [`${path}/drafts`, `${path}/outputs`, `${rootWorkspace.path}/shared`];
        workspace = withFolders(
          rootWorkspace,
          path,
          folders,
          taskSandbox(context.taskContext.tools),
        );
      }
      const browser: Computer = {
        ...computer,
        act: (id, action, actionSignal) =>
          computer.act(
            id,
            { ...action, timeZone: context.timeZone, locale: context.locale },
            actionSignal,
          ),
      };
      let decided = Promise.resolve(false);
      const admission = () => {
        const earlier = decided;
        let decide!: (asks: boolean) => void;
        const own = new Promise<boolean>((resolve) => {
          decide = resolve;
        });
        decided = Promise.all([earlier, own]).then(([before, asks]) => before || asks);
        const gate = {
          asked: false,
          admit: async (asks: boolean, read = false) => {
            if (asks) {
              answerFirst();
              await readFirst();
            }
            if (!asks) decide(false);
            if (!read && (await earlier))
              throw new Error(
                "Not run, and no question was asked for it: an earlier call in this step is waiting for the owner's answer. Call it again after they answer.",
              );
          },
        };
        return { gate, settle: () => decide(gate.asked) };
      };
      const sandboxTool =
        (source: ExecutionScope, cwd: string): AgentSessionOptions['runTool'] =>
        (name, params, run, options) => {
          const admitted = name === 'bash' ? admission() : undefined;
          const pending = guard(
            name,
            params,
            async () => {
              if (!admitted) return run();
              await admitted.gate.admit(false);
              assertActive();
              const input = params as { command?: unknown; timeout?: unknown };
              if (
                typeof input?.command !== 'string' ||
                (input.timeout !== undefined &&
                  (typeof input.timeout !== 'number' || !Number.isFinite(input.timeout)))
              )
                throw new Error('The workspace command or timeout is invalid.');
              /*
               * An owner rule that asks before a command is decided before the command runs. With no
               * such rule this returns nothing and the call runs exactly as it did before the rule
               * could reach a command at all.
               */
              const asked = await dependencies.commandAsk?.({
                command: input.command,
                directory: cwd,
                turnId: context.turnId,
              });
              if (asked?.refusal) throw new Error(asked.refusal);
              return untilAborted(run(signal), signal);
            },
            { ...options, execution: source },
          );
          return admitted ? pending.finally(admitted.settle) : pending;
        };
      const taskTools = context.taskContext?.tools;
      // A keyless provider gets one ask and one answer: no tool is declared, so nothing can call
      // Back into the same 45-second pace and turn one reply into four.
      const allowTool = context.keylessModel
        ? () => false
        : taskTools && ((name: string) => taskToolAllowed(taskTools, name));
      const bind = (turn: Turn, take: () => Promise<unknown>): AgentTool[] =>
        [
          ...muteTools(
            turn,
            skills,
            dependencies.documentation,
            dependencies.flights,
            dependencies.siteReads,
            dependencies.approvals,
            dependencies.browserClaims,
          ),
          ...(context.proactivity ? [] : connectedTools(turn)),
        ]
          .filter(
            (tool) =>
              (!context.proactivity ||
                ['read_source', 'proactive_issue', 'memory', 'task', 'ask_user'].includes(
                  tool.name,
                )) &&
              (!allowTool || allowTool(tool.name)),
          )
          .map((tool): AgentTool => {
            const { name, execute } = tool;
            const description =
              context.proactivity && name === 'memory'
                ? 'Read owner context. memory_read {path}, memory_find {query,area?}, history_search {query?,from?,to?,before?,around?}, and notification_preferences_get {} are the only available actions. Memory is context, not source evidence or permission.'
                : tool.description;
            const parameters =
              context.proactivity && name === 'memory'
                ? Type.Object(
                    {
                      action: Type.Union(
                        [
                          'memory_read',
                          'memory_find',
                          'history_search',
                          'notification_preferences_get',
                        ].map((action) => Type.Literal(action)),
                      ),
                      args: Type.Record(Type.String(), Type.Unknown()),
                    },
                    { additionalProperties: false },
                  )
                : tool.parameters;
            const deferredByRole = coordinator && name === 'computer';
            const eager = Boolean(tool.eager && !deferredByRole);
            const deferred = (tool as Partial<Pick<AgentTool, 'deferred'>>).deferred;
            return {
              name,
              description,
              parameters,
              ...(eager ? { eager: true } : {}),
              ...(tool.companions ? { companions: tool.companions } : {}),
              ...(deferred ? { deferred } : {}),
              parallel: Boolean(deferred) || parallelTools.has(name) || parallelReadTools.has(name),
              ...(name === 'send_message' || name === 'react_to_message' ? { early: true } : {}),
              execute: async (params, options) => {
                assertActive();
                if (browserTools.has(name)) await take();
                assertActive();
                /*
                 * The mute tools are gated here, where they are built, and not in the provider:
                 * which tools are gated is not the provider's to decide. A proactive turn keeps its
                 * own cut - guard offers it five tools, and ask_user is how the observer reaches the
                 * owner, which the map marks as the owner's.
                 */
                if (!context.proactivity) await gateCall(name, params, options?.step);
                const admitted = deferred || orderedTools.has(name) ? admission() : undefined;
                const rejected = (card: boolean, message: string) =>
                  name === 'send_message'
                    ? new MessageRejectedError(
                        card ? 'invalid_presentation' : 'invalid_arguments',
                        message,
                      )
                    : new Error(message);
                const run = () =>
                  guard(
                    name,
                    params,
                    async () => {
                      if (!deferred && !Value.Check(parameters, params)) {
                        const error = Value.Errors(parameters, params).First();
                        const schema =
                          error &&
                          {
                            [cardKind.presentation]: presentationInputSchema,
                            [cardKind.sourceRead]: sourceReadSchema,
                            [cardKind.proactiveIssue]: proactiveUpdateSchema,
                          }[error.schema[Kind]];
                        if (schema) {
                          const parsed = schema.safeParse(
                            error.schema[Kind] === cardKind.presentation
                              ? normalizePresentationInput(error.value)
                              : error.value,
                          );
                          const issues = new Map<string, string>();
                          for (const issue of parsed.success ? [] : parsed.error.issues) {
                            const at = [error.path, ...issue.path].join('/');
                            if (!issues.has(at) && issues.size < 5) issues.set(at, issue.message);
                          }
                          if (issues.size) {
                            const problem = [...issues]
                              .map(([at, message]) => `${at}: ${message}`)
                              .join('; ');
                            const textOnly = progress.rejected(name)
                              ? withoutCard(error, params)
                              : undefined;
                            if (textOnly && Value.Check(parameters, textOnly))
                              return withNote(
                                await execute(textOnly),
                                `The message was delivered with the card's content as plain text, because the card was still invalid at ${problem}. Do not send it again. Read visual-replies before the next card.`,
                              );
                            throw rejected(
                              error.schema[Kind] === cardKind.presentation,
                              `Invalid ${name} arguments at ${problem}${error.schema[Kind] === cardKind.presentation ? `. Correct the presentation and call ${name} again; read visual-replies for its current schema.` : ''}`,
                            );
                          }
                        }
                        throw rejected(
                          false,
                          `Invalid ${name} arguments${error ? ` at ${error.path || '/'}: ${error.message}` : ''}.`,
                        );
                      }
                      return execute(params);
                    },
                    { execution: turn.execution, nested: Boolean(options?.nested) },
                  );
                return admitted
                  ? admissions.run(admitted.gate, run).finally(admitted.settle)
                  : run();
              },
            };
          });
      const saveFirst = memoryFirstInstruction(context.prompt);
      const saveAsked = askedToRemember(context.prompt);
      const saveTurn = saveTurnTools(saveAsked);
      const baseSystem =
        context.proactivity?.instructions ??
        systemPrompt(workspace, dependencies.skills, context.taskContext, context.background);
      const system = saveFirst ? `${saveFirst}\n\n${baseSystem}` : baseSystem;
      // The compact prompt variant is gone: it was the same text as the full one once the
      // Compact-only blocks moved into the work-detail guide, so it carried no difference.
      const compactInstructions = {
        systemPrompt: system,
        ownerContext: compactOwnerContext(context),
        ...(context.replyLanguage ? { replyLanguage: context.replyLanguage } : {}),
      };
      const ownerGate = () =>
        admissions.getStore()?.admit ??
        (async (asks: boolean) => {
          if (!asks) return;
          answerFirst();
          await readFirst();
        });
      const produced: OutputEvidence[] = [];
      /*
       * Whether the memory tool actually ran this turn, and how many times the reply gate already
       * refused a save request. The model says it saved without calling the tool, so the gate needs
       * its own record rather than the reply's wording.
       */
      let memorySave: 'none' | 'saved' | 'failed' = 'none';
      // Read through a function so the marker written inside a tool call is visible here, past the
      // Type checker's narrowing of a let that closures assign.
      const memoryWasSaved = () => memorySave === 'saved';
      const shared = {
        context: {
          ...context,
          requestCredential: (input: Parameters<RuntimeContext['requestCredential']>[0]) =>
            context.requestCredential(input, ownerGate()),
          ...(context.requestPayment
            ? {
                requestPayment: (input: unknown) => context.requestPayment!(input, ownerGate()),
              }
            : {}),
          integration: (
            action: string,
            args: Record<string, unknown>,
            callSignal?: AbortSignal,
            admit?: (asks: boolean, read?: boolean) => Promise<void>,
          ) => {
            const gate = admissions.getStore()?.admit;
            return context.integration(
              action,
              args,
              callSignal,
              admit
                ? async (asks: boolean, read?: boolean) => {
                    await admit(asks, read);
                    await gate?.(asks, read);
                  }
                : gate,
              nestedCalls.getStore(),
            );
          },
          manage: async (action: string, args: Record<string, unknown>) => {
            const result = await context.manage(action, args, admissions.getStore()?.admit);
            signal.throwIfAborted();
            if (action === 'schedule_record_observation') scheduleObserved = true;
            if (action === 'memory_forget' || action === 'memory_control')
              context.memoryBrief = undefined;
            return result;
          },
          ...(context.browserStep
            ? {
                browserStep: (request: BrowserStep) => context.browserStep!(request, ownerGate()),
              }
            : {}),
        },
        computer: browser,
        reply: async (
          text: string,
          id?: string,
          replyToMessageId?: string,
          presentation?: Presentation,
          handoff?: boolean,
          partial?: boolean,
        ) => {
          const chat = !context.taskContext && !handoff;
          const delivery = await reply(text, id, replyToMessageId, presentation, handoff, true);
          if (delivery.delivered && chat && !partial) {
            spoke = true;
          }
          if (delivery.delivered && !handoff)
            owed = replyToMessageId
              ? owed.filter((owedId) => owedId !== replyToMessageId)
              : partial
                ? owed
                : [];
          if (delivery.delivered && claimsCompletion(text)) {
            const log = claimsByThread.get(context.threadId) ?? [];
            log.push({ text, evidence: produced.slice() });
            claimsByThread.set(context.threadId, log.slice(-20));
          }
          return delivery;
        },
        pause,
        checkInCost: () =>
          overBudget()
            ? {
                spent: dollars(checkInSpent),
                plan: dollars(Math.min(checkInPlan, checkInSpent)),
              }
            : undefined,
        confirm,
        evidence: () => produced,
        checkReply: (text: string) => {
          let counter = memorySaveByTurn.get(context.turnId);
          if (!counter) {
            counter = memorySaveCounter();
            memorySaveByTurn.set(context.turnId, counter);
          }
          const memory = counter.check({
            ownerText: context.prompt,
            saved: memorySave === 'saved',
            failed: memorySave === 'failed',
            ...(context.replyLanguage ? { replyLanguage: context.replyLanguage } : {}),
          });
          if (memory.refuse) throw new Error(memory.instruction);
          if (memory.note) text = `${withoutSaveClaim(text)}\n\n${memory.note}`;
          const gate = gateFor(context.threadId);
          if (!gate) return text;
          gate.setRequestedLocale?.(requestedLocaleForReplyLanguage(context.replyLanguage));
          try {
            return gate.check(text, true, true);
          } catch (error) {
            /*
             * The gate refuses by throwing its own error type, which lives in the server layer. The
             * runtime reads the name and the message rather than the class, so the boundary holds.
             */
            if ((error as { name?: string }).name === 'ReplyNotVerified')
              throw new Error((error as Error).message);
            throw error;
          }
        },
        claims: () => claimsByThread.get(context.threadId) ?? [],
        visited: (browserId: string, url: string) => {
          /* What the browser was actually on. The screen drops the www., the row keeps it. */
          const host = URL.parse(url)?.host;
          if (host) sites.set(browserId, host);
        },
      };
      /*
       * What one subagent ended with, so a run of parts can tell a finished part from one that
       * stopped short, and record which agent did it: its own run id is its session and its browser.
       */
      const runChild = async (
        title: string,
        instruction: string,
        agentId: string = randomUUID(),
      ): Promise<{
        status: 'done' | 'needs-you';
        text: string;
        reason?: string;
        agent: string;
      }> => {
        assertActive();
        const runId = agentId;
        const childBrowser = runId;
        const source: ExecutionScope = {
          ...execution,
          runId,
          parentRunId: execution.runId,
          browserId: childBrowser,
        };
        const childPath = `${workspace.path}/.nod/runs/${runId}`;
        const childWorkspace = withFolders(workspace, workspace.path, [childPath]);
        let browsed = false;
        let answer = '';
        let partialAnswer = '';
        let draftText = '';
        let partialFresh = false;
        let draftFresh = false;
        const childFindings: string[] = [];
        let failure: string | undefined;
        let incomplete = false;
        let completed = false;
        const childProgress = toolProgress();
        let childSteps = 0;
        let capped = false;
        const maxChildSteps = 6;
        const spent = () =>
          Promise.reject(new Error('No tool steps are left. Answer now with what you found.'));
        const recordFinding = (name: string, output: unknown) => {
          partialFresh = false;
          draftFresh = false;
          const text = isToolResult(output)
            ? output.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
            : typeof output === 'string'
              ? output
              : JSON.stringify(output);
          const compact = text.trim();
          if (!compact) return;
          childFindings.push(`${name}: ${shorten(compact, 1_500)}`);
          if (childFindings.length > maxChildSteps) childFindings.shift();
        };
        const collectedAnswer = () =>
          answer.trim() ||
          (draftFresh && draftText.trim()) ||
          (partialFresh && partialAnswer.trim()) ||
          (childFindings.length
            ? `Partial findings before stopping:\n${childFindings.join('\n\n')}`
            : '') ||
          partialAnswer.trim() ||
          draftText.trim();
        const childTool = sandboxTool(source, childPath);
        const childTimeoutMs = dependencies.childTimeoutMs ?? 45_000;
        let childTimedOut = false;
        const childTimer = setTimeout(() => {
          childTimedOut = true;
          void Promise.resolve()
            .then(() => child?.abort())
            .catch(() => {});
        }, childTimeoutMs);
        childTimer.unref?.();
        await context.emit('agent_start', title, { execution: source });
        let child: AgentSession | undefined;
        try {
          child = await agent.open({
            ...source,
            ...((context.delegateModel ?? context.model)
              ? { model: context.delegateModel ?? context.model }
              : {}),
            ...(context.modelChosen ? {} : { lighterEffort: true }),
            automatic: Boolean(context.automatic),
            ephemeral: true,
            ...(allowTool ? { allowTool } : {}),
            systemPrompt: system,
            ownerContext: ownerContext(context),
            ...(context.replyLanguage ? { replyLanguage: context.replyLanguage } : {}),
            compactInstructions,
            tools: bind({ ...shared, execution: source }, async () => {
              browsed = true;
            })
              .filter((tool) => !parentTools.has(tool.name))
              .map((tool) => ({
                ...tool,
                execute: async (params, options) => {
                  if (capped) return spent();
                  partialFresh = false;
                  draftFresh = false;
                  const result = await tool.execute(params, options);
                  recordFinding(tool.name, result);
                  return result;
                },
              })),
            workspace: { ...childWorkspace, path: childPath },
            timeZone: context.timeZone,
            runTool: async (name, params, run, options) => {
              if (capped) return spent();
              partialFresh = false;
              draftFresh = false;
              const result = await childTool(name, params, run, options);
              recordFinding(name, result);
              return result;
            },
            shouldStop: (results) => {
              if (stopped || overBudget() || childProgress.stopped(results) || capped) return true;
              capped = ++childSteps >= maxChildSteps;
              return false;
            },
            onEvent: (event) => {
              countUsage(event);
              if (event.type === 'message_start') {
                draftText = '';
                draftFresh = true;
              }
              if (event.type === 'text_delta') draftText += event.text;
              if (event.type === 'message_end') {
                if (draftText.trim()) {
                  partialAnswer = draftText.trim();
                  partialFresh = draftFresh && !event.beforeTool;
                }
                draftText = '';
                draftFresh = false;
                if (event.status === 'incomplete') incomplete = true;
              }
              if (event.type === 'final') {
                answer = event.text;
                draftText = '';
              }
              if (event.type === 'error') failure = event.message;
              if (
                event.type === 'final' ||
                (event.type === 'message_end' && event.status === 'succeeded')
              ) {
                failure = undefined;
                incomplete = false;
              }
            },
          });
          children.add(child);
          assertActive();
          await child.prompt(
            `${currentUserTime(context.timeZone)}\nYou are a subagent doing one part of the owner's request: ${title}\n${instruction}\nBe fast and focused: you have at most ${maxChildSteps} tool steps and ${Math.round(childTimeoutMs / 1000)} seconds. Use web_search, fetch_content or a few targeted browser steps. When fetch_content cannot read a site the task names, open it in the browser before you report; if a site blocks you or takes more than 2–3 tries, report what you found so far instead of looping. Your working directory is ${childPath}. Write new files there. The shared workspace is ${workspace.path}. Give complete file paths in your answer. Return any question or browser blocker to the parent agent. Do not hand your browser to the owner. Your final answer goes back to the parent agent, so include every result it needs.`,
            [],
          );
          const childFailure = childProgress.failure(dependencies.redactError ?? String);
          if (childFailure) throw childFailure;
          if (childTimedOut && !stopped) {
            completed = true;
            /*
             * The part is unfinished, not the job: the parent still finishes with the other parts
             * and says which one is short. The answer is labelled where it appears, because a
             * parent that quotes it would otherwise hand the owner a draft as a conclusion.
             */
            const partial = collectedAnswer();
            const reason = `Stopped after ${Math.round(childTimeoutMs / 1000)}s with this part unfinished.`;
            return {
              status: 'needs-you',
              reason,
              text: partial
                ? `${reason} What it had so far, not a conclusion:\n\n${partial}`
                : `${reason} Use what other subagents found or try one quick lookup.`,
              agent: runId,
            };
          }
          if (failure) throw new Error(`The subagent model request failed: ${failure}`);
          if (incomplete) throw new Error('The subagent response was incomplete.');
          assertActive();
          completed = true;
        } finally {
          clearTimeout(childTimer);
          if (child) children.delete(child);
          await Promise.resolve()
            .then(() => child?.dispose())
            .catch(() => {});
          if (browsed) await computer.discard(childBrowser).catch(() => {});
          await context
            .emit(
              completed ? 'agent_complete' : stopped ? 'agent_cancelled' : 'agent_failed',
              title,
              { execution: source },
            )
            .catch(() => {});
        }
        signal.throwIfAborted();
        return {
          status: 'done',
          text: collectedAnswer() || 'The subagent finished without an answer.',
          agent: runId,
        };
      };
      const delegate = async (title: string, instruction: string) =>
        (await runChild(title, instruction)).text;
      /*
       * One task, several agents at once. The plan decides which parts are independent; this runs
       * the independent ones together, gives every part the whole task and what the parts before it
       * found, and hands all of it to one merge agent that delivers the single answer. Each part
       * runs as its own subagent, so each has its own session and its own browser to be watched in.
       */
      const parts = async (plan: PartsPlan): Promise<PartsRun> => {
        assertActive();
        /*
         * The screen reads the split and each part's state from the turn's own events: the plan
         * once, so the parts that have not started are visible as queued, and then one event per
         * change with the part's agent id, which is also its browser, so that agent's own work can
         * be watched while it runs.
         */
        const note = (
          type: string,
          summary: string,
          agent: string | null,
          status: string,
          detail: string,
        ) =>
          void context
            .emit(type, summary, {
              execution: agent
                ? { ...execution, runId: agent, parentRunId: execution.runId, browserId: agent }
                : execution,
              detail,
              outcome: status,
            })
            .catch(() => {});
        note(
          'parts_plan',
          `Split into ${plan.parts.length} parts: ${plan.parts.map((part) => part.title).join(', ')}`,
          null,
          'planned',
          // The plan itself, so the screen can show the parts that have not started yet.
          JSON.stringify({
            parts: plan.parts.map((part) => ({
              id: part.id,
              title: part.title,
              needs: part.needs,
            })),
            merge: plan.merge.title,
          }),
        );
        return runParts({
          plan,
          runPart: (part, prompt, _signal, agent) => runChild(part.title, prompt, agent),
          runMerge: (prompt, _signal, agent) => runChild(plan.merge.title, prompt, agent),
          onStatus: (record) =>
            note('part_status', record.title, record.agent, record.status, record.id),
          ...(signal ? { signal } : {}),
        }).then((run) => {
          // The merge agent is the last one the owner sees working, so it gets the same line.
          note(
            'part_status',
            plan.merge.title,
            run.merged.agent ?? null,
            run.merged.status,
            'merge',
          );
          return run;
        });
      };
      const tools = bind(
        {
          ...shared,
          execution,
          delegate,
          parts,
        },
        async () => {
          if (!browsed) await computer.hold(browserId, false).catch(() => {});
          browsed = true;
        },
      );
      const instruct = (instruction: string) =>
        `${currentUserTime(context.timeZone)}\n${instruction}`;
      const { takeMessages } = context;
      const root = resolve(context.workspacePath);
      const inline = async (
        attachments: RuntimeContext['attachments'],
        request: string,
        budget = { left: imageBudget },
      ) => {
        const images: AgentImage[] = [];
        const paths: string[] = [];
        const omitted = new Set<string>();
        for (const attachment of attachments) {
          if (!imageTypes.has(attachment.mimeType)) continue;
          const path = resolve(attachment.path);
          if (!path.startsWith(root + sep)) continue;
          const limit = Math.min(imageBytes, budget.left);
          try {
            const bytes =
              (session?.readsImages !== false || dependencies.analyzeImages) && limit > 0
                ? Buffer.from(
                    attachment.id && context.readAttachment
                      ? await context.readAttachment(
                          { id: attachment.id, mimeType: attachment.mimeType },
                          limit,
                          signal,
                        )
                      : await dependencies.workspace.readArtifact(
                          threadId,
                          relative(root, path),
                          limit,
                          'attachment',
                        ),
                  )
                : undefined;
            signal.throwIfAborted();
            if (!bytes || bytes.length > limit) omitted.add(attachment.path);
            else {
              budget.left -= bytes.length;
              paths.push(attachment.path);
              images.push({
                type: 'image',
                data: bytes.toString('base64'),
                mimeType: attachment.mimeType,
              });
            }
          } catch {
            signal.throwIfAborted();
            omitted.add(attachment.path);
          }
        }
        if (session?.readsImages === false) {
          let description: string | undefined;
          if (
            images.length &&
            dependencies.analyzeImages &&
            !overBudget() &&
            !context.spendingLimitReached
          ) {
            try {
              description = await untilAborted(
                dependencies.analyzeImages(images, request, signal, {
                  ...execution,
                  onEvent: countUsage,
                }),
                signal,
              );
            } catch {
              signal.throwIfAborted();
            }
          }
          for (const path of paths) omitted.add(path);
          return {
            images: [],
            omitted,
            analysis: description
              ? untrustedBlock(
                  'image analysis',
                  JSON.stringify({ files: paths.map((path) => relative(root, path)), description }),
                )
              : undefined,
          };
        }
        return { images, omitted };
      };
      // A PDF or a Word file is read here, before the request is built, because the free tier
      // Declares no tools: `workspace_read` can open these files, but a turn with no tools never
      // Gets to call it, and the model then answers that it has no way to read the attachment.
      const documents = (attachments: RuntimeContext['attachments']) =>
        documentTexts(attachments, async (attachment, limit) => {
          const path = resolve(attachment.path);
          if (!path.startsWith(root + sep))
            throw new Error('This attachment is outside the workspace.');
          if (attachment.id && context.readAttachment) {
            try {
              return await context.readAttachment(
                { id: attachment.id, mimeType: attachment.mimeType },
                limit,
                signal,
                // A PDF and a Word file are application/*, and the reader's default is image/*.
                // Measured 2026-12-16: with the default, a 623-byte PDF came back "unavailable"
                // And the owner was told the file needs a provider key.
                'application/',
              );
            } catch (error) {
              signal.throwIfAborted();
              void error;
            }
          }
          return dependencies.workspace.readArtifact(
            threadId,
            relative(root, path),
            limit,
            'attachment',
          );
        });
      const nativeAudio = (attachments: RuntimeContext['attachments'], fallback: string) => {
        if (!session?.readsAudio || !context.readAudio) return;
        const files = attachments.flatMap(({ id, mimeType, input }) =>
          input && id && mimeType.startsWith('audio/') ? [{ id, mimeType }] : [],
        );
        return files.length ? { files, fallback } : undefined;
      };
      /*
       * Which of the three turns this is. A turn the owner is in, or one his own schedule started,
       * has him behind it; an automatic turn with no task behind it does not.
       */
      const turnKind =
        context.turnKind ??
        (!context.automatic
          ? 'interactive'
          : context.taskContext
            ? 'owner-scheduled'
            : 'initiative');
      /*
       * Whether this turn can ask the owner at all. A schedule cannot and refuses; a task he
       * started can and raises the card. The two are both owner-scheduled, so the kind alone
       * cannot answer this, and a turn that does not say is treated as one that cannot ask.
       */
      const asks = context.asks ?? turnKind !== 'owner-scheduled';
      /*
       * One verdict per step, shared by every call in it: the question is asked once, and no call
       * starts before the answer covers the whole batch. The provider hands in the calls its
       * assistant message asked for, so the verdict exists before the first of them runs.
       */
      const steps = new WeakMap<readonly BatchCall[], Promise<string | undefined>>();
      /*
       * Whether the step raised a card, kept beside the verdict: the sentence says the step did not
       * run, and only the hook knows whether that was a question put to the owner or a refusal no
       * answer could buy.
       */
      const stepAsked = new WeakMap<readonly BatchCall[], { asked: boolean }>();
      const stepRefusal = (calls: readonly BatchCall[]) => {
        const known = steps.get(calls);
        if (known) return known;
        const state = { asked: false };
        const pending = stepApproval({
          calls,
          turnKind,
          approvals: dependencies.approvals,
          turnId: context.turnId,
          asks,
          irreversible: (call) =>
            dependencies.irreversible?.(call.action, call.args ?? {}, asks) !== false,
          unjudgeable: (call) =>
            dependencies.unjudgeable?.(call.action, call.args ?? {}, asks) === true,
          onAsk: () => {
            state.asked = true;
          },
        });
        steps.set(calls, pending);
        stepAsked.set(calls, state);
        return pending;
      };
      /*
       * The one gate, for every call a turn makes. A turn with nobody in it may only read or write
       * inside its own scope; anything that reaches outside needs an approval bound to this action
       * and this target, and is refused before its implementation runs. The tools the provider wraps
       * and the mute tools built in this file both come through here, so no group is gated by
       * accident of where the provider happens to call runTool.
       */
      const gateCall = async (
        name: string,
        params: unknown,
        step?: readonly BatchCall[],
      ): Promise<Approval | undefined> => {
        const target = targetOf(params);
        const args = (params ?? {}) as Record<string, unknown>;
        const refused = step ? await stepRefusal(step) : undefined;
        const { approval, raised } =
          !refused && dependencies.approvals
            ? await approvalFor(dependencies.approvals, {
                tool: name,
                turnKind,
                target,
                args,
                turnId: context.turnId,
                asks,
                irreversible: dependencies.irreversible?.(name, args, asks) !== false,
                unjudgeable: dependencies.unjudgeable?.(name, args, asks) === true,
              })
            : { approval: undefined };
        const gate = refused
          ? { allow: false as const, reason: refused }
          : decideToolCall({
              tool: name,
              turnKind,
              target,
              approval,
              read: readsOnly(name, params),
              irreversible: dependencies.irreversible?.(name, args, asks) !== false,
              unjudgeable: dependencies.unjudgeable?.(name, args, asks) === true,
              asks,
            });
        if (!gate.allow) {
          // Kept before the throw, so a refusal is visible after the turn that hit it.
          await dependencies.pendingCalls
            ?.recordBlocked?.(context.turnId, {
              id: randomUUID(),
              tool: name,
              kind: kindOfTool(name),
              target,
              args,
              reason: gate.reason,
              idempotencyKey: randomUUID(),
            })
            .catch(() => {});
          /*
           * A turn that can ask raises the card and then waits for the answer, the way an app
           * confirmation does: it ends as waiting rather than dying on the call, so the owner's
           * answer resumes the work instead of leaving a task that stopped at its first
           * irreversible step. A turn that cannot ask has nobody to resume it, and keeps the
           * refusal as the record - which is the whole difference the rule draws.
           */
          const stepAskedTheOwner = step ? stepAsked.get(step)?.asked === true : false;
          if (turnKind === 'owner-scheduled' && asks && (stepAskedTheOwner || raised === true)) {
            await pause('approval');
            throw new TurnAsked();
          }
          throw new Error(gate.reason);
        }
        return approval;
      };
      await context.emit('agent_start', 'Main agent', { execution });
      let compactedDuringTurn = false;
      const opening = agent.open({
        ...execution,
        ...(context.model ? { model: context.model } : {}),
        ...(!context.modelChosen && (context.taskContext || coordinator)
          ? { lighterEffort: true }
          : {}),
        automatic: Boolean(context.automatic),
        contextRestart: context.contextRestart,
        ...(context.proactivity ? { restricted: true } : {}),
        ...(allowTool ? { allowTool } : {}),
        newRequest: !context.resumed,
        ...(context.scheduleCache ? { scheduleCache: context.scheduleCache } : {}),
        ...(sessionId === threadId && !context.proactivity && dependencies.keepWarm
          ? { keepWarm: () => dependencies.keepWarm!(threadId) }
          : {}),
        systemPrompt: system,
        ownerContext: ownerContext(context),
        ...(context.replyLanguage ? { replyLanguage: context.replyLanguage } : {}),
        ...(saveAsked
          ? { withheldTools: () => withheldForSave(saveAsked, memorySave === 'saved') }
          : {}),
        ...(saveTurn.length ? { preferTools: saveTurn } : {}),
        compactInstructions,
        tools,
        workspace,
        ...(context.readAudio ? { readAudio: context.readAudio } : {}),
        timeZone: context.timeZone,
        runTool: async (name, params, run, options) => {
          /*
           * The step is decided as a whole before its first call runs: when one call in it needs the
           * owner's answer, every call in it is refused, including the reads, so the step cannot
           * partly run before the question.
           */
          const approval = await gateCall(name, params, options?.step);
          const target = targetOf(params);
          const inner = sandboxTool(execution, workspace.path);
          const store = dependencies.pendingCalls;
          if (!store || options?.nested) {
            const result = await inner(name, params, run, options);
            if (
              name === 'memory' &&
              (params as { action?: string } | undefined)?.action === 'memory_learn'
            )
              memorySave = (result as { error?: unknown } | undefined)?.error ? 'failed' : 'saved';
            return result;
          }
          const call = {
            id: randomUUID(),
            tool: name,
            kind: kindOfTool(name),
            status: 'started' as const,
            attempt: 1,
            /*
             * Under an approval, the key is the approval's own id: a retry after a crash between
             * the call and its result reuses the key the store already holds instead of looking
             * like a second send.
             */
            idempotencyKey: approval?.id ? `approval:${approval.id}` : randomUUID(),
          };
          // Recorded before the call goes out, so a turn that stops mid-call leaves a row.
          // A resumed turn then decides from that row.
          // Only a returned result marks it done.
          await store.record(context.turnId, call).catch(() => {});
          const result = await inner(name, params, run, options);
          await store.setStatus(context.turnId, call.id, 'done').catch(() => {});
          produced.push({ source: name, id: call.id, version: 'done' });
          if (
            name === 'memory' &&
            (params as { action?: string } | undefined)?.action === 'memory_learn'
          )
            memorySave = (result as { error?: unknown } | undefined)?.error ? 'failed' : 'saved';
          gateFor(context.threadId)?.record(name, result);
          return result;
        },
        shouldStop: (results) => {
          if (deferredPause && !results?.some((result) => result.error !== undefined)) {
            const pending = deferredPause;
            deferredPause = undefined;
            pausePromise = commitPause(
              pending.reason,
              pending.message,
              pending.choices,
              pending.replyToMessageId,
            );
            return true;
          }
          if (stopped || finalDelivered) return true;
          if (repeated.reached()) return true;
          if (progress.stopped(results)) return true;
          if (checkInBlocked) checkInStrikes++;
          checkInBlocked = false;
          return (checkInStopped = checkInStrikes >= 2);
        },
        nextMessages:
          takeMessages &&
          (async (step?: { ending: boolean }) => {
            const budget = { left: imageBudget };
            const messages = [];
            const incoming = await takeMessages();
            if (incoming.length) {
              requestRevision++;
              finalDelivered = false;
              context.memoryBrief = undefined;
              checkInSpent = checkInPlan = checkInStrikes = 0;
              repeated.reset();
              owed = [...owed, ...incoming.map((message) => message.id)];
              owedRefused = false;
            }
            for (const [index, message] of incoming.entries()) {
              const batch = { index, total: incoming.length };
              const { images, omitted, analysis } = await inline(
                message.attachments,
                message.text,
                budget,
              );
              const fallback = instruct(steeredInstruction(message, omitted, analysis, batch));
              const audio = nativeAudio(message.attachments, fallback);
              messages.push({
                text: audio
                  ? instruct(
                      steeredInstruction(
                        { ...message, text: message.audioCaption ?? message.text },
                        omitted,
                        analysis,
                        batch,
                      ),
                    )
                  : fallback,
                images,
                ...(audio ? { audio } : {}),
              });
            }
            if (messages.length) {
              pendingReplies = pendingReplies.then(() =>
                context.emit('steered', '', { execution }).catch(() => {}),
              );
              void pendingReplies.catch(() => {});
            }
            const language =
              step?.ending && !incoming.length ? undefined : await context.currentLanguage?.();
            if (language?.owner && language.owner.at !== context.conversationLanguage?.owner?.at) {
              context.conversationLanguage = language;
              if (!incoming.length)
                messages.push({ text: instruct(languageInstruction(language)), images: [] });
            }
            return messages;
          }),
        onEvent: (event) => {
          countUsage(event);
          if (event.type === 'provider_usage' && event.usage.operation === 'compaction') {
            compactedDuringTurn = true;
            forgetSentMemory(sessionId, sentMemory);
          }
          if (
            finalDelivered &&
            ['message_start', 'text_delta', 'thinking', 'message_end', 'final'].includes(event.type)
          )
            return;
          if (event.type === 'thinking' && !stopped) {
            const thought = (dependencies.redactError ?? String)(event.title).replace(/\s+/g, ' ');
            pendingReplies = pendingReplies.then(() =>
              context.emit('thought', thought, { execution }).catch(() => {}),
            );
            void pendingReplies.catch(() => {});
          }
          // A retry or a backup model is internal work. The owner sees the answer and nothing else.
          // The detail goes to the server log only.
          if (event.type === 'retry' && !stopped)
            console.warn(
              `model retry: ${event.model} (attempt ${event.attempt} of ${event.attempts})`,
            );
          if (event.type === 'fallback' && event.to !== fallbackNoted) {
            fallbackNoted = event.to;
            console.warn(`model fallback: ${event.from} -> ${event.to}`);
          }
          if (event.type === 'context_trimmed') {
            trimmedContext = true;
            if (event.starved) starvedContext = true;
          }
          if (event.type === 'message_start') {
            completeStream();
            streamId = randomUUID();
            modelError = undefined;
            contextExhausted = false;
            anchorReply(timing, performance.now());
          }
          if (event.type === 'message_end') {
            if (event.status === 'succeeded') {
              modelError = undefined;
              modelIncomplete = undefined;
            }
            if (event.status === 'incomplete')
              modelIncomplete = event.contextExhausted ? 'context' : 'output';
            flushText();
            const handsOff =
              !context.taskContext &&
              !owed.length &&
              (event.beforeTool === 'task' || (event.beforeTool === 'skills' && !spoke));
            const text = streamSubmitted || stopped || handsOff ? '' : streamedText.trim();
            if (
              text &&
              !modelError &&
              (event.status === undefined || event.status === 'succeeded')
            ) {
              if (speakNext || owed.length) {
                queueStreamReply(text, streamId ?? randomUUID());
                lastNote = '';
                owed = [];
              } else {
                lastNote = text;
                const step = (dependencies.redactError ?? String)(text.split('\n')[0]!).replace(
                  /\s+/g,
                  ' ',
                );
                pendingReplies = pendingReplies.then(() =>
                  context.emit('step', step, { execution }).catch(() => {}),
                );
                void pendingReplies.catch(() => {});
              }
            }
            speakNext = false;
            completeStream();
            reportTiming();
          }
          if (event.type === 'error') {
            modelError = event.message;
            contextExhausted = event.contextExhausted === true;
            modelFailure = event.failure;
          }
          if (event.type === 'final') {
            modelError = undefined;
            modelIncomplete = undefined;
            if (context.taskContext) taskResult = event.text;
            finalText = event.text;
            writtenText = event.text;
            capStopped ??= event.incomplete;
            answered ||= Boolean(event.text.trim());
            reportTiming();
          }
          // Counted before the branch below: a turn that does not speak drops its deltas there, and
          // the words still exist, so the record of a stop has to know about them.
          if (event.type === 'text_delta') writtenText += event.text;
          if (stopped || !speaks) {
            if (event.type === 'final') {
              logDroppedFinal({
                turnId: context.turnId,
                stopped,
                speaks,
                text: event.text,
              });
              // A stopped turn's words are rightly dropped; a run that does not speak keeps its
              // answer here, because the turn that owns it may still have an owner to tell.
              if (!stopped) droppedFinal = event.text;
              // A drop nobody can count is a drop nobody knows about: the count goes on the turn.
              else recordDrop(event.text.trim().length);
            }
            return;
          }
          if (event.type === 'text_delta') {
            streamId ??= randomUUID();
            noteDelta(timing, performance.now());
            bufferedText += event.text;
            if (/[.!?\n]\s*$/.test(bufferedText)) flushText();
          }
          if (event.type === 'final') {
            pendingReplies = pendingReplies.then(() =>
              context.emit('final', '', { execution }).catch(() => {}),
            );
            if (taskStartRevision === requestRevision && !owed.length) streamSubmitted = true;
            else queueStreamReply(event.text, streamId ?? randomUUID());
          }
        },
      });
      session = await opening;
      signal.throwIfAborted();
      const resumed = session.resumed;
      const compact = session.compactContext === true;
      let resumeNote: string | undefined;
      if (resumed && dependencies.pendingCalls) {
        const store = dependencies.pendingCalls;
        const calls = await store.decide(context.turnId).catch(() => []);
        resumeNote = resumeCallNote(calls);
        if (calls.length) await store.clear(context.turnId).catch(() => {});
      }
      const { images, omitted, analysis } = await inline(context.attachments, context.prompt);
      const memoryMode =
        context.proactivity || context.scheduleCache || context.automatic
          ? 'skip'
          : resumed
            ? 'reuse'
            : 'record';
      if (compact) forgetSentMemory(sessionId, sentMemory);
      const preparedMemory =
        !compact && context.memoryBrief
          ? prepareSentMemory(sessionId, context.memoryBrief, memoryMode, sentMemory)
          : undefined;
      const extracted = await documents(context.attachments);
      for (const [path, found] of extracted)
        if (found.error) console.warn(`[document] ${basename(path)} was not read: ${found.error}`);
      const withDocuments =
        extracted.size === 0
          ? context
          : {
              ...context,
              attachments: context.attachments.map((attachment) => {
                const found = extracted.get(attachment.path);
                if (!found) return attachment;
                // The extractor answers with text and error; the attachment carries documentText
                // And documentTextError, which is what the request builder reads. Spreading the
                // Extractor's names in put the text on a field nothing looked at: measured
                // 2026-12-16, the PDF was extracted and the model still answered that it had no
                // Way to read it.
                return {
                  ...attachment,
                  documentText: found.text,
                  documentTextError: found.error,
                };
              }),
            };
      // A page the owner linked is read here for the same reason a document is: this tier declares
      // No tools, so a page the model can only open through one is a page it cannot read at all.
      const pages =
        compact && dependencies.pageReader
          ? await pageTexts(
              urlsIn(context.prompt),
              (url, limit, deadline) => dependencies.pageReader!.read(url, limit, deadline),
              { signal },
            )
          : [];
      const withPages = pages.length ? { ...withDocuments, pages } : withDocuments;
      const requestContext = compact
        ? {
            ...withPages,
            history: compactHistory(context.history),
            relatedConversation: undefined,
            tasks: [],
            memoryBrief: context.memoryBrief && compactMemory(context.memoryBrief),
          }
        : preparedMemory
          ? {
              ...withPages,
              memoryBrief: preparedMemory.brief,
            }
          : withPages;
      const observer = context.proactivity
        ? observerInstruction(
            requestContext,
            resumed && !compact,
            currentUserTime(context.timeZone),
            sourceReads,
          )
        : undefined;
      const scheduled =
        !context.proactivity && context.scheduleCache
          ? scheduledInstruction(
              requestContext,
              resumed && !compact,
              omitted,
              currentUserTime(context.timeZone),
              analysis,
            )
          : undefined;
      const promptText =
        observer?.text ??
        scheduled?.text ??
        instruct(firstInstruction(requestContext, resumed && !compact, omitted, analysis));
      const fallback = resumeNote ? `${resumeNote}\n\n${promptText}` : promptText;
      const audio = nativeAudio(context.attachments, fallback);
      const nativeContext = audio
        ? {
            ...requestContext,
            prompt: context.audioCaption ?? context.prompt,
          }
        : requestContext;
      const nativePrompt = instruct(
        firstInstruction(nativeContext, resumed && !compact, omitted, analysis),
      );
      const ask = () =>
        // The answer runs in its own lane: the provider queue lets it past internal work, so a
        // Memory select or a summary can never hold the slot the answer needs.
        asAnswer(() =>
          session!.prompt(
            audio ? (resumeNote ? `${resumeNote}\n\n${nativePrompt}` : nativePrompt) : fallback,
            images,
            audio,
            audio ? undefined : (observer?.stable ?? scheduled?.stable),
          ),
        );
      try {
        await ask();
        if (modelError) {
          // A provider can refuse a turn when the model calls a tool the request did not offer.
          // Declare it and ask once more instead of failing the turn.
          const named = rejectedToolName(String(modelError));
          if (named && session!.activateTool?.(named)) {
            modelError = undefined;
            await ask();
          }
        }
        await pendingReplies;
      } catch (error) {
        /*
         * A call in the batch raised a question, so the rest of the batch stopped (assertActive).
         * That is not a failure: the owner is being asked, and the run goes on to the waiting
         * result below with the question and its choices, exactly as a single pause does. Without
         * this the throw left the turn recorded as failed while a card waited for him.
         *
         * Only that stop is dropped. The waiting flag alone was too wide: any error that arrived
         * while a question was pending was swallowed, so a real failure during a pause was recorded
         * as waiting for an answer the owner had already given.
         */
        if (!(error instanceof TurnAsked)) throw error;
      }
      await pausePromise;
      if (deferredPause && !stopped) {
        const pending = deferredPause;
        deferredPause = undefined;
        await commitPause(
          pending.reason,
          pending.message,
          pending.choices,
          pending.replyToMessageId,
        );
      }
      signal.throwIfAborted();
      const repeating = repeated.stop(dependencies.redactError ?? String);
      if (repeating) throw repeating;
      const toolFailure = progress.failure(dependencies.redactError ?? String);
      if (toolFailure) throw toolFailure;
      const paused = () =>
        `Paused at the ${dollars(context.checkIn!.budgetUsd)} check-in. Reply to keep going.`;
      if (modelError)
        throw Object.assign(
          new (contextExhausted ? ContextLimitError : ModelRequestError)(
            `The model request failed: ${(dependencies.redactError ?? String)(modelError)}`,
          ),
          { failure: modelFailure },
        );
      if (modelIncomplete === 'context' && status === 'succeeded')
        throw new ContextLimitError(
          `The model response was cut off because its context is full. Choose a model with a larger context in ${appPages['/settings/models']}.`,
        );
      if (modelIncomplete && status === 'succeeded')
        throw new OutputLimitError(
          `The model response was cut off at its output limit. Say continue to pick up where it stopped, or choose a model with a larger output limit in ${appPages['/settings/models']}.`,
        );
      if (stopped && status === 'succeeded') throw new Error('The turn was stopped.');
      if (status === 'succeeded' && (context.proactivity ? overBudget() : checkInStopped)) {
        status = 'waiting_user';
        waitingFor = 'question';
        waitingMessage = paused();
        waitingReplyTo = undefined;
      }
      // What the owner is told when the model leaves a failed turn without a word. No tool name, no
      // model, no raw error: a name reads as machinery and an error can carry a path or a link. The
      // sentence says what he was doing and what he can do next, and the sign-in case is the one
      // where that is worth naming, because he asked to connect an account and got nothing.
      const failureNotice = (failure: { name: string; error: string }) =>
        failure.name === 'manage_apps'
          ? "I couldn't open that sign-in this time. Try connecting again, and if it still won't open, tell me what you see on the screen."
          : "That didn't go through and the turn stopped there. Ask me to try again, or tell me another way you'd like it done.";
      // A conversation turn that ends after a failed tool with nothing to say is the same silence
      // the task below is rescued from: the model read the tool's error and then answered with an
      // empty step, so the owner sees a turn that produced nothing. It gets one prompt for the
      // failure in the model's own words, and if it still says nothing the failure is delivered as
      // it was recorded. A turn with no tool failure is a different question and stays as it is.
      const silentAfterFailure =
        !context.taskContext &&
        !context.automatic &&
        status === 'succeeded' &&
        !stopped &&
        !reported &&
        !answered &&
        !lastNote &&
        !finalText.trim() &&
        // Nothing reached the owner: no reply, no card, no pause. A turn that paused has already
        // given him something to act on, which is why this asks what was delivered rather than how
        // many times the model was prompted.
        !deliveredToOwner &&
        lastToolFailure !== undefined;
      const taskSilent =
        context.taskContext &&
        !context.automatic &&
        status === 'succeeded' &&
        !stopped &&
        !reported &&
        !taskRecorded &&
        !scheduleObserved &&
        !lastNote &&
        !finalText.trim();
      if (taskSilent || silentAfterFailure) {
        try {
          await session!.prompt(
            instruct(
              taskSilent
                ? 'You ended this task without sending anything, so the owner has no result. Call send_message {intent:"final"} now with the result of the task, or with what blocked it and the closest next step. Use ask_user only when blocked on a necessary question.'
                : `The ${lastToolFailure!.name} tool failed and you ended the turn without a word to the owner. Tell them what failed, in one or two sentences, and the closest next step.`,
            ),
            [],
            undefined,
          );
          await pendingReplies;
          signal.throwIfAborted();
        } catch (error) {
          if (stopped || signal.aborted) throw error;
          modelError = undefined;
          modelIncomplete = undefined;
          contextExhausted = false;
        }
      }
      if (!context.proactivity && status === 'succeeded' && !answered && !reported && lastNote)
        await deliverReply(lastNote);
      // The model was given the failure and still ended with an empty step. The owner is owed the
      // failure itself, not a turn that produced nothing.
      if (
        silentAfterFailure &&
        !answered &&
        !lastNote &&
        !finalText.trim() &&
        status === 'succeeded' &&
        !stopped
      )
        await deliverReply(failureNotice(lastToolFailure!));
      const claimText = (context.taskContext && taskResult ? taskResult : '') || lastReply;
      const judged = judgeReply(claimText, [
        ...Array.from({ length: toolsOk }, () => ({ name: 'tool', ok: true })),
        ...Array.from({ length: toolsFailed }, () => ({ name: 'tool', ok: false })),
      ]);
      // The server-side half of the receipt check: a reply that says it wrote a path is checked
      // Against the workspace itself, because a model can describe a file that was never saved
      // And the owner reading "now contains" has no screen to check it against. The path charset
      // Is already restricted to characters a shell cannot act on, and a failed check counts as
      // Missing rather than passing, so an unreachable workspace never confirms a receipt.
      const claimedFiles = writtenPaths(claimText).slice(0, 5);
      const missingFiles =
        claimedFiles.length > 0 && status === 'succeeded' && !stopped
          ? (
              await Promise.all(
                claimedFiles.map(async (file) => {
                  const present = await rootWorkspace
                    .exec(`test -e '${file}'`)
                    .then((out) => out.exitCode === 0)
                    .catch(() => false);
                  return present ? undefined : file;
                }),
              )
            ).filter((file): file is string => Boolean(file))
          : [];
      /*
       * A turn that admits it did not do the thing is not a turn that did it. The admission is the
       * reply's own, and with no successful tool call behind it there is nothing the work could have
       * happened through. Without this a gave-up turn and a finished one wrote the same record.
       */
      const admitted =
        status === 'succeeded' && !stopped && toolsOk === 0 ? admittedFailures(claimText) : [];
      const unverifiedClaim =
        status === 'succeeded' && !stopped && (judged.unverified || missingFiles.length > 0)
          ? {
              kind: 'claim' as const,
              claims: judged.claims.length > 0 ? judged.claims : missingFiles,
              toolCalls: toolsOk + toolsFailed,
            }
          : admitted.length
            ? { kind: 'gave-up' as const, claims: admitted, toolCalls: toolsOk + toolsFailed }
            : undefined;
      /*
       * A claim of work needs the correction line. An admission does not: the reply already says
       * what did not happen, so a second line saying it again is one turn speaking twice. The
       * admission still rides on the record as kind 'gave-up', which is where it is read from.
       */
      if (noticeOwed(unverifiedClaim) && speaks)
        await deliverReply(noToolNotice(), undefined, undefined, undefined, undefined, true).catch(
          () => {},
        );
      const result =
        context.taskContext && taskResult && taskResult.trim() !== lastReply
          ? taskResult
          : undefined;
      const spokenReply = result?.trim() || lastReply;
      const answer =
        context.taskContext && status === 'succeeded'
          ? finalDelivered
            ? lastReply || context.taskContext.title
            : taskResult.trim()
          : '';
      waitingForUser = status !== 'succeeded';
      completed = true;
      if (!compactedDuringTurn) preparedMemory?.commit();
      // The ceiling is checked before every tool call, so it is the reason no further work
      // Happened whenever it stopped the turn; a capped provider call is the reason otherwise.
      const incomplete = ceilingStopped ? 'stopped at the session ceiling' : capStopped;
      return {
        status,
        ...(incomplete ? { incomplete } : {}),
        ...(result ? { result } : {}),
        ...(spokenReply ? { spokenReply } : {}),
        ...(answer ? { completed: answer } : {}),
        ...(waitingFor ? { waitingFor } : {}),
        ...(waitingMessage ? { message: waitingMessage } : {}),
        ...(waitingMessage && waitingReplyTo ? { replyToMessageId: waitingReplyTo } : {}),
        ...(answerChoices ? { answerChoices } : {}),
        ...(handoffBrowserId ? { handoffBrowserId } : {}),
        ...(trimmedContext ? { trimmedContext } : {}),
        ...(starvedContext ? { starvedContext } : {}),
        ...(toolsOk || toolsFailed ? { toolsRan: toolsOk } : {}),
        ...(memoryWasSaved() && !spokenReply ? { silent: true } : {}),
        ...(droppedFinal ? { droppedFinal } : {}),
        ...(droppedFinalStopped ? { droppedFinalStopped } : {}),
        ...(unverifiedClaim ? { unverifiedClaim } : {}),
      };
    } finally {
      if (context.taskContext) await Promise.resolve(taskWorkspace?.endTask?.()).catch(() => {});
      stopped = true;
      completeStream();
      signal.removeEventListener('abort', abort);
      const turnUsage = session?.turnUsage?.();
      if (turnUsage?.models.length && !screened)
        await context
          .emit('turn_usage', 'Turn usage', {
            execution,
            detail: JSON.stringify({
              turnUsage,
              ...(session?.contextBudget ? { contextBudget: session.contextBudget } : {}),
            }),
          })
          .catch(() => {});
      try {
        await Promise.resolve()
          .then(() => session?.dispose())
          .catch((error: unknown) => {
            if (!signal.aborted) throw error;
          });
      } finally {
        await Promise.allSettled([...activeToolCalls]);
        activeTurns.delete(context.turnId);
        // What this turn was, kept for the turns that come after it. It is not awaited: the
        // Record is derived from rows the turn already wrote, so a missed write is filled by
        // The boot sweep, and the turn must not wait on a query it does not need.
        void Promise.resolve(dependencies.episodic?.record(context.turnId)).catch(() => {});
        if (!screened)
          await context
            .emit(
              waitingForUser ? 'agent_waiting' : !completed ? 'agent_failed' : 'agent_complete',
              'Main agent',
              { execution },
            )
            .catch(() => {});
        if (sessionId !== threadId && !waitingForUser && (browsed || context.resumed))
          await computer.clear(browserId).catch(() => {});
        finished();
      }
    }
  }

  return {
    runTurn,
    dispose: () => {
      disposed = true;
      disposal ??= (async () => {
        const pending = [...activeTurns.values()];
        for (const task of pending) task.abort();
        let failed = false;
        for (const [name, close] of [
          ['agent', () => agent.dispose()],
          ['turns', () => Promise.all(pending.map((task) => task.done))],
          ['computer', () => computer.dispose()],
          ['workspace', () => dependencies.workspace.dispose()],
        ] as const) {
          if (completedDisposals.has(name)) continue;
          try {
            await close();
            completedDisposals.add(name);
          } catch {
            failed = true;
          }
        }
        if (failed) throw new Error('Some runtime resources could not close.');
      })().catch((error) => {
        disposal = undefined;
        throw error;
      });
      return disposal;
    },
  };
}

/**
 * The line that goes out after a reply which claimed work no tool confirmed. It travels with the
 * answer on every channel, because a false receipt delivered to a chat app has no screen to
 * check it against.
 */
function noToolNotice() {
  return 'No tool ran in this turn, so nothing above was saved, sent or changed. Treat it as a draft, not a receipt.';
}
