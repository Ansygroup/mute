import { refusalFor } from '../shared/model-hold.ts';
import { presentationSchema, presentationText } from '../shared/presentation.ts';
import {
  answerChoicesSchema,
  choiceAnswerText,
  questionAnswerSchema,
  writtenAnswer,
  type AnswerChoice,
} from '../shared/answer-choices.ts';
import { approvalContent, approvalTitle } from './action-presentation.ts';
import Fastify, { type FastifyReply } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import type { PoolClient } from 'pg';
import type { SpeechService } from './speech.ts';
import { messageInput, registerAudioMessages } from './audio-messages.ts';
import { messageTooLongError } from '../shared/message-limits.ts';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { createInitiativeCandidates } from './initiative-candidates.ts';
import { createDefaultSweep } from './initiative-sweep.ts';
import { pool } from './db.ts';
import { resolveUncertainApproval } from './approvals.ts';
import {
  accessOrigin,
  authToken,
  configuration,
  dataRoot,
  desktopAccess,
  developmentMode,
  ownerId,
  port,
} from './config.ts';
import { events, refresh, type ServerEvent } from './events.ts';
import { machineIdentity } from './machine.ts';
import { transaction } from './transaction.ts';
import { artifactView, localArtifacts, type ArtifactService } from './artifacts.ts';
import {
  activeHandoffSql,
  activeThread,
  chatRecovery,
  lockThread,
  ownerStarted,
  pendingAnswerChoicesSql,
  reactToAssistantMessage,
  resetThread,
  restartChatContext,
  clearChatContext,
  resumeAfterHandoff,
  stopSignal,
  messageIntakeSignal,
  stopThread,
  submitUserMessage,
} from './thread.ts';
import { reactionReplySql } from './turn-chain.ts';
import { VaultError } from './vault.ts';
import { loopbackHost } from '../shared/loopback.ts';
import { isMessageReaction } from '../shared/emoji.ts';
import { accessCookie, accessKey, registerLocalAccess } from './access.ts';
import type { TranslatorMode } from './translator-mode.ts';
import { createTranslator, type TranslationEngineRun } from './translator.ts';
import { createFreeTierTranslationEngines } from './translation-engines.ts';
import { logFailure, withFailureLog, type FailureLogSink } from './failure-log.ts';
import { fileBytes } from '../shared/files.ts';
import { BrowserActionError, type BrowserViewFrame, type Computer } from '../ports/computer.ts';
import { browserErrorMessage } from '../shared/browser-errors.ts';
import { browserHandoffInputs } from '../shared/browser-handoff.ts';
import { liveBrowserEnabled, registerBrowserLive } from './browser-live.ts';
import { mountLiveTranscription } from './live-transcription.ts';
import { registerBrowserNeko } from './browser-neko.ts';
import type {
  Activity,
  ApprovalState,
  Configuration,
  Message,
  MessageHistoryPage,
  MessageReaction,
  PhoneOffer,
  Turn,
} from '../shared/contracts.ts';
import { turnTimings } from '../shared/timings.ts';
import type { createChatVerification } from './chat-verification.ts';
import { registerWorkAdmission, type WorkAdmission } from './work-admission.ts';
import { registerAnalyticsRoutes, snapshotAnalytics, type CaptureAnalytics } from './analytics.ts';
import { messagePreview } from './message-preview.ts';
import { validateRequestText } from './request-text.ts';
import { createCardInteractions } from './card-interactions.ts';
import { createBrowserClaims } from './browser-claims.ts';
import { deliveryView } from '../shared/channel-delivery.ts';
import { unverifiedClaimView } from '../shared/unverified-claim.ts';

const messageFields = `m.id,m.role,m.text,CASE WHEN m.role='user' THEN m.display_text END AS "displayText",m.audio_caption AS "audioCaption",m.turn_id AS "turnId",m.created_at AS "createdAt",m.attachments,m.stream_id AS "streamId",m.reaction,m.assistant_reaction AS "assistantReaction",m.reply_to_message_id AS "replyToMessageId",m.suggestions,m.presentation,m.answer_choices AS "answerChoices",(${pendingAnswerChoicesSql}) AS "answerChoicesPending",
 (m.role='user' AND (m.approval_answer IS NOT NULL OR (m.question_answer IS NOT NULL AND m.text<>'' AND jsonb_array_length(m.attachments)=0))) AS "cardAnswer",
 (m.role='user' AND m.card_choice) AS "cardChoice",
 (SELECT json_build_object('state',o.state,'reason',o.reason,'queuedMs',GREATEST(0,(extract(epoch FROM (now()-o.updated_at))*1000)::bigint)) FROM channel_outbox o WHERE o.message_id=m.id) AS "delivery",
 (SELECT u.unverified_claim FROM turns u WHERE u.id=m.turn_id AND u.owner_id=m.owner_id) AS "unverifiedClaim",
 CASE WHEN m.role='assistant' AND m.answer_choices IS NOT NULL THEN (SELECT json_build_object('answer',a.question_answer,'text',a.text) FROM messages a
   WHERE a.reply_to_message_id=m.id AND a.owner_id=m.owner_id AND a.role='user' AND a.question_answer IS NOT NULL AND a.text<>'' AND jsonb_array_length(a.attachments)=0 ORDER BY a.created_at,a.id LIMIT 1) END AS "choiceAnswer",
 CASE WHEN m.role='assistant' THEN (SELECT json_build_object('id',ci.id,'status',ci.status,'selectedOptionIds',ci.selected_option_ids,'validUntil',ci.valid_until) FROM card_interactions ci
   WHERE ci.message_id=m.id AND ci.owner_id=m.owner_id ORDER BY ci.created_at DESC LIMIT 1) END AS "interaction",
 (m.role='assistant' AND m.stream_id LIKE 'failure:%' AND EXISTS (
   WITH RECURSIVE chain(id,next,thread_id) AS (
     SELECT u.id,u.parent_turn_id,u.thread_id FROM turns u WHERE u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
     UNION
     SELECT u.id,u.parent_turn_id,u.thread_id FROM chain c
     JOIN turns u ON u.id=c.next AND u.owner_id=m.owner_id AND u.thread_id=c.thread_id
   )
   SELECT 1 FROM turns u WHERE u.id=m.turn_id AND u.owner_id=m.owner_id
     AND u.status='failed' AND u.outside_action_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM turns x JOIN chain c ON c.id=x.id WHERE x.outside_action_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
       WHERE a.owner_id=u.owner_id AND a.status IN ('confirmed','executing','uncertain','completed'))
 )) AS "retryable",
 CASE WHEN m.role='assistant' THEN (SELECT json_build_object('id',a.id,'status',a.status,'action',a.action,'title',a.title,'decline',a.decline,'cardQuestion',a.card_question,'args',a.args,'failure',CASE WHEN a.status IN ('expired','uncertain') AND jsonb_typeof(a.result->'error')='string' THEN a.result->>'error' END,'resolution',CASE WHEN a.status='resolved' THEN json_build_object('outcome',a.resolved_outcome,'at',a.resolved_at,'note',a.resolved_note) END,'active',u.status IN ('running','waiting'),'executionActive',e.status IN ('queued','running','waiting')) FROM approvals a
   JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id LEFT JOIN turns e ON e.id=a.execution_turn_id AND e.owner_id=a.owner_id
   WHERE a.confirmation_message_id=m.id AND a.owner_id=m.owner_id LIMIT 1) END AS "approval",
 CASE WHEN m.role='assistant' AND (m.answer_choices IS NOT NULL OR EXISTS (SELECT 1 FROM approvals a WHERE a.confirmation_message_id=m.id AND a.owner_id=m.owner_id))
   THEN (SELECT COALESCE(
     (SELECT json_build_object('kind','task','id',k.id,'title',k.title) FROM tasks k WHERE k.owner_id=m.owner_id AND k.session_id=w.session_id ORDER BY k.created_at DESC LIMIT 1),
     (SELECT json_build_object('kind','schedule','id',r.id,'title',r.title) FROM schedule_runs r WHERE r.owner_id=m.owner_id AND r.turn_id=w.session_id LIMIT 1))
     FROM turns w WHERE w.id=m.turn_id AND w.owner_id=m.owner_id)
   WHEN m.role='user' THEN (SELECT json_build_object('kind','task','id',k.id,'title',k.title,'turnId',d.id) FROM turns d
     JOIN tasks k ON k.id=d.task_id AND k.owner_id=d.owner_id
     WHERE d.owner_id=m.owner_id AND d.message_id=m.id AND d.task_id IS NOT NULL AND d.task_revision>1
     ORDER BY d.created_at DESC,d.id DESC LIMIT 1) END AS "work",
 CASE WHEN target.id IS NULL OR ${reactionReplySql('target')} THEN NULL ELSE COALESCE(
   CASE WHEN m.role='assistant' AND target.role='assistant' THEN (SELECT json_build_object('id',o.id,'role','user','text','','isQuote',false)
     FROM tasks k JOIN messages o ON o.owner_id=k.owner_id AND o.role='user' AND o.hidden_at IS NULL AND o.id=COALESCE(
       (SELECT d.message_id FROM turns d WHERE d.owner_id=k.owner_id AND d.task_id=k.id AND d.task_revision>1
         AND d.message_id IS NOT NULL AND COALESCE(d.started_at,d.finished_at)<=m.created_at
         AND NOT starts_with(COALESCE(d.source_id,''),'reaction-reply:')
         ORDER BY COALESCE(d.started_at,d.finished_at) DESC,d.id DESC LIMIT 1),
       k.source_message_id)
     WHERE k.owner_id=m.owner_id AND k.message_id=target.id LIMIT 1) END,
   json_build_object('id',target.id,'role',target.role,'text',COALESCE(m.reply_quote,''),'isQuote',m.reply_quote IS NOT NULL)) END AS "replyTo"`;
