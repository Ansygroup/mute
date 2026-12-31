import type { SessionCeiling } from '../shared/session-ceiling.ts';
import type { Presentation } from '../shared/presentation.ts';
import type { AnswerChoices } from '../shared/answer-choices.ts';
import type { ProviderUsageEvent } from './provider-usage.ts';
import type { ExecutionEvent, ExecutionScope } from '../shared/execution.ts';
import type { ConnectedApp } from './integrations.ts';
import type { DiscoveredTool } from './discovered.ts';
import type { BrowserAction, BrowserPage, WorkspaceSession } from './computer.ts';
import type {
  AgentReactionResult,
  Artifact,
  MessageReaction,
  SpeechReplyMode,
} from '../shared/contracts.ts';
import type { ProactiveIssue } from '../shared/proactivity.ts';
import type { ReplyLanguage } from '../shared/language.ts';
import type { ModelSelection } from '../shared/models.ts';
import type { TurnUsage, TurnUsageEvent } from '../shared/turn-usage.ts';
import type { MemoryBrief } from './memory-recall.ts';
import type { BatchCall } from '../shared/batch-approval.ts';
import type { TaskState } from '../shared/task-workspace.ts';

export interface ModelUsageObservation {
  type: 'model_usage';
  status?: 'succeeded' | 'failed' | 'cancelled';
  id: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite1hTokens?: number;
  totalTokens: number;
  /** Characters the request for this call carried, measured where it was built. */
  requestCharacters?: number;
  costUsd: number | null;
  estimateUsd?: number | null;
  pricingSignature?: string;
  costSource: 'sdk_estimate' | 'unavailable';
  createdAt: string;
}
export type RuntimeObservation = (
  | { type: 'tool_start'; id: string; name: string; input: unknown; startedAt: string }
  | {
      type: 'tool_end';
      id: string;
      name: string;
      status: 'succeeded' | 'failed' | 'cancelled';
      output?: unknown;
      error?: string;
      failure?: MessageFailure;
      finishedAt: string;
      durationMs: number;
    }
) & { execution?: ExecutionScope };

export interface BrowserStep {
  step: BrowserAction | { action: 'upload'; selector: string; path: string };
  page: BrowserPage;
  typed: string[];
  subagent: boolean;
}

interface MessageAttachment {
  name: string;
  mimeType: string;
  workspaceFile?: string;
}

export interface RuntimeAccount {
  preferredName: string | null;
  fullName: string | null;
  email: string | null;
}

export interface ConnectedMcpServer {
  connectionId: string;
  pathId: string;
  service: string;
  name: string;
  accountName: string;
  instructions?: string;
  tools: DiscoveredTool[];
  /** When set, only these tool names are offered to the model. */
  allowlist?: string[];
}

