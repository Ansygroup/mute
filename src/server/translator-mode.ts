/**
 * The stored setting for the live translator mode.
 *
 * The owner turns the mode on before a call and picks the two languages, so a wrong value has to be
 * refused at the moment it is saved instead of showing up mid-conversation as a mode that translates
 * nothing. The read side never throws: a stored state that no longer makes sense reads as off, with
 * the languages it still carries, so a call can start rather than fail.
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

export interface TranslatorMode {
  enabled: boolean;
  /** Language the owner speaks and hears. */
  ownerLanguage: string;
  /** Language the client speaks and hears. */
  clientLanguage: string;
}

export type TranslatorModeInput = TranslatorMode;

export type TranslatorModeWrite = { ok: true; state: string } | { ok: false; reason: string };

/** The pair a fresh install starts with, which is the pair the owner actually uses. */
export const translatorModeDefaults: TranslatorMode = {
  enabled: false,
  ownerLanguage: 'ar',
  clientLanguage: 'en',
};

const tag = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

const isTag = (value: string) => tag.test(value.trim());

/** The language without its region, so `en` and `en-US` count as the same language. */
const base = (value: string) => value.trim().toLowerCase().split('-')[0];

export function writeTranslatorMode(input: TranslatorModeInput): TranslatorModeWrite {
  const mode: TranslatorMode = {
    enabled: input.enabled === true,
    ownerLanguage: String(input.ownerLanguage ?? '').trim(),
    clientLanguage: String(input.clientLanguage ?? '').trim(),
  };
  // Turning the mode off is always allowed: the languages stay for the next call.
  if (!mode.enabled) return { ok: true, state: JSON.stringify(mode) };
  for (const [side, value] of [
    ['owner', mode.ownerLanguage],
    ['client', mode.clientLanguage],
  ] as const) {
    if (!isTag(value)) {
      return {
        ok: false,
        reason: `the ${side} language has to be a language tag such as ar-EG or en, not "${value}"`,
      };
    }
  }
  if (base(mode.ownerLanguage) === base(mode.clientLanguage)) {
    return {
      ok: false,
      reason: 'the two sides are the same language, so there would be nothing to translate',
    };
  }
  return { ok: true, state: JSON.stringify(mode) };
}

export function readTranslatorMode(stored?: string | null): TranslatorMode {
  if (!stored) return { ...translatorModeDefaults };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return { ...translatorModeDefaults };
  }
  if (typeof parsed !== 'object' || parsed === null) return { ...translatorModeDefaults };
  const record = parsed as Record<string, unknown>;
  const ownerLanguage =
    typeof record.ownerLanguage === 'string' && isTag(record.ownerLanguage)
      ? record.ownerLanguage.trim()
      : translatorModeDefaults.ownerLanguage;
  const clientLanguage =
    typeof record.clientLanguage === 'string' && isTag(record.clientLanguage)
      ? record.clientLanguage.trim()
      : translatorModeDefaults.clientLanguage;
  const wanted = record.enabled === true;
  const usable =
    isTag(ownerLanguage) && isTag(clientLanguage) && base(ownerLanguage) !== base(clientLanguage);
  return { enabled: wanted && usable, ownerLanguage, clientLanguage };
}

/** The one row a store needs, so the mode can be tested without a database. */
export type TranslatorModeQuery = (
  text: string,
  values?: unknown[],
) => Promise<{ rows: Array<Record<string, unknown>> }>;

const saved = z
  .object({ enabled: z.boolean(), ownerLanguage: z.string(), clientLanguage: z.string() })
  .strict();

/**
 * The stored mode, read and written in one place.
 *
 * The route and any future caller go through here, so the rule that a mode with the same language
 * on both sides is never stored lives in one function instead of being repeated by each caller.
 */
export interface TranslatorModeOptions {
  /** The on-device model's state, so a first download is visible instead of a slow first line. */
  model?: () => unknown;
  /** Starts that download when the owner turns the mode on, not when the first line arrives. */
  warm?: () => Promise<void>;
}

export function createTranslatorMode(
  database: TranslatorModeQuery,
  ownerId: string,
  options: TranslatorModeOptions = {},
) {
  async function read(): Promise<TranslatorMode> {
    const { rows } = await database('SELECT translator_mode FROM preferences WHERE owner_id=$1', [
      ownerId,
    ]);
    const stored = rows[0]?.translator_mode;
    return readTranslatorMode(typeof stored === 'string' ? stored : null);
  }

  async function save(input: unknown): Promise<TranslatorModeWrite> {
    const parsed = saved.safeParse(input);
    if (!parsed.success)
      return { ok: false, reason: 'send enabled, ownerLanguage and clientLanguage' };
    const write = writeTranslatorMode(parsed.data);
    if (!write.ok) return write;
    await database(
      `INSERT INTO preferences(owner_id,translator_mode) VALUES($1,$2)
       ON CONFLICT(owner_id) DO UPDATE SET translator_mode=EXCLUDED.translator_mode`,
      [ownerId, write.state],
    );
    if (parsed.data.enabled) void options.warm?.().catch(() => {});
    return write;
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/translator-mode', async (_request, reply) => {
      reply.header('cache-control', 'no-store');
      return { mode: await read() };
    });
    if (options.model) {
      app.get('/api/translator-model', async (_request, reply) => {
        reply.header('cache-control', 'no-store');
        return { model: options.model?.() };
      });
    }
    app.patch('/api/translator-mode', async (request, reply) => {
      const written = await save(request.body);
      if (!written.ok)
        return reply.code(400).send({ error: `The mode was not saved: ${written.reason}.` });
      reply.header('cache-control', 'no-store');
      return { mode: await read() };
    });
  }

  return { read, save, registerRoutes };
}
