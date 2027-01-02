/**
 * The two engines the live translator calls, both through the free-tier chain the app
 * already runs.
 *
 * One line is one request: the gateway walks its own chain and stops at the first provider
 * that answers, so a translation never becomes a chain of retries inside the conversation.
 * The prompt asks for the translation and nothing else, because a model that explains a word
 * costs the listener the sentence they were waiting for.
 */

import type { TranslationRequest } from '../ports/translator.ts';
import type { TranslationEngineRun, TranslationEngines } from './translator.ts';

/** The path the free-tier gateway answers on. */
export const translationPath = '/v1/free-tier/chat/completions';

/**
 * Low enough that two runs of the same line read the same, high enough that the model does
 * not turn a colloquial sentence into a list of words.
 */
export const translationTemperature = 0.1;

/** A translated line is short; a reply that runs long is a model talking instead of translating. */
export const translationMaxTokens = 512;

const languageName = (tag: string): string => {
  const base = tag.trim().toLowerCase().split('-')[0];
  const names: Record<string, string> = {
    ar: 'Arabic',
    en: 'English',
    de: 'German',
    es: 'Spanish',
    fr: 'French',
    it: 'Italian',
    nl: 'Dutch',
    pt: 'Portuguese',
    ru: 'Russian',
    tr: 'Turkish',
    zh: 'Chinese',
    ja: 'Japanese',
    ko: 'Korean',
    hi: 'Hindi',
    ur: 'Urdu',
  };
  return names[base] ?? tag.trim();
};

/**
 * The instruction the model reads. It says what to do with a term it cannot translate,
 * because the alternative is a model that leaves the word out or explains it.
 */
export function translationPrompt(from: string, to: string, context?: readonly string[]): string {
  const lines = [
    `You translate one line of live speech from ${languageName(from)} into ${languageName(to)} and nothing else.`,
    'Reply with the translation only: no explanation, no preamble, no notes, no quotation marks.',
    'If a term has no clear equivalent, translate it literally and put the original term in parentheses right after it.',
    'Never add anything the speaker did not say.',
  ];
  const earlier = (context ?? [])
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-4);
  if (earlier.length)
    lines.push(
      `Earlier lines of this conversation, for names and terms only: ${earlier.join(' | ')}`,
    );
  return lines.join('\n');
}

export interface FreeTierTranslationOptions {
  /** The app's own origin, where the free-tier gateway listens. */
  origin: string;
  fetchFn?: typeof fetch;
  /** Ceiling for one reply, in tokens. */
  maxOutputTokens?: number;
  /** What the app's own access check needs on a request, since a self call is not exempt. */
  headers?: Record<string, string>;
}

/**
 * The free-tier chain is one call path for the whole app: the translator, and every other
 * one-shot line of text, go through the same gateway rather than each holding its own client.
 */
export function createFreeTierTranslationEngines(
  options: FreeTierTranslationOptions,
): TranslationEngines {
  const fetchFn = options.fetchFn ?? fetch;
  const maxOutputTokens = options.maxOutputTokens ?? translationMaxTokens;
  const endpoint = `${options.origin.replace(/\/$/, '')}${translationPath}`;

  const run: TranslationEngineRun = async (request: TranslationRequest, signal?: AbortSignal) => {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      signal,
      body: JSON.stringify({
        model: 'free-tier',
        stream: false,
        temperature: translationTemperature,
        max_tokens: maxOutputTokens,
        messages: [
          { role: 'system', content: translationPrompt(request.from, request.to, request.context) },
          { role: 'user', content: request.text },
        ],
      }),
    });
    if (!response.ok) throw new Error(`Translation failed (${response.status}).`);
    const body = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = (body.choices?.[0]?.message?.content ?? '').trim();
    if (!text) throw new Error('Translation came back empty.');
    return {
      text,
      model: body.model ?? 'free-tier',
      promptTokens: body.usage?.prompt_tokens,
      completionTokens: body.usage?.completion_tokens,
    };
  };

  // Arabic into another language reads well on the chat model and badly on the local one, so
  // `engineFor` sends it here. The reverse direction uses the same chain for now.
  // Temporary until a local translation model is in the app, and it does not hold the mode back.
  // Both slots are the chain, which translates any pair it is asked for, so the support answer is
  // stated here rather than left to the caller's default.
  return { local: run, chat: run, supportsLocal: () => true };
}
