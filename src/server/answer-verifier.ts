import type { AnswerCheck, AnswerVerifier, VerifiedSpan } from '../ports/answer-verifier.ts';

/*
 * The sidecar's shape, worked out before the client was written: LettuceDetect ships a FastAPI
 * server whose POST /v1/lettucedetect/spans takes {contexts, question, answer} and returns spans
 * with start, end, text and score. It is a utility process on the loopback address, the same shape
 * the engine already runs in, so the TypeScript core carries no Python and no model weights.
 */
export const spansPath = '/v1/lettucedetect/spans';

function span(value: unknown): VerifiedSpan | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.text !== 'string' || typeof row.score !== 'number') return undefined;
  return {
    start: typeof row.start === 'number' ? row.start : 0,
    end: typeof row.end === 'number' ? row.end : 0,
    text: row.text,
    score: row.score,
  };
}

export function createHttpAnswerVerifier(options: {
  url: string;
  timeoutMs?: number;
}): AnswerVerifier {
  const url = options.url.replace(/\/+$/, '') + spansPath;
  const timeoutMs = options.timeoutMs ?? 20_000;
  return {
    async spans(check: AnswerCheck): Promise<VerifiedSpan[]> {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contexts: check.contexts,
          question: check.question ?? '',
          answer: check.answer,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await response.text();
      if (!response.ok)
        throw new Error(`The answer verifier answered ${response.status}: ${body.slice(0, 300)}`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new Error('The answer verifier did not answer with JSON.');
      }
      const rows = (parsed as { spans?: unknown }).spans;
      if (!Array.isArray(rows)) throw new Error('The answer verifier answered without spans.');
      return rows.map(span).filter((row): row is VerifiedSpan => row !== undefined);
    },
  };
}