const chatMessageSql = `NOT ${reactionReplySql('m')}`;
const textMessageOptions = {
  bodyLimit: 8 * 1024 * 1024,
  config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
};
function visualText(presentation: unknown) {
  const visual = presentationSchema.safeParse(presentation);
  return visual.success ? presentationText(visual.data) : '';
}

type ApprovalRow = {
  id: string;
  status: string;
  action: string;
  args: unknown;
  title?: string | null;
  decline?: string | null;
  cardQuestion?: string | null;
  active: boolean;
  executionActive: boolean | null;
  failure?: string | null;
};
type ChoiceAnswerRow = { answer: unknown; text: string };

function approvalState(row: ApprovalRow): ApprovalState {
  if (row.status === 'pending') return row.active ? 'pending' : 'expired';
  if (row.status === 'confirmed') return row.executionActive ? 'working' : 'expired';
  if (row.status === 'executing') return row.executionActive ? 'working' : 'uncertain';
  if (row.status === 'completed') return 'done';
  if (row.status === 'declined' || row.status === 'uncertain' || row.status === 'resolved')
    return row.status;
  return 'expired';
}

function choiceAnswerView(options: AnswerChoice[], row: ChoiceAnswerRow | null | undefined) {
  const answer = questionAnswerSchema.safeParse(row?.answer);
  if (!row || !answer.success) return undefined;
  if (!('choiceIds' in answer.data)) return { choiceIds: [], text: row.text };
  const { choiceIds, custom } = answer.data;
  const text =
    custom &&
    writtenAnswer(
      options.filter((option) => choiceIds.includes(option.id)),
      row.text,
    );
  return { choiceIds, ...(text ? { text } : {}) };
}

type InteractionRow = {
  id: string;
  status: 'open' | 'selected' | 'fulfilled' | 'superseded' | 'expired' | 'cancelled';
  selectedOptionIds?: string[] | null;
  validUntil?: string | null;
};

type MessageRow = Omit<
  Message,
  'approval' | 'choiceAnswer' | 'cardAnswer' | 'cardChoice' | 'work' | 'interaction'
> & {
  work?: Message['work'] | null;
  assistantReaction?: MessageReaction | null;
  approval?: ApprovalRow | null;
  choiceAnswer?: ChoiceAnswerRow | null;
  interaction?: InteractionRow | null;
  cardAnswer?: boolean | null;
  cardChoice?: boolean | null;
  retryable?: boolean | null;
  delivery?: { state: string; reason: string | null; queuedMs?: number | null } | null;
  unverifiedClaim?: string | null;
};

function messageView(row: MessageRow): Message {
  const {
    assistantReaction,
    presentation,
    displayText,
    audioCaption,
    answerChoices,
    answerChoicesPending,
    approval,
    choiceAnswer,
    interaction,
    cardAnswer,
    cardChoice,
    retryable,
    delivery,
    unverifiedClaim,
    work,
    ...message
  } = row;
  const visual =
    message.role === 'assistant' ? presentationSchema.safeParse(presentation) : undefined;
  const choices =
    message.role === 'assistant' ? answerChoicesSchema.safeParse(answerChoices) : undefined;
  const answered = choices?.success
    ? choiceAnswerView(choices.data.options, choiceAnswer)
    : undefined;
  // A reply the owner's channel never received says so under the message itself; a reply that
  // Arrived, or one that was replaced, has nothing to add.
  const delivered = message.role === 'assistant' ? deliveryView(delivery) : undefined;
  const claim = message.role === 'assistant' ? unverifiedClaimView(unverifiedClaim) : undefined;
  return {
    ...message,
    ...(message.role === 'user' && typeof displayText === 'string' ? { displayText } : {}),
    ...(typeof audioCaption === 'string' ? { audioCaption } : {}),
    ...(visual?.success ? { presentation: visual.data } : {}),
    ...(choices?.success
      ? { answerChoices: choices.data, answerChoicesPending: answerChoicesPending === true }
      : {}),
    ...(answered ? { choiceAnswer: answered } : {}),
    ...(interaction
      ? {
          interaction: {
            id: interaction.id,
            status: interaction.status,
            ...(Array.isArray(interaction.selectedOptionIds)
              ? { selectedOptionIds: interaction.selectedOptionIds }
              : {}),
            ...(interaction.validUntil ? { validUntil: interaction.validUntil } : {}),
          },
        }
      : {}),
    ...(approval
      ? {
          approval: {
            id: approval.id,
            state: approvalState(approval),
            ...(approval.failure ? { failure: approval.failure } : {}),
            ...approvalTitle(approval.action),
            ...(approval.title ? { title: approval.title } : {}),
            ...(approval.decline ? { decline: approval.decline } : {}),
            ...approvalContent(approval.action, approval.args),
            ...(approval.cardQuestion ? { cardQuestion: approval.cardQuestion } : {}),
          },
        }
      : {}),
    ...(cardAnswer ? { cardAnswer: true as const } : {}),
    ...(cardChoice ? { cardChoice: true as const } : {}),
    ...(retryable ? { retryable: true } : {}),
    ...(delivered ? { delivery: delivered } : {}),
    ...(claim ? { unverifiedClaim: claim } : {}),
    ...(work ? { work } : {}),
    reactions: [
      ...(message.reaction ? [{ actor: 'user' as const, reaction: message.reaction }] : []),
      ...(assistantReaction ? [{ actor: 'assistant' as const, reaction: assistantReaction }] : []),
    ],
  };
}

export interface AppDependencies {
  failureLog?: FailureLogSink;
  analytics?: CaptureAnalytics;
  admission?: WorkAdmission;
  artifacts?: ArtifactService;
  speech?: SpeechService;
  pushToTalk?: boolean;
  /** The stored live translator mode, read when a transcription session starts. */
  translatorMode?: () => Promise<TranslatorMode>;
  /**
   * The on-device translation engine, when the app has one. Without it every line takes the
   * chain, which is what ran before the model was wired in.
   */
  localTranslation?: {
    translate: TranslationEngineRun;
    supports: (from: string, to: string) => boolean;
    warm: () => Promise<void>;
  };
  attributeAudioUsage?: (client: PoolClient, ids: string[], turnId: string) => Promise<void>;
  submitMessage?: typeof submitUserMessage;
  reactToMessage?: (
    messageId: string,
    reaction: MessageReaction | null,
    wake: boolean,
    replyChannel: string,
  ) => ReturnType<typeof reactToAssistantMessage>;
  verification?: Awaited<ReturnType<typeof createChatVerification>>;
  computer?: Pick<
    Computer,
    | 'act'
    | 'screenshot'
    | 'control'
    | 'view'
    | 'activity'
    | 'typedLogin'
    | 'screenStatus'
    | 'clear'
    | 'discard'
    | 'tabs'
  >;
  saveLogin?: (login: {
    origin: string;
    label: string;
    username: string;
    password: string;
  }) => Promise<unknown>;
  configuration?: () => Configuration;
  /**
   * The model Mute runs on this computer, as the server reports it. The message route reads it to
   * decide between holding a message and refusing it, which is the difference between a first run
   * that waits for its model and one that throws the message away.
   */
  localModel?: () => { state: string; message?: string } | undefined;
  /**
   * Whether the owner has a model connection of their own, which is a narrower question than
   * `llmReady`: that one now also answers yes for a local model that is ready, and a hold or a
   * refusal keyed on it would change meaning the moment the interface widened again.
   */
  providerConfigured?: () => boolean;
  onboard?: (timeZone?: string, threadId?: string) => Promise<unknown>;
  forgetLearned?: () => Promise<void>;
  taskLedger?: () => Promise<import('../shared/contracts.ts').Task[]>;
  activity?: () => Promise<Activity[]>;
  planningTasks?: () => string | undefined;
  phoneOffer?: () => Promise<PhoneOffer | undefined>;
  hangupCalls?: () => Promise<unknown>;
  cardStats?: () => Record<
    string,
    { ok: number; card_failed: number; card_failed_recovered: number }
  >;
  rateLimit?: boolean;
}

