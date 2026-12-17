import {
  InMemoryCredentialStore,
  getSupportedThinkingLevels,
  isRetryableAssistantError,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { retryAssistantCall } from '@earendil-works/pi-ai/utils/retry';
import { createPiModelRuntime, finalizeProviderBodies } from './models.ts';
import { failedBeforeAnswer } from './fallback.ts';
import type { ModelAccess } from '../../ports/models.ts';
import { lightestEffort, modelPricingSignature } from '../../shared/models.ts';
import type { MemoryCurator } from '../../ports/memory-curator.ts';
import { agentModels, memoryModels } from '../../shared/model-defaults.ts';
import { piUsageMetrics } from './usage.ts';
import { capturePiModelCall, piModelTrace } from './traces.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import type { ModelTraces } from '../../ports/traces.ts';

const untraced = new Set([
  'access',
  'attention',
  'reflect',
  'remember',
  'recall',
  'review',
  'style',
  'skill',
  'ideas',
  'classify',
  'check',
]);

const longCache = 55 * 60_000;
const recentInstructions = new Map<string, number>();

function keepInstructions(key: string) {
  const now = Date.now();
  const last = recentInstructions.get(key);
  recentInstructions.set(key, now);
  if (recentInstructions.size > 200)
    for (const [entry, at] of recentInstructions)
      if (now - at >= longCache) recentInstructions.delete(entry);
  return last !== undefined && now - last < longCache;
}

function uncachedInput(payload: unknown) {
  const request = payload as {
    messages?: Array<{ content?: unknown }>;
  } | null;
  if (!Array.isArray(request?.messages)) return undefined;
  return {
    ...request,
    messages: request.messages.map((message) =>
      Array.isArray(message.content)
        ? {
            ...message,
            content: message.content.map((block: Record<string, unknown>) => {
              const { cache_control: _, ...rest } = block;
              return rest;
            }),
          }
        : message,
    ),
  };
}

function json(text: string) {
  const parse = (body: string) => {
    const start = body.indexOf('{');
    try {
      return start < 0 ? null : JSON.parse(body.slice(start, body.lastIndexOf('}') + 1));
    } catch {
      return null;
    }
  };
  return parse(text) ?? parse(/```(?:json)?\s*([\s\S]*)```/.exec(text)?.[1] ?? '');
}

/** A refusal that waiting cannot lift: 429 and the rate-limit wording providers use for it.
 *  That attempt is final. A 502, a 503 and a dropped connection keep the retry they had
 *  before, because a server that is briefly down does answer on the next try. */
function transientFailure(reply: AssistantMessage): boolean {
  const said = reply.errorMessage ?? '';
  if (/\bHTTP\s+429\b/.test(said)) return false;
  if (/rate[ _-]?limit|too many requests/i.test(said)) return false;
  return isRetryableAssistantError(reply);
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300);

/** The models one memory call may use, in order: the memory model first, then the agent
 *  model of the same provider. A model the caller chose is used alone. */
export function memoryModelCandidates(provider: string, model?: string): string[] {
  if (model) return [model];
  const ids = [
    memoryModels[provider as keyof typeof memoryModels],
    agentModels[provider as keyof typeof agentModels],
  ];
  return ids
    .flatMap((id) => (id ? [id] : []))
    .filter((id, index, all) => all.indexOf(id) === index);
}

/** A provider that just refused is not tried again before a provider that has not: the first
 *  candidate keeps its place, then every other provider, then the rest of the first provider. */
export function providerOrder(accessList: ModelAccess[]): ModelAccess[] {
  const [first, ...rest] = accessList;
  if (!first) return accessList;
  return [
    first,
    ...rest.filter((access) => access.provider !== first.provider),
    ...rest.filter((access) => access.provider === first.provider),
  ];
}

/** A provider refusing the call: 429, 502 or 503, or the wording providers use for it. */
export function refusedByProvider(error: unknown): boolean {
  const status = (error as { providerStatus?: number }).providerStatus;
  if (status === 429 || status === 502 || status === 503) return true;
  return /\bHTTP\s+(?:429|50[23])\b|high demand|overloaded|temporarily unavailable|service unavailable|rate[ _-]?limit|too many requests/i.test(
    String((error as Error)?.message ?? error),
  );
}

/** Wait out the retry backoff. Stop during the wait ends it: the answer is then the first
 *  failure, not a second call. Always resolves, so the curator promise always settles. */
function pause(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createPiMemoryCurator(options: {
  provider: string;
  resolve?: () => Promise<ModelAccess | ModelAccess[] | undefined>;
  retry?: boolean;
  configured?: () => boolean;
  model?: string;
  lightest?: boolean;
  apiKey?: string;
  runtime?: ModelRuntime;
  traces?: ModelTraces;
  estimateAnthropicRequestUsd?: (model: Model<Api>, body: RequestInit['body']) => number | null;
}): MemoryCurator {
  let loaded: ReturnType<typeof load> | undefined;
  async function load(automatic: boolean, resolved: ModelAccess | ModelAccess[] | undefined) {
    const access = [resolved ?? []].flat()[0];
    if (options.resolve && !access) throw new Error('The selected model is unavailable.');
    if (access)
      await access.prepareRequest?.(
        access.textModel?.definition.choice.id ?? access.definition.choice.id,
        automatic,
      );
    if (access)
      return {
        ...(await createPiModelRuntime(access, { automatic })),
        effort: access.effort,
        hasTextCompanion: Boolean(access.textModel),
        subscription: access.method === 'subscription',
      };
    const runtime =
      options.runtime ??
      (await ModelRuntime.create({
        credentials: new InMemoryCredentialStore(),
        modelsPath: null,
        refreshOnCreate: false,
        allowModelNetwork: false,
      }));
    // This road builds its own runtime when no access is resolved, so it has to be finalized
    // Here: a runtime that skips it sends an empty tools array, and the provider refuses that
    // Shape with a 400 that names a model instead of the field.
    finalizeProviderBodies(runtime);
    await runtime.setRuntimeApiKey(options.provider, options.apiKey!);
    const model = (
      options.model
        ? [options.model]
        : [
            memoryModels[options.provider as keyof typeof memoryModels],
            agentModels[options.provider as keyof typeof agentModels],
          ]
    ).flatMap((id) => (id ? (runtime.getModel(options.provider, id) ?? []) : []))[0];
    if (!model) throw new Error('The memory model is not present in the installed Pi catalog.');
    return {
      runtime,
      model,
      effort: options.lightest ? lightestEffort(getSupportedThinkingLevels(model)) : undefined,
      hasTextCompanion: false,
      subscription: false,
      requestFacts: undefined,
    };
  }
  return {
    get id() {
      return options.provider;
    },
    get configured() {
      return options.configured?.() ?? Boolean(options.apiKey);
    },
    async curate(
      { task, instructions, input, responseSchema, images, automatic = true },
      signal,
      report,
    ) {
      signal?.throwIfAborted();
      const candidates = await options.resolve?.();
      const accessList = providerOrder([candidates ?? []].flat() as ModelAccess[]);
      if (accessList.length > 1) {
        let failedAccess: string | undefined;
        for (const [index, access] of accessList.entries()) {
          const last = index === accessList.length - 1;
          try {
            const answer = await createPiMemoryCurator({
              ...options,
              resolve: async () => access,
              retry: last,
            }).curate(
              { task, instructions, input, responseSchema, images, automatic },
              signal,
              report,
            );
            if (failedAccess)
              console.warn(
                `[memory-model] ${access.provider}/${access.definition.choice.id} answered the ${task} call after ${failedAccess} refused it`,
              );
            return answer;
          } catch (error) {
            if (last || signal?.aborted || (error as { movesOn?: boolean }).movesOn === false)
              throw error;
            failedAccess = `${access.provider}/${access.definition.choice.id}`;
          }
        }
      }
      const access = accessList[0];
      const models = memoryModelCandidates(options.provider, options.model);
      if (!access && models.length > 1) {
        let failed: string | undefined;
        for (const [index, id] of models.entries()) {
          try {
            const answer = await createPiMemoryCurator({
              ...options,
              model: id,
              retry: false,
            }).curate(
              { task, instructions, input, responseSchema, images, automatic },
              signal,
              report,
            );
            if (failed)
              console.warn(
                `[memory-model] ${options.provider}/${id} answered the ${task} call after ${failed} refused it`,
              );
            return answer;
          } catch (error) {
            if (!refusedByProvider(error) || signal?.aborted) throw error;
            failed = `${options.provider}/${id}`;
            if (index === models.length - 1) throw error;
          }
        }
      }
      const traceTurnId = crypto.randomUUID();
      const bounded = task === 'classify' || task === 'attention' || task === 'activity';
      const turnBound =
        signal !== undefined && ['review', 'access', 'skill', 'remember'].includes(task);
      if (options.resolve) loaded = undefined;
      loaded ??= load(automatic, candidates).catch((error) => {
        loaded = undefined;
        throw error;
      });
      const { runtime, model, effort, hasTextCompanion, subscription, requestFacts } = await loaded;
      const sessionId = ['opencode', 'opencode-go'].includes(model.provider)
        ? crypto.randomUUID()
        : undefined;
      let attempt = 0;
      const complete = async (overrideEffort?: typeof effort) => {
        attempt++;
        const activeEffort = overrideEffort ?? effort;
        const context: Context = {
          systemPrompt: instructions,
          messages: [
            {
              role: 'user',
              content:
                task === 'vision'
                  ? [{ type: 'text', text: JSON.stringify(input) }, ...(images ?? [])]
                  : JSON.stringify(input),
              timestamp: Date.now(),
            },
          ],
        };
        const startedAt = new Date().toISOString();
        const started = performance.now();
        let reply: AssistantMessage | undefined;
        const estimate = options.estimateAnthropicRequestUsd;
        const dispatched: RequestInit['body'][] | undefined =
          estimate &&
          requestFacts &&
          !subscription &&
          task !== 'vision' &&
          model.provider === 'anthropic' &&
          model.api === 'anthropic-messages'
            ? []
            : undefined;
        try {
          reply = await runtime.completeSimple(model, context, {
            ...(dispatched
              ? {
                  fetch: (url: string | URL | Request, init?: RequestInit) => {
                    if (!init?.signal?.aborted) dispatched.push(init?.body);
                    return fetch(url, init);
                  },
                }
              : {}),
            ...(model.api === 'anthropic-messages'
              ? {
                  onPayload: uncachedInput,
                  ...(keepInstructions(`${model.provider}:${model.id}:${instructions}`)
                    ? { cacheRetention: 'long' as const }
                    : {}),
                }
              : {}),
            ...(responseSchema
              ? {
                  onPayload: (payload: unknown, target: Model<Api>) => {
                    if (target.api === 'anthropic-messages') return uncachedInput(payload);
                    if (
                      target.provider !== 'openai' ||
                      target.api !== 'openai-responses' ||
                      !/^gpt-(?:5|6)(?:[.-]|$)/.test(target.id)
                    )
                      return undefined;
                    const body = payload as { text?: Record<string, unknown> };
                    return {
                      ...body,
                      text: {
                        ...body.text,
                        format: {
                          type: 'json_schema',
                          name: 'response',
                          strict: true,
                          schema: responseSchema,
                        },
                      },
                    };
                  },
                }
              : {}),
            signal: turnBound
              ? signal
              : AbortSignal.any([
                  AbortSignal.timeout(bounded ? 10_000 : 45_000),
                  ...(signal ? [signal] : []),
                ]),
            maxTokens: bounded ? 512 : task === 'ideas' ? 2048 : 8192,
            ...(sessionId ? { sessionId } : {}),
            ...(bounded ? { maxRetries: 0, timeoutMs: 10_000 } : {}),
            reasoning: activeEffort === 'off' ? undefined : activeEffort,
          });
        } finally {
          const metrics = piUsageMetrics(reply?.usage);
          const target = reply && (runtime.getModel(reply.provider, reply.model) ?? model);
          const status: ProviderUsageEvent['status'] =
            reply?.stopReason === 'aborted' || (!reply && signal?.aborted)
              ? 'cancelled'
              : !reply || reply.stopReason === 'error'
                ? 'failed'
                : 'succeeded';
          let budgetEstimateUsd: number | null | undefined;
          if (status === 'cancelled' && dispatched && estimate) {
            budgetEstimateUsd = 0;
            for (const body of dispatched) {
              const cost = estimate(model, body);
              if (cost === null) {
                budgetEstimateUsd = null;
                break;
              }
              budgetEstimateUsd += cost;
            }
          }
          const usage = {
            id: crypto.randomUUID(),
            attempt,
            provider: reply?.provider ?? model.provider,
            model: reply?.model ?? model.id,
            durationMs: performance.now() - started,
            ...metrics,
            pricingSignature: modelPricingSignature(target?.cost, target?.api),
            status,
            costUsd: subscription ? null : (metrics.costUsd ?? null),
            ...(subscription ? { estimateUsd: metrics.costUsd ?? null } : {}),
            pricing: subscription ? ('unavailable' as const) : (metrics.pricing ?? 'unavailable'),
            ...(budgetEstimateUsd === undefined ? {} : { budgetEstimateUsd }),
          };
          report?.(usage);
        }
        const target = runtime.getModel(reply.provider, reply.model) ?? model;
        const call = {
          model: target,
          context,
          message: reply,
          startedAt,
          request: requestFacts?.(reply),
        };
        if (!untraced.has(task) && options.traces?.active())
          options.traces.record(
            piModelTrace(call, {
              source: 'curator',
              task,
              session_id: traceTurnId,
              turn_id: traceTurnId,
            }),
          );
        capturePiModelCall(options.traces, call, { source: 'curator', task });
        return reply;
      };
      // A provider that answers 502, 503 or 429 is refusing, not stalling. Measured on
      // 2026-12-07. Repeating that call bought three 20-second waits and a failed write.
      // One attempt, one warning line, and the turn fallback moves on.
      const mayRetry = options.retry !== false && task !== 'vision' && task !== 'ideas' && !bounded;
      const retryOptions = { enabled: false, maxRetries: 0, baseDelayMs: 250 };
      let reply = await retryAssistantCall(() => complete(), retryOptions, signal);
      if (mayRetry && reply.stopReason === 'error' && transientFailure(reply) && !signal?.aborted)
        if (await pause(250, signal))
          reply = await retryAssistantCall(() => complete(), retryOptions, signal);
      let retriedAfterLength = false;
      if (
        reply.stopReason === 'length' &&
        task === 'review' &&
        !hasTextCompanion &&
        !signal?.aborted
      ) {
        const lighter = lightestEffort(getSupportedThinkingLevels(model));
        if (lighter !== effort) {
          retriedAfterLength = true;
          reply = await retryAssistantCall(() => complete(lighter), retryOptions, signal);
        }
      }
      if (
        reply.stopReason === 'error' ||
        reply.stopReason === 'aborted' ||
        reply.stopReason === 'length'
      ) {
        const label =
          task === 'vision'
            ? 'The image model is unavailable.'
            : task === 'classify' || task === 'attention' || task === 'activity'
              ? 'The classification model is unavailable.'
              : task === 'review' || task === 'access'
                ? 'The action review model is unavailable.'
                : task === 'check'
                  ? 'The selected model is unavailable.'
                  : 'The memory model is unavailable.';
        if (reply.stopReason === 'error')
          console.warn(
            `[memory-model] ${options.provider}/${model.id} refused the ${task} call: ${oneLine(
              reply.errorMessage ?? 'no reason',
            )}`,
          );
        const retryNote = retriedAfterLength
          ? ' Retried at lightest reasoning effort after stopping at the token limit.'
          : '';
        const detail =
          reply.stopReason === 'error' && reply.errorMessage
            ? `${retryNote} The provider said: ${reply.errorMessage.trim().slice(0, 300)}`
            : reply.stopReason === 'length'
              ? `${retryNote} The reply stopped at the token limit.`
              : retryNote;
        const status = [...(reply.errorMessage ?? '').matchAll(/\(HTTP (\d{3})\)/g)].at(-1)?.[1];
        throw Object.assign(
          new Error(`${label} Task: ${task}. Model: ${model.provider}/${model.id}.${detail}`),
          { movesOn: failedBeforeAnswer(reply, requestFacts?.(reply)?.requestPhase) },
          status
            ? {
                providerStatus: Number(status),
                providerRetryable: isRetryableAssistantError(reply),
              }
            : {},
        );
      }
      return json(
        reply.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
      );
    },
  };
}
