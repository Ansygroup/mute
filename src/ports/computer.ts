import { browserErrorMessage, type BrowserErrorCode } from '../shared/browser-errors.ts';
import type { BrowserHandoffInput } from '../shared/browser-handoff.ts';
import type { LiveBrowserEvent } from '../shared/browser-live.ts';

export class BrowserActionError extends Error {
  constructor(
    readonly code: BrowserErrorCode,
    readonly detail?: string,
  ) {
    super(
      detail
        ? `${browserErrorMessage(code)} The browser said: ${detail}`
        : browserErrorMessage(code),
    );
    this.name = 'BrowserActionError';
  }
}

export interface BrowserAction {
  action:
    | 'open'
    | 'snapshot'
    | 'click'
    | 'fill'
    | 'type'
    | 'press'
    | 'scroll'
    | 'select'
    | 'check'
    | 'uncheck'
    | 'hover'
    | 'drag'
    | 'back'
    | 'forward'
    | 'reload'
    | 'tab_list'
    | 'tab_switch'
    | 'evaluate'
    | 'wait'
    | 'accept_dialog'
    | 'dismiss_dialog';
  url?: string;
  script?: string;
  tabId?: string;
  selector?: string;
  targetSelector?: string;
  x?: number;
  y?: number;
  points?: Array<{ x: number; y: number }>;
  durationMs?: number;
  text?: string;
  key?: string;
  load?: 'load' | 'domcontentloaded' | 'networkidle';
  direction?: 'up' | 'down';
  amount?: number;
  waitMs?: number;
  offset?: number;
  timeZone?: string;
  locale?: string;
  expectOrigin?: string;
  expectUrl?: string;
  expectTarget?: string;
  readOnly?: boolean;
  observe?: boolean;
  /**
   * The login this session will use, when it has one: the vault login id, or site plus
   * username when there is no vault item. One live session per accountKey at a time.
   * Absent on public browsing, and an account-touching session that omits it is logged as
   * unlocked so the omission is visible afterwards.
   */
  accountKey?: string;
}
export interface BrowserControl {
  role: string;
  name: string;
}
export interface BrowserObservation {
  text: string;
  url: string;
  unmet?: true;
}
export const browserRequestBytes = 16 * 1024 * 1024;
export interface BrowserDownloadInput {
  selector?: string;
  url?: string;
  name?: string;
  expectOrigin?: string;
  expectUrl?: string;
  expectTarget?: string;
}
export interface BrowserDownload {
  bytes: Buffer;
  name: string;
  mimeType: string;
}
export interface BrowserUploadInput {
  selector: string;
  name: string;
  bytes: Uint8Array;
  expectOrigin?: string;
  expectUrl?: string;
  expectTarget?: string;
}
export type CredentialKind = 'identifier' | 'password' | 'otp';
export interface BrowserPage {
  origin: string;
  url: string;
  target?: string;
  controls?: BrowserControl[];
  submits?: { method: string; to: string } | 'unknown';
  dropTarget?: BrowserControl[];
  dialog?: string;
}
export interface CredentialInput {
  threadId: string;
  origin: string;
  kind?: CredentialKind;
  username?: string;
  password?: string;
  code?: string;
  usernameSelector?: string;
  passwordSelector?: string | string[];
  submitSelector?: string;
}
export type CardExpiryField = string | { selector: string; format: string; locale?: string };
export interface CardFields {
  number: string;
  expiry?: CardExpiryField;
  expiryMonth?: CardExpiryField;
  expiryYear?: CardExpiryField;
  securityCode?: string;
  name?: string;
}
export interface CardEntry {
  threadId: string;
  fields: CardFields;
  document: string;
  destinations: Partial<Record<keyof CardFields, string>>;
  submitSelector?: string;
  card: {
    cardNumber: string;
    expiryMonth: number;
    expiryYear: number;
    cardholder: string;
    securityCode?: string;
  };
}
export interface CredentialSubmission {
  status: 'submitted';
}
export interface TypedLogin {
  origin: string;
  username: string;
  password: string;
}
export interface BrowserViewFrame {
  image: Buffer;
  origin?: string;
}
/* One open page in a task's browser, as the panel lists it: the tab, the address
   with secrets redacted, and whether it is the page the browser is on now. */