export async function createApp(dependencies: AppDependencies = {}) {
  const publicConfiguration = dependencies.configuration ?? configuration;
  const localModelState = () => {
    const status = dependencies.localModel?.();
    return status
      ? { phase: status.state, ...(status.message ? { message: status.message } : {}) }
      : undefined;
  };
  const artifacts = dependencies.artifacts ?? localArtifacts;
  async function messageViews(rows: MessageRow[]) {
    const replyIds = [
      ...new Set(
        rows.flatMap((row) => (row.replyTo && !row.replyTo.isQuote ? [row.replyTo.id] : [])),
      ),
    ];
    const targets = replyIds.length
      ? await pool.query<{ id: string; role: string; text: string; presentation: unknown }>(
          "SELECT id,role,COALESCE(CASE WHEN role='user' THEN display_text END,audio_caption,text) AS text,presentation FROM messages WHERE owner_id=$1 AND id=ANY($2::uuid[]) AND hidden_at IS NULL",
          [ownerId, replyIds],
        )
      : { rows: [] };
    const previews = new Map(
      targets.rows.map((target) => [
        target.id,
        messagePreview(
          target.text.trim() || target.role !== 'assistant'
            ? target.text
            : visualText(target.presentation),
        ),
      ]),
    );
    return rows.map((message) =>
      messageView(
        message.replyTo && !message.replyTo.isQuote
          ? {
              ...message,
              replyTo: { ...message.replyTo, text: previews.get(message.replyTo.id) ?? '' },
            }
          : message,
      ),
    );
  }
  const app = Fastify({
    logger: false,
    bodyLimit: 256 * 1024,
    requestTimeout: 300_000,
    trustProxy: false,
    forceCloseConnections: true,
  });
  const streams = new Set<ServerResponse>();
  const compressGzip = promisify(gzip);
  const compressBrotli = promisify(brotliCompress);
  const compressibleType =
    /^(?:application\/(?:json|javascript)|text\/(?!event-stream)|image\/svg\+xml)/i;
  function preferredEncoding(header: unknown): 'br' | 'gzip' | null {
    const accept =
      typeof header === 'string' ? header : Array.isArray(header) ? header.join(',') : '';
    if (!accept) return null;
    let br = 0;
    let gzipQ = 0;
    let star = 0;
    for (const part of accept.split(',')) {
      const [rawName, ...params] = part.trim().toLowerCase().split(';');
      if (!rawName) continue;
      let q = 1;
      for (const param of params) {
        const [k, v] = param.trim().split('=');
        if (k === 'q') {
          const parsed = Number(v);
          q = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
        }
      }
      if (rawName === 'br') br = Math.max(br, q);
      else if (rawName === 'gzip') gzipQ = Math.max(gzipQ, q);
      else if (rawName === '*') star = Math.max(star, q);
    }
    const brAllowed = br > 0 || (br === 0 && !/\bbr\b/i.test(accept) && star > 0);
    const gzipAllowed = gzipQ > 0 || (gzipQ === 0 && !/\bgzip\b/i.test(accept) && star > 0);
    if (brAllowed && (!gzipAllowed || br >= gzipQ)) return 'br';
    if (gzipAllowed) return 'gzip';
    return null;
  }
  app.addHook('onSend', async (request, reply, payload) => {
    if (
      payload == null ||
      reply.getHeader('content-encoding') ||
      reply.getHeader('content-range') ||
      request.method === 'HEAD' ||
      reply.statusCode < 200 ||
      reply.statusCode === 204 ||
      reply.statusCode === 206 ||
      reply.statusCode === 304
    )
      return payload;
    const contentType = String(reply.getHeader('content-type') ?? '');
    if (!compressibleType.test(contentType)) return payload;
    const raw =
      typeof payload === 'string'
        ? Buffer.from(payload)
        : Buffer.isBuffer(payload)
          ? payload
          : null;
    if (!raw || raw.length < 1024) return payload;
    const encoding = preferredEncoding(request.headers['accept-encoding']);
    if (!encoding) return payload;
    const compressed =
      encoding === 'br'
        ? await compressBrotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
        : await compressGzip(raw, { level: 6 });
    reply.header('content-encoding', encoding);
    const existingVary = reply.getHeader('vary');
    const varyText = Array.isArray(existingVary)
      ? existingVary.join(', ')
      : existingVary
        ? String(existingVary)
        : '';
    if (!varyText) reply.header('vary', 'Accept-Encoding');
    else if (!/\baccept-encoding\b/i.test(varyText))
      reply.header('vary', `${varyText}, Accept-Encoding`);
    reply.removeHeader('content-length');
    return compressed;
  });
  const browserFrameAcks = new Map<
    string,
    { turnId: string; browserId: string; origin?: string; acknowledge(): void }
  >();
  if (dependencies.failureLog)
    app.addHook('onRequest', (_request, _reply, done) =>
      withFailureLog(dependencies.failureLog!, done),
    );
  if (dependencies.analytics) registerAnalyticsRoutes(app, dependencies.analytics);
  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end();
  });
  const accessKeyValue = authToken ?? (await accessKey(dataRoot));
  registerLocalAccess(
    app,
    port,
    desktopAccess
      ? { key: desktopAccess.token, desktop: true, csp: !developmentMode }
      : {
          key: accessKeyValue,
          origin: accessOrigin,
          bearer: authToken !== undefined,
          csp: !developmentMode,
        },
  );
  app.addHook('preValidation', async (request) => {
    validateRequestText([request.body, request.query, request.params]);
  });
  if (desktopAccess && dependencies.admission) registerWorkAdmission(app, dependencies.admission);
  app.setErrorHandler((error, request, reply) => {
    const known =
      error instanceof Error
        ? (error as Error & { statusCode?: number; retryable?: boolean; code?: string })
        : undefined;
    const status = error instanceof z.ZodError ? 400 : known?.statusCode || 500;
    const messageTooLong =
      (request.routeOptions.url === '/api/messages' ||
        request.routeOptions.url === '/api/messages/audio') &&
      (known?.code === 'message_too_long' ||
        (error instanceof z.ZodError &&
          error.issues.some(
            (issue) =>
              issue.code === 'too_big' && issue.path.length === 1 && issue.path[0] === 'text',
          )));
    if (status >= 500)
      logFailure('request_failed', error, {
        method: request.method,
        operation: request.routeOptions.url?.split('/').filter(Boolean).join(' '),
        status,
      });
    reply.code(status).send({
      ...(known?.retryable === true ? { retryable: true } : {}),
      ...(status === 409 && known?.code === 'question_unavailable'
        ? { code: 'question_unavailable' }
        : {}),
      ...(messageTooLong ? { code: 'message_too_long' } : {}),
      error: messageTooLong
        ? messageTooLongError
        : error instanceof z.ZodError
          ? 'Check the supplied values.'
          : status < 500 || known?.code === 'no_model_provider'
            ? known?.message
            : 'This request could not be completed. Check the local service and try again.',
    });
  });
  await app.register(rateLimit, {
    global: false,
    keyGenerator: () => ownerId,
    allowList: () => dependencies.rateLimit === false,
  });
  await app.register(multipart, { limits: { fileSize: fileBytes, files: 1, fields: 5 } });
  const audioMessages = registerAudioMessages(app, dependencies);
  // A self call goes through the same access check as any other request, so the translator
  // Carries the credential this app is listening with rather than a bypass.
  const translationHeaders = (): Record<string, string> => {
    if (desktopAccess) return { 'x-mute-desktop-token': desktopAccess.token };
    if (authToken !== undefined) return { authorization: `Bearer ${authToken}` };
    return { cookie: `${accessCookie(port)}=${accessKeyValue}` };
  };
  const chainEngines = createFreeTierTranslationEngines({
    origin: `http://127.0.0.1:${port}`,
    headers: translationHeaders(),
  });
  const onDevice = dependencies.localTranslation;
  mountLiveTranscription(app, {
    speech: dependencies.speech,
    pushToTalk: dependencies.pushToTalk,
    voiceInput: async () => {
      const { rows } = await pool.query<{ enabled: boolean; onboarded: boolean }>(
        `SELECT COALESCE((SELECT voice_input_enabled FROM preferences WHERE owner_id=$1), false) AS enabled,
                COALESCE((SELECT onboarding_completed FROM account_settings WHERE owner_id=$1), false) AS onboarded`,
        [ownerId],
      );
      if (!rows[0]?.onboarded) return 'setup';
      return rows[0].enabled ? 'on' : 'off';
    },
    translation: dependencies.translatorMode
      ? {
          translator: createTranslator({
            local: onDevice ? onDevice.translate : chainEngines.local,
            chat: chainEngines.chat,
            // Without the on-device model the local slot holds the chain's own engine, which
            // translates any pair, so its support is stated here instead of being defaulted.
            supportsLocal: onDevice
              ? (request) => onDevice.supports(request.from, request.to)
              : () => true,
          }),
          mode: dependencies.translatorMode,
          warm: onDevice ? () => onDevice.warm() : undefined,
        }
      : undefined,
  });
  // The merge of #560 (995dfbc8, merged 2026-12-09T23:21:15Z), the change that made a card a
  // Reference instead of a spelled-out schema. A reading split here compares replies that paid
  // For the full schema with replies that only name the card type. A turn running while that
  // Merge was picked up can fall on either side, so the split is a boundary, not a clean cut.
  const CARD_REFERENCE_AT = '2026-12-09T23:21:15Z';
  app.get('/api/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });
  // The initiative sweep, callable by hand before anything runs it on a timer. It reads our own
  // Rows, records what the watchers found as candidates, closes the one thing a watcher closes
  // Itself, and answers with the counts. It sends nothing, calls no model and starts no schedule.
  app.post('/api/initiative/sweep', async () => {
    const candidates = createInitiativeCandidates({ pool, ownerId });
    await candidates.initialize();
    const sweep = createDefaultSweep({
      pool,
      ownerId,
      record: (finding) => candidates.record(finding),
    });
    return sweep();
  });

  app.get('/api/timings', async (request) => {
    const query = z
      .object({
        since: z.iso.datetime({ offset: true }).optional(),
        limit: z.coerce.number().int().min(1).max(5000).optional(),
      })
      .parse(request.query);
    const since = query.since ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const rows = (
      await pool.query(
        `SELECT t.id,t.source,t.channel,t.status,
                COALESCE(t.received_at,t.created_at) AS received_at,
                t.started_at,t.provider_sent_at,t.provider_first_byte_at,
                t.first_token_at,t.first_send_at,
                COALESCE(t.complete_at,t.finished_at) AS complete_at,
                o.first_output_at
           FROM turns t
           LEFT JOIN LATERAL (
             SELECT min(m.created_at) AS first_output_at FROM messages m
              WHERE m.turn_id=t.id AND m.owner_id=t.owner_id
                AND jsonb_array_length(m.attachments) > 0
           ) o ON true
          WHERE t.owner_id=$1 AND COALESCE(t.received_at,t.created_at) >= $2
          ORDER BY COALESCE(t.received_at,t.created_at) DESC LIMIT $3`,
        [ownerId, since, query.limit ?? 1000],
      )
    ).rows;
    return { since, ...turnTimings(rows), rows };
  });

  // What the card declaration costs, read in one request: the counter lives in this process, so
  // Only the process itself can report it, and the timing slices come from the turns table that
  // Already records every reply. The boundary is the commit that made the card a reference.
  app.get('/api/card-stats', async (request) => {
    const query = z
      .object({ boundary: z.iso.datetime({ offset: true }).optional() })
      .parse(request.query);
    const boundary = query.boundary ?? CARD_REFERENCE_AT;
    const slice = async (before: boolean) => {
      const rows = (
        await pool.query(
          `SELECT t.id,t.source,t.channel,t.status,
                  COALESCE(t.received_at,t.created_at) AS received_at,
                  t.started_at,t.first_token_at,t.first_send_at,
                  COALESCE(t.complete_at,t.finished_at) AS complete_at
             FROM turns t
            WHERE t.owner_id=$1 AND COALESCE(t.received_at,t.created_at) ${before ? '<' : '>='} $2
            ORDER BY COALESCE(t.received_at,t.created_at) DESC LIMIT 500`,
          [ownerId, boundary],
        )
      ).rows;
      return turnTimings(rows);
    };
    const recent = (
      await pool.query(
        `SELECT t.id,t.source,t.channel,t.status,
                COALESCE(t.received_at,t.created_at) AS received_at,
                t.started_at,t.first_token_at,t.first_send_at,
                COALESCE(t.complete_at,t.finished_at) AS complete_at
           FROM turns t
          WHERE t.owner_id=$1
          ORDER BY COALESCE(t.received_at,t.created_at) DESC LIMIT 20`,
        [ownerId],
      )
    ).rows;
    const byType = dependencies.cardStats?.() ?? {};
    const totals = Object.values(byType).reduce(
      (sum, tally) => ({
        ok: sum.ok + tally.ok,
        card_failed: sum.card_failed + tally.card_failed,
        card_failed_recovered: sum.card_failed_recovered + tally.card_failed_recovered,
      }),
      { ok: 0, card_failed: 0, card_failed_recovered: 0 },
    );
    return {
      cards: { byType, totals },
      ttft: {
        boundary,
        before: await slice(true),
        after: await slice(false),
        last20: turnTimings(recent),
      },
    };
  });

  if (desktopAccess)
    app.get('/api/desktop/status', async () => {
      const result = await pool.query<{ source: string; visible: boolean; task: boolean }>(
        `SELECT u.source,${ownerStarted()} AS visible,to_jsonb(u)->>'task_id' IS NOT NULL AS task
         FROM turns u WHERE u.owner_id=$1 AND u.status='running'`,
        [ownerId],
      );
      const tables = (
        await pool.query<{ schedules: boolean; channels: boolean }>(
          `SELECT to_regclass('schedules') IS NOT NULL AS schedules,to_regclass('channel_settings') IS NOT NULL AS channels`,
        )
      ).rows[0]!;
      const next = tables.schedules
        ? (
            await pool.query<{ title: string; at: Date }>(
              `SELECT title,next_run_at AS at FROM schedules
               WHERE owner_id=$1 AND enabled AND next_run_at > now() ORDER BY next_run_at LIMIT 1`,
              [ownerId],
            )
          ).rows[0]
        : undefined;
      const channels = tables.channels
        ? (
            await pool.query<{ provider: string }>(
              'SELECT provider FROM channel_settings WHERE owner_id=$1 AND enabled ORDER BY provider',
              [ownerId],
            )
          ).rows.map((row) => row.provider)
        : [];
      return {
        running: result.rows,
        next: next ? { title: next.title, at: next.at.toISOString() } : null,
        channels,
      };
    });
  const turnFields = `u.id,u.status,u.waiting_reason AS "waitingReason",u.source,u.error,u.created_at AS "createdAt",u.finished_at AS "finishedAt",u.answered_at AS "answeredAt",
    CASE WHEN ${activeHandoffSql}
      THEN (SELECT m.id FROM messages m WHERE m.turn_id=u.id AND m.owner_id=u.owner_id AND m.role='assistant' ORDER BY m.created_at DESC,m.id DESC LIMIT 1) END AS "handoffMessageId"`;
  async function messageTurns(threadId: string, ids: string[]): Promise<Turn[]> {
    if (!ids.length) return [];
    const result = await pool.query(
      `SELECT ${turnFields} FROM turns u WHERE u.owner_id=$1 AND u.thread_id=$2 AND u.id=ANY($3::uuid[])`,
      [ownerId, threadId, [...new Set(ids)]],
    );
    return result.rows;
  }
  app.get('/api/configuration', async () => publicConfiguration());
  app.get('/api/state', async () => {
    const existingThread = (
      await pool.query<{ id: string; at: string | null }>(
        `SELECT id,to_char(chat_cleared_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
         FROM threads WHERE owner_id=$1 AND archived_at IS NULL`,
        [ownerId],
      )
    ).rows[0];
    const thread = existingThread ? { id: existingThread.id } : await activeThread(pool);
    const cleared = existingThread?.at ?? undefined;
    const messageRows = pool.query(
      `SELECT ${messageFields} FROM (SELECT m.* FROM messages m WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.hidden_at IS NULL AND m.created_at>=COALESCE($3::timestamptz,'-infinity') AND ${chatMessageSql} ORDER BY date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC') DESC,m.id DESC LIMIT 151) m
         LEFT JOIN messages target ON target.id=m.reply_to_message_id AND target.owner_id=m.owner_id AND target.hidden_at IS NULL ORDER BY date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC'),m.id`,
      [ownerId, thread.id, cleared ?? null],
    );
    const hiddenMetadata = messageRows.then(({ rows }) =>
      pool.query<{ count: number; ids: string[]; visibleIds: string[] }>(
        `SELECT
          (SELECT count(*)::int FROM messages WHERE owner_id=$1 AND thread_id=$2 AND hidden_at IS NOT NULL) AS count,
          ARRAY(SELECT id FROM messages WHERE owner_id=$1 AND thread_id=$2 AND hidden_at IS NOT NULL
            ORDER BY hidden_at DESC,id DESC LIMIT 150) AS ids,
          ARRAY(SELECT id FROM messages WHERE owner_id=$1 AND thread_id=$2
            AND id=ANY($3::uuid[]) AND hidden_at IS NULL) AS "visibleIds"`,
        [ownerId, thread.id, rows.map((message) => message.id)],
      ),
    );
    const [
      messages,
      hiddenMessages,
      turns,
      pendingChoices,
      verificationRequests,
      activity,
      recovery,
      phoneOffer,
      tasks,
    ] = await Promise.all([
      messageRows,
      hiddenMetadata,
      pool.query(
        `SELECT ${turnFields} FROM turns u WHERE u.owner_id=$1 AND u.thread_id=$2 ORDER BY u.created_at DESC LIMIT 50`,
        [ownerId, thread.id],
      ),
      pool.query<{ id: string }>(
        `SELECT m.id FROM turns waiting JOIN LATERAL (
          SELECT m.* FROM messages m WHERE m.turn_id=waiting.id AND m.owner_id=waiting.owner_id
            AND m.thread_id=waiting.thread_id AND m.role='assistant' AND m.hidden_at IS NULL
          ORDER BY m.created_at DESC,m.id DESC LIMIT 1
        ) m ON true
        WHERE waiting.owner_id=$1 AND waiting.thread_id=$2 AND waiting.status='waiting'
          AND waiting.waiting_reason='question' AND ${pendingAnswerChoicesSql}`,
        [ownerId, thread.id],
      ),
      dependencies.verification?.pending() ?? [],
      dependencies.activity?.() ?? [],
      chatRecovery(thread.id),
      dependencies.phoneOffer?.(),
      dependencies.taskLedger?.(),
    ]);
    const hasEarlierMessages = messages.rows.length > 150;
    const visibleIds = new Set(hiddenMessages.rows[0]!.visibleIds);
    const visibleMessages = messages.rows
      .slice(hasEarlierMessages ? 1 : 0)
      .filter((message) => visibleIds.has(message.id));
    const recentIds = new Set(turns.rows.map((turn) => turn.id));
    const [olderTurns, renderedMessages] = await Promise.all([
      messageTurns(
        thread.id,
        visibleMessages.map((message) => message.turnId).filter((id) => id && !recentIds.has(id)),
      ),
      messageViews(visibleMessages),
    ]);
    const planning = dependencies.planningTasks?.();
    return {
      threadId: thread.id,
      ...(cleared ? { chatClearedAt: cleared } : {}),
      ...(recovery ? { chatRecovery: recovery } : {}),
      tasks,
      hasEarlierMessages,
      hiddenMessageCount: hiddenMessages.rows[0]!.count,
      hiddenMessageIds: hiddenMessages.rows[0]!.ids,
      pendingAnswerChoiceMessageIds: pendingChoices.rows.map(({ id }) => id),
      messages: renderedMessages,
      turns: [...turns.rows, ...olderTurns],
      activity,
      verificationRequests,
      planningTasks: planning !== undefined,
      ...(planning ? { planningStep: planning } : {}),
      ...(phoneOffer ? { phoneOffer } : {}),
      configuration: publicConfiguration(),
    };
  });
  app.get('/api/messages/search', async (request) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(200) }).parse(request.query);
    const thread = await activeThread(pool);
    const { rows } = await pool.query(
      `SELECT ${messageFields},ts_headline('english',m.text,websearch_to_tsquery('english',$3),'StartSel="", StopSel="", MaxWords=35, MinWords=15, ShortWord=0') AS snippet
       FROM messages m LEFT JOIN messages target ON target.id=m.reply_to_message_id AND target.owner_id=m.owner_id AND target.hidden_at IS NULL
       LEFT JOIN LATERAL (
         SELECT jsonb_path_query_array(m.presentation,'strict $.** ? (@.type() == "object").keyvalue() ? (@.key != "version" && @.key != "type" && @.key != "id" && @.key != "artifactId" && @.key != "sectionId" && @.key != "from" && @.key != "to" && @.key != "chart").value ? (@.type() == "string" || @.type() == "number")')
           || jsonb_path_query_array(m.presentation,'strict $.** ? (@.type() == "array")[*] ? (@.type() == "string" || @.type() == "number")') AS content
         WHERE m.role='assistant' AND m.presentation->>'version'='1'
       ) visual ON true
       WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.hidden_at IS NULL AND ${chatMessageSql} AND (
         to_tsvector('english',m.text) @@ websearch_to_tsquery('english',$3) OR strpos(lower(m.text),lower($3))>0
         OR jsonb_to_tsvector('english',visual.content,'["string","numeric"]') @@ websearch_to_tsquery('english',$3)
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(visual.content) value WHERE strpos(lower(value),lower($3))>0)
       ) ORDER BY m.created_at DESC,m.id DESC LIMIT 50`,
      [ownerId, thread.id, q],
    );
    const visualTexts = rows.flatMap((row) => {
      const fallback = row.role === 'assistant' ? visualText(row.presentation) : '';
      if (!fallback) return [];
      return [{ id: row.id, text: [row.text, fallback].filter(Boolean).join('\n\n') }];
    });
    const visualSnippets = new Map(
      (visualTexts.length
        ? (
            await pool.query<{ id: string; snippet: string }>(
              `SELECT id,ts_headline('english',text,websearch_to_tsquery('english',$2),'StartSel="", StopSel="", MaxWords=35, MinWords=15, ShortWord=0') AS snippet
             FROM jsonb_to_recordset($1::jsonb) AS content(id text,text text)`,
              [JSON.stringify(visualTexts), q],
            )
          ).rows
        : []
      ).map((row) => [row.id, row.snippet]),
    );
    const messages = await messageViews(rows);
    return messages.map((message, index) => ({
      ...message,
      snippet: visualSnippets.get(message.id) ?? (rows[index].snippet as string),
    }));
  });
  app.get('/api/messages/around/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const thread = await activeThread(pool);
    const hit = (
      await pool.query(
        `SELECT m.created_at FROM messages m WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.hidden_at IS NULL AND ${chatMessageSql}`,
        [id, ownerId, thread.id],
      )
    ).rows[0];
    if (!hit) throw Object.assign(new Error('Message not found.'), { statusCode: 404 });
    const { rows } = await pool.query(
      `SELECT ${messageFields} FROM messages m LEFT JOIN messages target ON target.id=m.reply_to_message_id AND target.owner_id=m.owner_id AND target.hidden_at IS NULL WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.hidden_at IS NULL AND ${chatMessageSql} AND m.created_at BETWEEN $3::timestamptz-interval '1 day' AND $3::timestamptz+interval '1 day' ORDER BY (m.id=$4) DESC,abs(extract(epoch FROM m.created_at-$3::timestamptz)),m.id LIMIT 60`,
      [ownerId, thread.id, hit.created_at, id],
    );
    return messageViews(rows);
  });
  app.get('/api/messages', async (request) => {
    const query = z
      .object({
        before: z.iso.datetime({ offset: true }).optional(),
        beforeId: z.uuid().optional(),
        threadId: z.uuid().optional(),
      })
      .parse(request.query);
    const thread = await activeThread(pool);
    if (query.threadId !== undefined && query.threadId !== thread.id)
      throw Object.assign(
        new Error('This conversation has been reset. Reload it before continuing.'),
        { statusCode: 409 },
      );
    const rows = await pool.query(
      `SELECT ${messageFields} FROM messages m LEFT JOIN messages target ON target.id=m.reply_to_message_id AND target.owner_id=m.owner_id AND target.hidden_at IS NULL
      WHERE m.owner_id=$1 AND m.thread_id=$4 AND m.hidden_at IS NULL AND m.created_at>=COALESCE((SELECT chat_cleared_at FROM threads WHERE id=$4 AND owner_id=$1),'-infinity') AND ${chatMessageSql}
        AND ($2::timestamptz IS NULL
          OR ($3::uuid IS NULL AND date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC') < date_trunc('milliseconds',$2::timestamptz AT TIME ZONE 'UTC'))
          OR ($3::uuid IS NOT NULL AND (date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC'),m.id) < (date_trunc('milliseconds',$2::timestamptz AT TIME ZONE 'UTC'),$3::uuid)))
      ORDER BY date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC') DESC,m.id DESC LIMIT 61`,
      [ownerId, query.before ?? null, query.beforeId ?? null, thread.id],
    );
    const page = rows.rows.slice(0, 60);
    return {
      messages: await messageViews(page.reverse()),
      hasMore: rows.rows.length > 60,
    } satisfies MessageHistoryPage;
  });
  app.post<{ Params: { id: string } }>('/api/messages/:id/reaction', async (request) => {
    const { reaction } = z
      .object({ reaction: z.string().max(64).refine(isMessageReaction).nullable() })
      .strict()
      .parse(request.body);
    const react =
      dependencies.reactToMessage ??
      ((id: string, value: MessageReaction | null, wake: boolean, channel: string) =>
        reactToAssistantMessage(id, value, wake, undefined, channel));
    return react(
      z.uuid().parse(request.params.id),
      reaction,
      publicConfiguration().llmReady,
      'web',
    );
  });
  app.post('/api/conversation/reset', async (request, reply) => {
    const capture = snapshotAnalytics(dependencies.analytics);
    if (!configuration().conversationResetEnabled)
      return reply.code(404).send({ error: 'Not found.' });
    const { threadId, forget } = z
      .object({ threadId: z.uuid(), forget: z.boolean().default(false) })
      .strict()
      .parse(request.body);
    if (forget && !dependencies.forgetLearned) return reply.code(404).send({ error: 'Not found.' });
    return audioMessages.pause(async () => {
      if (forget) await dependencies.forgetLearned!();
      const { previousThreadId, browsers, ...reset } = await resetThread(threadId, capture);
      for (const id of [previousThreadId, ...browsers])
        void dependencies.computer?.discard(id).catch(() => {});
      return reset;
    }, threadId);
  });
  const cardInteractions = createCardInteractions(pool, ownerId);
  /*
   * The owner checked an action Mute could not confirm. This records what he found; it grants
   * nothing, and the next attempt at the same action still asks him again.
   */
  app.post('/api/approvals/:id/resolve', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { outcome, note } = z
      .object({
        outcome: z.enum(['ran', 'did_not_run']),
        note: z.string().max(500).optional(),
      })
      .strict()
      .parse(request.body);
    const resolved = await resolveUncertainApproval({ pool, ownerId, id, outcome, note });
    if (!resolved)
      return reply.code(409).send({ error: 'That action is not waiting for you to check it.' });
    refresh();
    return { resolved: true };
  });

  app.post('/api/interactions/:id/select', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { optionIds } = z
      .object({ optionIds: z.array(z.string().min(1)).min(1).max(6) })
      .strict()
      .parse(request.body);
    if (!publicConfiguration().llmReady)
      return reply.code(503).send({
        error: 'Choose a model in Models before sending a message.',
        code: 'model_required',
      });
    const result = await transaction(async (client) => {
      await lockThread(client);
      const outcome = await cardInteractions.selectInteraction(client, id, optionIds);
      if (!outcome.ok) return outcome;
      if (outcome.alreadySelected) return outcome;
      const text = choiceAnswerText(outcome.selected);
      const submitted = await (dependencies.submitMessage ?? submitUserMessage)(text, [], {
        replyToMessageId: outcome.interaction.messageId,
        questionAnswer: { choiceIds: outcome.selected.map((opt) => opt.id) },
        channel: 'web',
        client,
      });
      return { ...outcome, submitted };
    }, pool);
    if (!result.ok) {
      const status =
        result.code === 'not_found' ? 404 : result.code === 'invalid_option' ? 400 : 409;
      return reply.code(status).send({
        error:
          result.code === 'expired'
            ? 'This card option has expired.'
            : result.code === 'closed'
              ? 'This card is no longer open for selection.'
              : result.code === 'invalid_option'
                ? 'Choose an available option.'
                : 'Interaction not found.',
        code: `interaction_${result.code}`,
        status: result.status,
      });
    }
    refresh();
    return {
      interactionId: result.interaction.id,
      status: result.interaction.status,
      selectedOptionIds: result.interaction.selectedOptionIds,
      alreadySelected: result.alreadySelected,
      ...('submitted' in result ? { submitted: result.submitted } : {}),
    };
  });
  app.post('/api/conversation/restart-context', async (request) => {
    const { threadId, turnId } = z
      .object({ threadId: z.uuid(), turnId: z.uuid() })
      .strict()
      .parse(request.body);
    return restartChatContext(threadId, turnId);
  });
  app.post('/api/messages', textMessageOptions, async (request) => {
    const arrival = stopSignal();
    const input = messageInput
      .refine((value) => value.text.length > 0 || value.attachmentIds.length > 0)
      .refine(
        (value) =>
          !value.questionAnswer ||
          (Boolean(value.replyToMessageId) && !value.verificationRequestId),
      )
      .refine(
        (value) =>
          !value.approvalAnswer ||
          (Boolean(value.replyToMessageId) &&
            !value.questionAnswer &&
            !value.verificationRequestId &&
            value.attachmentIds.length === 0),
      )
      .refine(
        (value) =>
          !value.cardChoice ||
          (Boolean(value.replyToMessageId) &&
            !value.questionAnswer &&
            !value.approvalAnswer &&
            !value.verificationRequestId &&
            value.attachmentIds.length === 0),
      )
      .parse(request.body);
    const clientMessageId = input.clientMessageId ?? randomUUID();
    if (
      input.text.trim().toLowerCase() === '/clear' &&
      (!input.questionAnswer ||
        ('custom' in input.questionAnswer && input.questionAnswer.custom === true)) &&
      !input.approvalAnswer &&
      !input.verificationRequestId
    ) {
      if (input.attachmentIds.length)
        throw Object.assign(new Error('Send /clear as a text message without attachments.'), {
          statusCode: 400,
        });
      return clearChatContext(input.threadId, clientMessageId);
    }
    const signal = await messageIntakeSignal(arrival, input);
    const verification =
      (input.questionAnswer && !('custom' in input.questionAnswer)) || input.approvalAnswer
        ? undefined
        : await dependencies.verification?.accept(input.text, {
            ...input,
            clientMessageId,
            channel: 'web',
            signal,
          });
    if (verification) return verification;
    if (input.verificationRequestId)
      throw Object.assign(new Error('This verification request is no longer available.'), {
        statusCode: 409,
      });
    /*
     * A keyless install whose model is still coming is not a dead end. The message is accepted, the
     * turn is created and held on the model, and the person is told what the download is doing. The
     * refusal stays for the cases that are genuinely dead, and a phase that stopped trying speaks in
     * its own words because that sentence is the only clue the person has.
     */
    const refusal = refusalFor({
      configured: dependencies.providerConfigured?.() ?? publicConfiguration().llmReady,
      local: localModelState(),
    });
    if (refusal)
      throw Object.assign(new Error(refusal), { statusCode: 503, code: 'no_model_provider' });
    const result = await pool.query(
      'SELECT * FROM artifacts WHERE id=ANY($1::uuid[]) AND owner_id=$2 AND deleting_at IS NULL',
      [input.attachmentIds, ownerId],
    );
    if (result.rowCount !== input.attachmentIds.length)
      throw Object.assign(new Error('An attachment is unavailable.'), { statusCode: 400 });
    const submitted = await (dependencies.submitMessage ?? submitUserMessage)(
      input.text,
      input.attachmentIds.map((id) =>
        artifactView(result.rows.find((artifact) => artifact.id === id)!),
      ),
      {
        channel: 'web',
        displayText: input.displayText,
        replyToMessageId: input.replyToMessageId,
        replyQuote: input.replyQuote,
        seenMessageId: input.seenMessageId,
        threadId: input.threadId,
        chatClearedAt: input.chatClearedAt,
        clientMessageId,
        questionAnswer: input.questionAnswer,
        cardChoice: input.cardChoice,
        approvalAnswer: input.approvalAnswer,
        stopSignal: arrival,
      },
    );
    return {
      ...submitted,
      ...(input.displayText !== undefined ? { displayText: input.displayText } : {}),
    };
  });
  app.post('/api/thread/stop', () => {
    const capture = snapshotAnalytics(dependencies.analytics);
    return audioMessages.pause(async () => {
      const { browsers } = await stopThread(capture);
      await Promise.allSettled([
        ...browsers.map((id) => dependencies.computer?.clear(id)),
        dependencies.hangupCalls?.(),
      ]);
      return { ok: true };
    });
  });
  app.get('/api/events', async (_request, reply) => {
    reply.hijack();
    streams.add(reply.raw);
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: ServerEvent) => {
      const payload =
        event.type === 'refresh'
          ? { type: 'refresh' }
          : event.type === 'activity' && event.ownerId === ownerId
            ? { type: 'activity', items: event.items }
            : event.type === 'delta' && event.ownerId === ownerId && event.channel === 'web'
              ? {
                  type: 'delta',
                  threadId: event.threadId,
                  turnId: event.turnId,
                  text: event.text,
                  streamId: event.streamId,
                  done: event.done,
                }
              : event.type === 'trace' && event.ownerId === ownerId
                ? { type: 'trace', turnId: event.turnId }
                : event.type === 'ack' && event.ownerId === ownerId
                  ? { type: 'ack', threadId: event.threadId, turnId: event.turnId }
                  : event.type === 'trimmed' && event.ownerId === ownerId
                    ? { type: 'trimmed', threadId: event.threadId, turnId: event.turnId }
                    : undefined;
      if (payload && !reply.raw.destroyed) reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    send({ type: 'refresh' });
    events.on('event', send);
    const timer = setInterval(() => reply.raw.write(': keepalive\n\n'), 15000);
    reply.raw.on('close', () => {
      streams.delete(reply.raw);
      clearInterval(timer);
      events.off('event', send);
    });
  });
  app.post('/api/uploads', async (request) => {
    const file = await request.file();
    if (!file) throw Object.assign(new Error('Choose a file to upload.'), { statusCode: 400 });
    return artifacts.storeUpload(await file.toBuffer(), file.filename, file.mimetype);
  });
  app.post('/api/uploads/renew', async (request) => {
    const { ids } = z
      .object({ ids: z.array(z.uuid()).max(100) })
      .strict()
      .parse(request.body);
    return artifacts.renewUploads(ids);
  });
  app.get<{ Params: { id: string } }>('/api/artifacts/:id/metadata', async (request, reply) => {
    const { rows } = await pool.query(
      'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
      [z.uuid().parse(request.params.id), ownerId],
    );
    if (!rows[0]) return reply.code(404).send({ error: 'File not found.' });
    return artifactView(rows[0]);
  });
  app.get<{ Params: { id: string } }>('/api/artifacts/:id/versions', async (request) =>
    artifacts.listVersions(request.params.id),
  );
  app.post<{ Params: { id: string; version: string } }>(
    '/api/artifacts/:id/versions/:version/restore',
    async (request) => {
      if (!/^[1-9][0-9]{0,6}$/.test(request.params.version))
        throw Object.assign(new Error('File not found.'), { statusCode: 404 });
      return artifacts.restoreVersion(request.params.id, Number(request.params.version));
    },
  );
  app.get<{ Params: { id: string } }>('/api/artifacts/:id', async (request, reply) => {
    const result = await pool.query(
      'SELECT * FROM artifacts WHERE id=$1 AND owner_id=$2 AND deleting_at IS NULL',
      [z.uuid().parse(request.params.id), ownerId],
    );
    const file = result.rows[0];
    if (!file) return reply.code(404).send({ error: 'File not found.' });
    const inline =
      /^(image\/(png|jpeg|webp|gif|avif|bmp|svg\+xml)|audio\/(mpeg|wav|x-wav|webm|ogg|mp4|aac|flac)|video\/(mp4|webm|ogg)|application\/pdf)$/.test(
        file.mime_type,
      );
    reply
      .header('Content-Type', file.mime_type)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Accept-Ranges', 'bytes')
      .header(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      .header('Content-Security-Policy', "default-src 'none'; sandbox");
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const start = match?.[1] ? Number(match[1]) : Math.max(0, file.size - Number(match?.[2]));
      const end =
        match?.[1] && match[2] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
      if (
        !match ||
        (!match[1] && !match[2]) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start > end ||
        start >= file.size
      )
        return reply.code(416).header('Content-Range', `bytes */${file.size}`).send();
      return reply
        .code(206)
        .header('Content-Range', `bytes ${start}-${end}/${file.size}`)
        .header('Content-Length', end - start + 1)
        .send((await artifacts.readArtifact(file.id)).subarray(start, end + 1));
    }
    reply.header('Content-Length', file.size);
    return reply.send(await artifacts.readArtifact(file.id));
  });
  async function readCurrentBrowser() {
    const thread = await activeThread(pool);
    const latest = await pool.query(
      `SELECT u.session_id AS "browserId",left(COALESCE(m.text,u.prompt),100) AS title,u.status,COALESCE(e.created_at,u.created_at) AS "lastActivityAt"
       FROM turns u LEFT JOIN messages m ON m.id=u.message_id
       LEFT JOIN LATERAL (SELECT created_at FROM turn_events WHERE turn_id=u.id AND type IN ('tool_start','tool_complete') AND (summary='browser' OR summary='browser run' OR summary LIKE 'browser %') ORDER BY created_at DESC LIMIT 1) e ON true
       WHERE u.owner_id=$1 AND u.thread_id=$2 AND e.created_at IS NOT NULL
       ORDER BY e.created_at IS NULL,COALESCE(e.created_at,u.created_at) DESC LIMIT 1`,
      [ownerId, thread.id],
    );
    const row = latest.rows[0];
    if (!row) return undefined;
    return {
      browserId: row.browserId as string,
      title: row.title,
      status: row.status,
      lastActivityAt: row.lastActivityAt,
    };
  }
  // Every live session the owner has, newest first: the turns that hold a machine and are still
  // in flight, in any open thread. Scoped to the thread on screen this would have capped the grid
  // at one panel, because a thread works one turn at a time; the second machine is a background
  // task in its own thread. Each panel opens the stream for its own browser id, so this is the
  // read that says which sessions exist at all.
  async function readBrowserSessions() {
    const { rows } = await pool.query(
      `SELECT u.session_id AS "browserId",left(COALESCE(m.text,u.prompt),100) AS title,u.status,
         CASE WHEN ${activeHandoffSql} THEN u.id END AS "handoffTurnId"
       FROM turns u JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id AND th.archived_at IS NULL
       LEFT JOIN messages m ON m.id=u.message_id
       LEFT JOIN LATERAL (SELECT created_at FROM turn_events WHERE turn_id=u.id AND type IN ('tool_start','tool_complete') AND (summary='browser' OR summary='browser run' OR summary LIKE 'browser %') ORDER BY created_at DESC LIMIT 1) e ON true
       WHERE u.owner_id=$1 AND e.created_at IS NOT NULL
         AND u.status IN ('running','queued','waiting')
       ORDER BY COALESCE(e.created_at,u.created_at) DESC LIMIT 4`,
      [ownerId],
    );
    return rows.map(
      (row: {
        browserId: string;
        title: string | null;
        status: string;
        handoffTurnId: string | null;
      }) => ({
        browserId: row.browserId,
        title: row.title ?? '',
        status: row.status,
        ...(row.handoffTurnId ? { handoffTurnId: row.handoffTurnId } : {}),
      }),
    );
  }
  // Whether this browser belongs to a turn in the open thread. A stream or a screenshot is only
  // served for a machine the owner actually has work on.
  async function ownsBrowser(browserId: string) {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM turns u JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id AND th.archived_at IS NULL
       LEFT JOIN LATERAL (SELECT created_at FROM turn_events WHERE turn_id=u.id AND type IN ('tool_start','tool_complete') AND (summary='browser' OR summary='browser run' OR summary LIKE 'browser %') ORDER BY created_at DESC LIMIT 1) e ON true
       WHERE u.owner_id=$1 AND u.session_id=$2 AND e.created_at IS NOT NULL
       /* A part of a split task runs under its own run id, which is its own browser: it is this
          thread's work even though it is not a session id, and the owner watches it the same way. */
       UNION ALL
       SELECT 1 FROM turns u JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id AND th.archived_at IS NULL
       JOIN turn_events r ON r.turn_id=u.id AND r.run_id::text=$2
       WHERE u.owner_id=$1 LIMIT 1`,
      [ownerId, browserId],
    );
    return (rowCount ?? 0) > 0;
  }
  // The open handoff, if the owner has the browser: the panel needs the turn to give it back.
  async function openBrowserHandoff() {
    const thread = await activeThread(pool);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT u.id FROM turns u JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id
       WHERE u.owner_id=$1 AND u.thread_id=$2 AND th.archived_at IS NULL AND ${activeHandoffSql}
       ORDER BY u.created_at DESC LIMIT 1`,
      [ownerId, thread.id],
    );
    return rows[0] ? { turnId: rows[0].id } : null;
  }
  app.get('/api/browser', async () => ({
    currentBrowser: (await readCurrentBrowser()) ?? null,
    live: liveBrowserEnabled(),
    machine: machineIdentity(),
    handoff: await openBrowserHandoff(),
  }));
  /* The pages the current task's browser has open, for the panel's grid: the tab,
     its address with secrets redacted, and which one the browser is on. Read-only,
     and scoped to the owner's open thread by readCurrentBrowser. A machine that is
     not running has no pages, which the panel draws as "nothing open yet". */
  app.get('/api/browser/pages', async () => {
    const current = await readCurrentBrowser();
    if (!current || !dependencies.computer)
      return { browserId: current?.browserId ?? null, pages: [] };
    const pages = await dependencies.computer
      .tabs(current.browserId)
      .catch(() => [] as { tabId: string; url: string; active: boolean }[]);
    return { browserId: current.browserId, pages };
  });
  /* What the page said and where it said it, as it was recorded when the page was read. The
     window pins a claim to the row the record holds; a claim with no row gets no pin. */
  app.get('/api/browser/claims', async (request) => {
    const tabId = String((request.query as { tabId?: string } | undefined)?.tabId ?? '');
    if (!tabId) return { reading: null };
    const reading = await createBrowserClaims(pool, ownerId)
      .latest(tabId)
      .catch(() => undefined);
    return { reading: reading ?? null };
  });
  app.get('/api/browser/sessions', async () => ({
    sessions: await readBrowserSessions(),
    live: liveBrowserEnabled(),
    machine: machineIdentity(),
  }));
  async function credentialEntryOpen(threadId: string, sessionId: string) {
    const latest = await pool.query(
      "SELECT status,waiting_reason FROM turns WHERE owner_id=$1 AND thread_id=$2 AND session_id=$3 AND status<>'queued' ORDER BY created_at DESC,id DESC LIMIT 1",
      [ownerId, threadId, sessionId],
    );
    return latest.rows[0]?.status === 'waiting' && latest.rows[0].waiting_reason === 'credentials';
  }
  async function handoffBrowser(turnId: string) {
    const latest = await pool.query(
      `SELECT u.handoff_browser_id FROM turns u
       JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id
       WHERE u.owner_id=$1 AND u.id=$2 AND th.archived_at IS NULL AND ${activeHandoffSql}`,
      [ownerId, turnId],
    );
    return latest.rows[0]?.handoff_browser_id as string | undefined;
  }
  const handoffClosed = 'The browser opens here when Mute hands it to you.';
  const savableLogins = new Map<string, { origin: string; username: string; password: string }>();
  async function typedHandoffLogin(turnId: string) {
    const typedLogin = dependencies.computer?.typedLogin;
    if (!typedLogin) return undefined;
    const { rows } = await pool.query<{ browser: string; since: Date }>(
      `SELECT u.handoff_browser_id AS browser,u.finished_at AS since FROM turns u
       JOIN threads th ON th.id=u.thread_id AND th.owner_id=u.owner_id
       WHERE u.owner_id=$1 AND u.id=$2 AND th.archived_at IS NULL
       AND u.handoff_browser_id IS NOT NULL AND u.finished_at IS NOT NULL`,
      [ownerId, turnId],
    );
    return rows[0] ? typedLogin(rows[0].browser, rows[0].since.getTime()) : undefined;
  }
  async function readBrowserScreen(reply: FastifyReply, asked?: string) {
    const thread = await activeThread(pool);
    // A panel asks for its own session's picture. Anything the owner does not have work on falls
    // back to the browser the thread is on rather than being served.
    const browserId =
      asked && (await ownsBrowser(asked))
        ? asked
        : ((await readCurrentBrowser())?.browserId ?? thread.id);
    const blocked = () => credentialEntryOpen(thread.id, browserId);
    const paused = 'Browser observations are paused during credential entry.';
    if (await blocked()) return reply.code(423).send({ error: paused });
    let screen: Buffer | null | undefined;
    try {
      screen = await dependencies.computer?.screenshot(browserId);
    } catch (error) {
      const message =
        error instanceof BrowserActionError ? browserErrorMessage(error.code) : undefined;
      if (message && error instanceof BrowserActionError)
        return reply.code(409).send({ code: error.code, error: message });
      throw error;
    }
    const current = await activeThread(pool);
    if (current.id !== thread.id)
      return reply.code(409).send({ error: 'The browser session changed. Request a new view.' });
    if (await blocked()) return reply.code(423).send({ error: paused });
    if (!screen) return reply.code(404).send({ error: 'There is no browser screen yet.' });
    const screenStatus = dependencies.computer?.screenStatus(browserId);
    reply.header('X-Screen-State', screenStatus?.state ?? 'live');
    if (screenStatus?.capturedAt) reply.header('X-Screen-Captured-At', screenStatus.capturedAt);
    return reply.type('image/png').send(screen);
  }
  app.get('/api/browser/screen', (request, reply) =>
    readBrowserScreen(reply, (request.query as { browserId?: string } | undefined)?.browserId),
  );
  // The post-screenshot choice, recorded where the conversation can use it: the screen the owner
  // is looking at becomes an artifact in the open thread, and the frame attaches it to the next
  // message. Nothing is stored when there is no screen to take.
  app.post('/api/browser/screenshot', async (_request, reply) => {
    const thread = await activeThread(pool);
    const browserId = (await readCurrentBrowser())?.browserId;
    if (!browserId) return reply.code(404).send({ error: 'No machine is running this work.' });
    if (await credentialEntryOpen(thread.id, browserId))
      return reply
        .code(423)
        .send({ error: 'Browser observations are paused during credential entry.' });
    const bytes = await dependencies.computer?.screenshot(browserId);
    if (!bytes) return reply.code(404).send({ error: 'There is no screen to attach yet.' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const artifact = await artifacts.storeArtifact(
      bytes,
      `screen-${stamp}.png`,
      'image/png',
      thread.id,
    );
    return { artifactId: artifact.id, name: artifact.name, url: artifact.url };
  });
  registerBrowserLive(app, {
    computer: dependencies.computer,
    streams,
    owns: ownsBrowser,
    async current() {
      const thread = await activeThread(pool);
      return {
        threadId: thread.id,
        browserId: (await readCurrentBrowser())?.browserId ?? thread.id,
      };
    },
    blocked: credentialEntryOpen,
  });
  registerBrowserNeko(app, {
    async current() {
      const thread = await activeThread(pool);
      return {
        threadId: thread.id,
        browserId: (await readCurrentBrowser())?.browserId ?? thread.id,
      };
    },
    blocked: credentialEntryOpen,
  });
  app.get('/api/browser-handoff/stream', async (request, reply) => {
    const view = dependencies.computer?.view;
    if (!view) return reply.code(404).send({ error: 'The browser is unavailable.' });
    const { turnId, view: viewId } = z
      .object({ turnId: z.uuid(), view: z.string().min(1).max(120).optional() })
      .parse(request.query);
    const browserId = await handoffBrowser(turnId);
    if (!browserId) return reply.code(423).send({ error: handoffClosed });
    const controller = new AbortController();
    reply.raw.on('close', () => controller.abort());
    const open = () => view(browserId, controller.signal)[Symbol.asyncIterator]();
    let frames = open();
    let closed = false;
    let timedOut = false;
    const check = setInterval(
      () =>
        void handoffBrowser(turnId).then(
          (open) => {
            if (open === browserId) return;
            closed = true;
            controller.abort();
          },
          () => controller.abort(),
        ),
      1000,
    );
    async function firstFrame() {
      const opening = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 10_000);
      let abortOpening = () => {};
      try {
        return await Promise.race([
          new Promise<IteratorResult<BrowserViewFrame>>((resolve) => {
            abortOpening = () => resolve({ done: true, value: undefined });
            controller.signal.addEventListener('abort', abortOpening, { once: true });
            if (controller.signal.aborted) abortOpening();
          }),
          frames.next().catch(() => ({ done: true as const, value: undefined })),
        ]);
      } finally {
        clearTimeout(opening);
        controller.signal.removeEventListener('abort', abortOpening);
      }
    }
    try {
      let next = await firstFrame();
      if (closed) return reply.code(423).send({ error: handoffClosed });
      if (next.done)
        return reply.code(409).send({
          error: timedOut
            ? 'The browser view did not start. Try opening it again.'
            : "Mute's browser is not showing a page.",
        });
      if ((await handoffBrowser(turnId)) !== browserId)
        return reply.code(423).send({ error: handoffClosed });
      if (controller.signal.aborted) return;
      reply.hijack();
      streams.add(reply.raw);
      reply.raw.on('close', () => streams.delete(reply.raw));
      reply.raw.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Accel-Buffering': 'no',
      });
      while (!next.done && !controller.signal.aborted) {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(next.value.image.length);
        let acknowledge: Promise<void> | undefined;
        if (viewId) {
          acknowledge = new Promise<void>((resolve) => {
            const finish = () => {
              if (browserFrameAcks.get(viewId)?.acknowledge === finish)
                browserFrameAcks.delete(viewId);
              controller.signal.removeEventListener('abort', finish);
              resolve();
            };
            browserFrameAcks.set(viewId, {
              turnId,
              browserId,
              origin: next.value.origin,
              acknowledge: finish,
            });
            controller.signal.addEventListener('abort', finish, { once: true });
            if (controller.signal.aborted) finish();
          });
        }
        reply.raw.write(length);
        if (!reply.raw.write(next.value.image))
          await new Promise((resolve) => {
            reply.raw.once('drain', resolve);
            reply.raw.once('close', resolve);
          });
        await acknowledge;
        if (controller.signal.aborted) break;
        next = await frames.next();
        if (next.done && !controller.signal.aborted) {
          frames = open();
          next = await firstFrame();
        }
      }
    } catch (error) {
      if (!reply.raw.headersSent) throw error;
    } finally {
      clearInterval(check);
      controller.abort();
      void frames.return?.().catch(() => {});
      if (reply.raw.headersSent) reply.raw.end();
    }
  });
  app.post('/api/browser-handoff/frame-ack', async (request, reply) => {
    const { turnId, view } = z
      .object({ turnId: z.uuid(), view: z.string().min(1).max(120) })
      .strict()
      .parse(request.body);
    const pending = browserFrameAcks.get(view);
    if (!pending || pending.turnId !== turnId)
      return reply.code(409).send({ error: 'The browser frame is no longer waiting.' });
    if ((await handoffBrowser(turnId)) !== pending.browserId)
      return reply.code(423).send({ error: handoffClosed });
    pending.acknowledge();
    return { ok: true, ...(pending.origin ? { origin: pending.origin } : {}) };
  });
  app.post('/api/browser-handoff', async (request, reply) => {
    const body = z
      .object({ turnId: z.uuid(), inputs: browserHandoffInputs })
      .strict()
      .safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ error: 'Send pointer, wheel, key, text or copy input.' });
    const control = dependencies.computer?.control;
    if (!control) return reply.code(404).send({ error: 'The browser is unavailable.' });
    const browserId = await handoffBrowser(body.data.turnId);
    if (!browserId) return reply.code(423).send({ error: handoffClosed });
    try {
      let copiedText: string | undefined;
      for (const input of body.data.inputs) {
        if ((await handoffBrowser(body.data.turnId)) !== browserId)
          return reply.code(423).send({ error: handoffClosed });
        const result = await control(browserId, input);
        if (input.type === 'copy') copiedText = typeof result === 'string' ? result : undefined;
      }
      if ((await handoffBrowser(body.data.turnId)) !== browserId)
        return reply.code(423).send({ error: handoffClosed });
      return { ok: true, ...(copiedText === undefined ? {} : { copiedText }) };
    } catch (error) {
      const code = error instanceof BrowserActionError ? error.code : undefined;
      return reply.code(409).send({
        error:
          browserErrorMessage(code) ??
          'The browser did not finish that input. Check the page before trying again.',
      });
    }
  });
  app.post('/api/browser-handoff/done', async (request, reply) => {
    const body = z.object({ turnId: z.uuid() }).strict().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Choose a browser handoff.' });
    const typed = dependencies.saveLogin
      ? await typedHandoffLogin(body.data.turnId).catch(() => undefined)
      : undefined;
    const login =
      typed &&
      (new URL(typed.origin).protocol === 'https:' || loopbackHost(new URL(typed.origin).hostname))
        ? typed
        : undefined;
    if (!(await resumeAfterHandoff(body.data.turnId)))
      return reply.code(423).send({ error: handoffClosed });
    if (!login) return { ok: true };
    savableLogins.set(body.data.turnId, login);
    setTimeout(() => savableLogins.delete(body.data.turnId), 10 * 60_000).unref();
    return { ok: true, savableLogin: { host: new URL(login.origin).host } };
  });
  app.post('/api/browser-handoff/save-login', async (request, reply) => {
    const body = z.object({ turnId: z.uuid() }).strict().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Choose a browser handoff.' });
    if (!dependencies.saveLogin) return reply.code(404).send({ error: 'Vault is unavailable.' });
    const login = savableLogins.get(body.data.turnId);
    if (!login)
      return reply.code(409).send({
        error:
          'This login is no longer available to save. Sign in again and save it right after you return.',
      });
    try {
      await dependencies.saveLogin({
        origin: login.origin,
        label: new URL(login.origin).hostname.slice(0, 100),
        username: login.username,
        password: login.password,
      });
    } catch (error) {
      if (error instanceof VaultError)
        return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
    savableLogins.delete(body.data.turnId);
    return { ok: true };
  });
  app.post('/api/browser-handoff/navigate', async (request, reply) => {
    const body = z
      .object({ turnId: z.uuid(), action: z.enum(['back', 'reload']) })
      .strict()
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Choose back or reload.' });
    const act = dependencies.computer?.act;
    if (!act) return reply.code(404).send({ error: 'The browser is unavailable.' });
    const browserId = await handoffBrowser(body.data.turnId);
    if (!browserId) return reply.code(423).send({ error: handoffClosed });
    try {
      await act(browserId, { action: body.data.action });
    } catch (error) {
      const code = error instanceof BrowserActionError ? error.code : undefined;
      return reply
        .code(409)
        .send({ error: browserErrorMessage(code) ?? 'The page did not finish loading.' });
    }
    return { ok: true };
  });
  return app;
}