export interface RuntimeContext {
  proactivity?: {
    instructions: string;
    issues: Array<
      Pick<
        ProactiveIssue,
        | 'id'
        | 'url'
        | 'category'
        | 'matterKey'
        | 'primary'
        | 'title'
        | 'summary'
        | 'state'
        | 'feedback'
        | 'sources'
        | 'deadline'
        | 'nextCheck'
      >
    >;
    sources: Array<Omit<import('./proactivity.ts').ObservationSource, 'revision'>>;
    read(input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
    update(input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
    screen?(
      owner: Record<string, unknown>,
      signal: AbortSignal,
      canContinue?: () => boolean,
    ): Promise<boolean | unknown[]>;
  };
  codingDelegation?: import('./coding-cli.ts').CodingDelegation;
  threadId: string;
  turnId: string;
  sessionId: string;
  resumed?: boolean;
  contextRestart?: string;
  prompt: string;
  audioCaption?: string;
  background?: boolean;
  /* Which of the three turns this is; the autonomy gate reads this and nothing else. */
  turnKind?: 'interactive' | 'owner-scheduled' | 'initiative';
  /*
   * Whether this turn can put a question to the owner at all, which is a different question from
   * which of the three kinds it is: a schedule and a task are both owner-scheduled, and only the
   * task has him behind it. Omitted means the turn cannot ask.
   */
  asks?: boolean;
  scheduleCache?: 'short' | 'long';
  model?: ModelSelection;
  modelChosen?: boolean;
  /**
   * True when the selected connection carries no key of the owner's (the free tier). The turn
   * Declares no tools at all: on a keyless provider every extra call is another 45-second pace
   * Wait, and a turn that asks twice costs the owner a minute of silence for one answer.
   */
  keylessModel?: boolean;
  /**
   * The owner this turn belongs to, carried in the request so two owners never build the same body.
   * The free tier's provider caches by the request it is sent, so two owners with the same opening
   * Line and the same system prompt would otherwise share one cached answer.
   */
  ownerRef?: string;
  delegateModel?: ModelSelection;
  channel?: string;
  runtimeHost?: 'desktop' | 'server';
  timeZone?: string;
  locale?: string;
  hourCycle?: 'auto' | 'h12' | 'h23';
  notificationRule?: string;
  rules?: string;
  quietHours?: boolean;
  account?: RuntimeAccount;
  connectedApps?: ConnectedApp[];
  localFiles?: boolean;
  computerUse?: boolean;
  /**
   * The desktop hand, when the owner has turned it on. The server layer decides whether the flag is
   * set and owns the binary; the runtime only uses the capability it is handed, and a turn without
   * one declares no desktop tool at all.
   */
  desktopHand?: {
    call(tool: string, args: Record<string, unknown>): Promise<unknown>;
  };
  mcpServers?: ConnectedMcpServer[];
  currentMessageId?: string;
  automatic?: boolean;
  speech?: { mode: SpeechReplyMode; available: boolean };
  firstConversationTurn?: boolean;
  replyTo?: {
    id: string;
    role: string;
    text: string;
    audioCaption?: string;
    attachments?: MessageAttachment[];
  };
  history: Array<{
    role: string;
    text: string;
    audioCaption?: string;
    createdAt?: string | Date;
    reaction?: string | null;
    attachments?: MessageAttachment[];
    unseen?: boolean;
    turnId?: string | null;
  }>;
  relatedConversation?: Array<{
    id?: string;
    role: string;
    text: string;
    shortened?: boolean;
    createdAt?: string | Date;
  }>;
  conversationLanguage?: {
    owner?: { at: string; text: string };
    nod?: { at: string; text: string };
  };
  /** The language of the owner's own message, detected from its letters, never inferred. */
  replyLanguage?: ReplyLanguage;
  memory?: string;
  memoryBrief?: MemoryBrief;
  learnedSkills?: Array<{ name: string; description: string }>;
  checkIn?: {
    budgetUsd: number;
    spentUsd: number;
    planUsd?: number;
    /** Model calls the run made that recorded no price, so `spentUsd` is a floor while this is above zero. */
    unpriced?: number;
  };
  /**
   * What this session has already spent, read from our own records: the provider's token counts for
   * the last recorded request, our own wall time, and today's counts. Recorded numbers only, and no
   * remaining figure: what is left of a provider's budget is not something we can measure.
   */
  meter?: {
    tokensIn: number | null;
    tokensOut: number | null;
    wallSeconds: number | null;
    callsToday: number;
    turnsToday: number;
  };
  sessionCeiling?: SessionCeiling;
  spendingLimitReached?: { monthlyUsd: number };
  previousFailure?: string;
  /** The turn that error came from, so a reader can tell a fresh failure from an older one. */
  previousFailureTurn?: string;
  /** Why the previous turn stopped, when the runtime recorded a cause: circles is the same call failing in a row. */
  previousStop?: string;
  /** How many older messages were left out of the history this request carries. */
  historyOmitted?: number;
  withdrawnRequest?: 'stopped' | 'failed';
  confirmedActions?: string[];
  approvals?: Array<{ title: string; status: string; createdAt: string }>;
  taskContext?: {
    id: string;
    title: string;
    brief: string;
    doneWhen: string;
    revision: number;
    messageId?: string | null;
    tools?: string[];
    project?: string;
    codeGraph?: boolean;
    projectBrief?: string;
    /**
     * Where the work got to, as the task's own folder recorded it before this turn, with the reason
     * it cannot be trusted when the rows have moved past it.
     */
    state?: TaskState & { stale: string | null };
  };
  tasks?: import('../shared/contracts.ts').Task[];
  workspacePath: string;
  signal: AbortSignal;
  attachments: Array<{
    id?: string;
    input?: boolean;
    path: string;
    mimeType: string;
    workspaceFile?: string;
    source?: Artifact['source'];
    /** What a speech-to-text pass returned for this file, when the model cannot listen to it. */
    transcript?: string;
    /** Why an audio file has no transcript, in words the owner can be told. */
    transcriptError?: string;
    /**
     * The text of a PDF or Word attachment, read in this process before the request is built.
     * The free tier declares no tools and one call a turn, so a file it can only reach through
     * `workspace_read` is a file it cannot read at all: measured 2026-12-15, the model answered
     * "extracting the reference code requires a PDF-reading tool, which isn't available on this tier".
     */
    documentText?: string;
    /** Why a document has no text: too large, not readable, or nothing in it. */
    documentTextError?: string;
  }>;
  /**
   * The web pages the owner linked, read in this process before the request is built.
   * The free tier declares no tools and one call a turn, so a page the model can only open
   * through a tool is a page it cannot read at all: measured 2026-12-16, the reply said the
   * fetch needs a web-access provider key.
   */
  pages?: Array<{
    url: string;
    title?: string;
    text?: string;
    error?: string;
    truncated?: boolean;
  }>;
  emit(type: string, summary: string, event?: ExecutionEvent): Promise<void>;
  reply(
    text: string,
    streamId?: string,
    replyToMessageId?: string | null,
    presentation?: Presentation,
    handoff?: boolean,
    options?: { retryable?: boolean },
  ): Promise<void>;
  recordToolResult?(tool: string, output: string): void;
  reactToMessage?(
    messageId: string,
    reaction: MessageReaction | null,
  ): Promise<AgentReactionResult>;
  connections?(
    action: 'list' | 'discover' | 'connect' | 'propose',
    service?: string,
    proposal?: unknown,
    newAccount?: boolean,
    query?: string,
    connectionId?: string,
  ): Promise<unknown>;
  browserStep?(
    request: BrowserStep,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<
    | 'run'
    | 'refused'
    | { record(): Promise<void> }
    | { [appConfirmation]: string }
    | { result: unknown }
  >;
  delta(text: string, streamId?: string, done?: boolean): void;
  publish(path: string, name?: string): Promise<Artifact>;
  readAudio?(audio: AgentAudio, signal: AbortSignal): Promise<Uint8Array>;
  readAttachment?(
    file: { id: string; mimeType: string },
    maxBytes: number,
    signal: AbortSignal,
    // Which stored types this read may return. The default is an image, because that is what the
    // Caller wants nine times in ten; a document passes its own, or the guard refuses it as
    // "This attachment is unavailable" and the turn loses a file that is sitting in the store.
    kind?: string,
  ): Promise<Uint8Array>;
  readWorkspaceFile?(path: string, maxBytes: number): Promise<Uint8Array>;
  readProjectIndex?(): Promise<string>;
  readProjectFile?(slug: string): Promise<string | null>;
  publishScreenshot?(bytes: Uint8Array, name?: string): Promise<Artifact>;
  publishBrowserFile?(file: {
    bytes: Uint8Array;
    name: string;
    mimeType: string;
  }): Promise<Artifact & { workspaceFile: string }>;
  createAudio?(text: string): Promise<Artifact>;
  requestCredential(
    input: {
      origin: string;
      kind?: 'otp';
      savedLoginId?: string;
      usernameSelector?: string;
      passwordSelector?: string | string[];
      submitSelector?: string;
    },
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<{ handoff: true } | { filled: true } | { [appConfirmation]: string }>;
  selfImprovement?(action: string, args: Record<string, unknown>): Promise<unknown>;
  requestPayment?(
    input: unknown,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<{ question: string; action: string; url?: string }>;
  integration(
    action: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
    nested?: boolean,
  ): Promise<unknown>;

  manage(
    action: string,
    args: Record<string, unknown>,
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<unknown>;
  saveOffers?(
    kind: string,
    offers: Array<{ id: string; payload: unknown; validUntil?: Date }>,
  ): Promise<void>;
  loadOffers?(
    kind: string,
    ids: string[],
  ): Promise<Map<string, { payload: unknown; expired: boolean }>>;
  task?(input: unknown): Promise<unknown>;
  takeMessages?(): Promise<
    Array<{
      id: string;
      text: string;
      audioCaption?: string;
      replyTo?: RuntimeContext['replyTo'];
      attachments: RuntimeContext['attachments'];
    }>
  >;
  hasQueuedMessages?(): Promise<boolean>;
  currentLanguage?(): Promise<NonNullable<RuntimeContext['conversationLanguage']>>;
}
export interface RuntimeResult {
  status: 'succeeded' | 'waiting_credentials' | 'waiting_user';
  waitingFor?: 'question' | 'approval' | 'credentials' | 'model';
  message?: string;
  replyToMessageId?: string | null;
  answerChoices?: AnswerChoices;
  handoffBrowserId?: string;
  result?: string;
  spokenReply?: string;
  completed?: string;
  /** The turn dropped older messages to keep the request inside the plan's ceiling. */
  trimmedContext?: boolean;
  /** The trim could not leave half the ceiling for the conversation, so the reply ran on little context. */
  starvedContext?: boolean;
  /** Tool calls that succeeded in this turn, so a reader can see whether work happened. */
  toolsRan?: number;
  /**
   * The run says nothing on purpose: the turn applied the owner's memory and answered no text, so
   * An empty turn is a success. Only the memory path sets it, and only when no text was spoken.
   */
  silent?: boolean;
  /**
   * The answer a run that does not speak wrote and could not send. A schedule run has no other way
   * to reach the owner, so the caller decides whether it is delivered instead of dropped.
   */
  droppedFinal?: string;
  /* How much text a stopped turn wrote and lost, so the drop can be counted without the text. */
  droppedFinalStopped?: number;
  /**
   * The turn finished without doing the thing: either the reply claimed a completed action with no
   * tool call behind it, or it said the action did not happen. Nothing behind either is confirmed.
   * The reply is still delivered, with a marker after it.
   */
  unverifiedClaim?: { kind?: 'claim' | 'gave-up'; claims: string[]; toolCalls: number };
  /**
   * The turn stopped before the work was done, with the cause. The runtime knows it stopped (a
   * Ceiling that refused a tool, a model-call cap), so a reply that reads like a result cannot
   * Turn it into one, and no reply text has to be matched to find out.
   */
  incomplete?: string;
}
export interface AgentImage {
  type: 'image';
  data: string;
  mimeType: string;
}
export const appConfirmation = Symbol('appConfirmation');
export interface AgentToolResult {
  content: Array<{ type: 'text'; text: string } | AgentImage>;
  details?: unknown;
  exitCode?: number;
  commandOutput?: string;
}
export interface AgentToolMetadata {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  eager?: boolean;
  companions?: readonly string[] | ((args: Record<string, unknown>) => readonly string[]);
  deferred?: { namespace: string; description: string; guide?: string };
}
export interface AgentTool extends AgentToolMetadata {
  parallel?: boolean;
  early?: boolean;
  execute(
    args: Record<string, unknown>,
    options?: { nested?: boolean; step?: readonly BatchCall[] },
  ): Promise<AgentToolResult>;
}
export interface SkillLibrary {
  catalog: Array<{ name: string; description: string }>;
  core?: readonly string[];
  read(name: string, file?: string): { name: string; file: string; content: string };
  tools?(name: string): readonly string[];
}
export interface DocumentationSection {
  id: string;
  title: string;
  heading: string;
  url: string;
}
export interface Documentation {
  search(query: string): Promise<Array<DocumentationSection & { excerpt: string }>>;
  read(
    id: string,
    offset?: number,
  ): Promise<DocumentationSection & { content: string; nextOffset?: number }>;
}
export type AgentEvent =
  | { type: 'provider_usage'; usage: ProviderUsageEvent }
  | { type: 'turn_start' }
  | { type: 'message_start' }
  | {
      type: 'message_end';
      status?: 'succeeded' | 'failed' | 'cancelled' | 'incomplete';
      contextExhausted?: boolean;
      beforeTool?: string;
    }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking'; title: string }
  | { type: 'retry'; model: string; attempt: number; attempts: number }
  | { type: 'fallback'; from: string; to: string }
  | {
      type: 'context_trimmed';
      dropped: number;
      before: number;
      after: number;
      /** The kept part could not reach half the budget, so the reply ran on little context. */
      starved: boolean;
    }
  | {
      type: 'final';
      text: string;
      /**
       * The provider stopped this turn before the work was done, with the cause. The closing text
       * Reads like an answer, so the cause travels beside it instead of being read out of it.
       */
      incomplete?: string;
    }
  | ModelUsageObservation
  | { type: 'error'; message: string; contextExhausted?: boolean; failure?: ModelFailure };
type Fits<T extends true> = T;
/** Fails to compile if the usage events stop matching the shape shared/turn-usage.ts reads. */
export type TurnUsageEventsFit = Fits<
  Extract<AgentEvent, { type: TurnUsageEvent['type'] }> extends TurnUsageEvent ? true : false
>;
export interface AgentAudio {
  id: string;
  mimeType: string;
}
export interface AgentAudioInput {
  files: AgentAudio[];
  fallback: string;
}
export interface AgentToolOutcome {
  name: string;
  error?: string;
}
export interface AgentSessionOptions extends ExecutionScope {
  model?: ModelSelection;
  lighterEffort?: boolean;
  automatic?: boolean;
  restricted?: boolean;
  allowTool?(name: string): boolean;
  ephemeral?: boolean;
  newRequest?: boolean;
  scheduleCache?: 'short' | 'long';
  contextRestart?: string;
  keepWarm?(): Promise<boolean>;
  systemPrompt: string;
  /** Answer this attempt under the lite prompt: the fallback after a size or quota refusal. */
  litePrompt?: boolean;
  ownerContext?: string;
  /** The language the owner's message is in, so the reply can be checked before it is shown. */
  replyLanguage?: ReplyLanguage;
  compactInstructions?: { systemPrompt: string; ownerContext?: string };
  tools: AgentTool[];
  /**
   * Tools this request must not offer yet, asked again before every model call in the turn so a
   * tool can come back once the work that has to precede it is done.
   */
  withheldTools?(): readonly string[];
  /**
   * Tools this turn declares from its first call even when the tier would leave them to the tool
   * search, so the model does not spend a call looking for the one it has to use.
   */
  preferTools?: readonly string[];
  workspace: WorkspaceSession;
  timeZone?: string;
  runTool(
    name: string,
    params: unknown,
    run: (signal?: AbortSignal) => Promise<AgentToolResult>,
    options?: {
      nested?: boolean;
      /**
       * Every call the assistant message that asked for this one carries, so a step is decided as a
       * whole before its first call runs. Absent for a nested call, and for a call started early
       * while the message was still streaming.
       */
      step?: readonly BatchCall[];
    },
  ): Promise<AgentToolResult>;
  onEvent(event: AgentEvent): void;
  shouldStop(results?: AgentToolOutcome[]): boolean;
  readAudio?(audio: AgentAudio, signal: AbortSignal): Promise<Uint8Array>;
  nextMessages?(step?: {
    ending: boolean;
  }): Promise<Array<{ text: string; images: AgentImage[]; audio?: AgentAudioInput }>>;
}
export interface AgentSession {
  resumed: boolean;
  /**
   * Declare one more tool for this session and say whether the session had it. Used to recover
   * from a provider that refused a turn because the model called a tool the request did not offer.
   */
  activateTool?(name: string): boolean;
  readsImages?: boolean;
  readsAudio?: boolean;
  compactContext?: boolean;
  contextBudget?: {
    budget: number;
    before: number;
    after: number;
    kept: string[];
    dropped: string[];
    fits: boolean;
  };
  turnUsage?(): TurnUsage;
  prompt(
    text: string,
    images: AgentImage[],
    audio?: AgentAudioInput,
    stablePrefixes?: string[],
  ): Promise<void>;
  abort(): void | Promise<void>;
  dispose(): void | Promise<void>;
}
export interface Agent {
  open(options: AgentSessionOptions): Promise<AgentSession>;
  dispose(): void | Promise<void>;
}
export interface ModelFailure {
  kind:
    | 'authentication'
    | 'permission'
    | 'rate_limited'
    | 'timeout'
    | 'unavailable'
    | 'invalid_request'
    | 'unknown'
    | 'tools_unsupported'
    | 'quota_exhausted'
    | 'context_too_large'
    | 'output_limit'
    | 'invalid_tool_calls';
  status?: number;
  /**
   * The failure happened on the model Mute runs on this computer.
   *
   * Set only where the connection itself knows it - the free-tier row carries the local model when
   * one is installed - and never derived from a loopback address, which a person's own server also
   * has. Absent means "not the local road", which is what the card needs to tell them apart.
   */
  localRoad?: true;
}
export class ModelRequestError extends Error {
  failure?: ModelFailure;
}
export class ContextLimitError extends ModelRequestError {}
export class OutputLimitError extends Error {}
export class ToolFailureError extends Error {}
/** The turn kept repeating the same failure and was stopped. Not a provider failure, not a bug. */
export class RepeatedFailureError extends Error {}
export class InvalidToolCallsError extends ToolFailureError {}
export const messageFailures = [
  'invalid_presentation',
  'invalid_arguments',
  'empty_message',
  'pick_with_final',
  'message_rules',
  'delivery',
] as const;
export type MessageFailure = (typeof messageFailures)[number];
export class MessageRejectedError extends Error {
  reason: MessageFailure;
  constructor(reason: MessageFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}
export function modelOutputFailure(error: unknown): ModelFailure['kind'] | undefined {
  if (error instanceof OutputLimitError) return 'output_limit';
  if (error instanceof InvalidToolCallsError) return 'invalid_tool_calls';
}