export interface BrowserTabSummary {
  tabId: string;
  url: string;
  active: boolean;
  /* A small jpeg of the page, as a data URL, for the panel's grid. Absent when
     the page could not be captured, which the panel draws as a plain box. */
  preview?: string;
}
export interface Computer {
  act(threadId: string, input: BrowserAction, signal?: AbortSignal): Promise<BrowserObservation>;
  /* The pages this task has open, in the browser's own order. Empty when the
     session is not running, so a caller can tell "nothing open" from "failed". */
  tabs(threadId: string, signal?: AbortSignal): Promise<BrowserTabSummary[]>;
  download(
    threadId: string,
    input: BrowserDownloadInput,
    signal?: AbortSignal,
  ): Promise<BrowserDownload>;
  upload(
    threadId: string,
    input: BrowserUploadInput,
    signal?: AbortSignal,
  ): Promise<BrowserObservation>;
  screenshot(threadId: string, signal?: AbortSignal): Promise<Buffer | null>;
  control(
    threadId: string,
    input: BrowserHandoffInput,
    signal?: AbortSignal,
  ): Promise<string | void>;
  view(
    threadId: string,
    signal: AbortSignal,
    options?: { maskPasswords?: boolean; maxFps?: number },
  ): AsyncIterable<BrowserViewFrame>;
  activity?(threadId: string, signal: AbortSignal): AsyncIterable<LiveBrowserEvent>;
  typedLogin?(threadId: string, since: number): Promise<TypedLogin | undefined>;
  screenStatus(threadId: string): {
    state: 'live' | 'last_known' | 'unavailable';
    capturedAt?: string;
  };
  injectCredentials(
    input: CredentialInput,
    signal?: AbortSignal,
  ): Promise<CredentialSubmission | void>;
  fillCard(input: CardEntry, signal?: AbortSignal): Promise<void>;
  cardDestinations(
    threadId: string,
    fields: CardFields,
  ): Promise<{ document: string; destinations: Partial<Record<keyof CardFields, string>> }>;
  checkoutImage(threadId: string): Promise<Uint8Array>;
  currentPage(threadId: string, step?: BrowserAction): Promise<BrowserPage>;
  hold(threadId: string, held: boolean): Promise<void>;
  close(threadId: string): Promise<void>;
  clear(threadId: string): Promise<void>;
  discard(threadId: string): Promise<void>;
  dispose(): Promise<void>;
}
export interface WorkspaceExecOptions {
  input?: string;
  environment?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  onData?(chunk: Buffer): void;
  notices?: boolean;
  /** Kill the command after this many seconds inside the container, via `timeout -k 5`. */
  sandboxSeconds?: number;
}
export type CliSource = { npm: string } | { pypi: string } | { url: string; sha256?: string };
export interface ConnectedCli {
  id: string;
  command: string;
  source: CliSource;
}
export interface ConnectedCliResult {
  exitCode: number;
  output: string;
  stdout?: string;
  stderr?: string;
}
export interface WorkspaceTask {
  id: string;
  limits: { network: boolean; paths: string[] | null; seconds?: number };
}
export interface WorkspaceSession {
  path: string;
  instructions: string;
  available?(): boolean;
  exec(command: string, options?: WorkspaceExecOptions): Promise<{ exitCode: number }>;
  endTask?(): Promise<'drained' | 'forced' | 'closed'>;
  runConnectedCli?(
    cli: ConnectedCli,
    args: string[],
    environment: Record<string, string>,
    timeoutSeconds?: number,
  ): Promise<ConnectedCliResult>;
}
export interface WorkspaceFileEntry {
  path: string;
  size: number;
  sha256?: string;
  tooLarge?: true;
}
export interface WorkspaceFileList {
  files: WorkspaceFileEntry[];
  truncated: boolean;
}
export interface Workspace {
  connectedCliAvailable?: boolean;
  available?(): boolean;
  writeArtifact(
    threadId: string,
    path: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<void>;
  readArtifact(
    threadId: string,
    path: string,
    maxBytes: number,
    purpose?: 'attachment' | 'publication',
  ): Promise<Uint8Array>;
  listFiles?(
    threadId: string,
    path: string,
    options: { maxFiles: number; maxBytes: number; signal?: AbortSignal },
  ): Promise<WorkspaceFileList>;
  open(input: {
    threadId: string;
    workspacePath: string;
    signal: AbortSignal;
    task?: WorkspaceTask;
  }): WorkspaceSession;
  dispose(): void | Promise<void>;
}
