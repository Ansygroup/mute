/*
 * The answer verifier: a check that a sentence is in the rows it claims to come from.
 *
 * It is a consistency checker, not a truth checker. It answers one question, "does this sentence
 * appear in the evidence it was given", and it never decides what the evidence should have been.
 * Measured 2026-12-24 on lettucedetect-v2-mmbert-base: 1.23 GB of weights, ~1.06 s for one check
 * against 226 tokens of evidence, and 46.5 s against 8,086 tokens, so the caller keeps the evidence
 * short. The sidecar runs on 127.0.0.1 and speaks JSON; nothing here imports a model.
 */
import type { VerifiedSpan } from '../shared/turn-gates.ts';

export type { VerifiedSpan };

export interface AnswerCheck {
  /** The rows the answer is held to, rendered the way the answer says them. */
  contexts: string[];
  /** What the turn was asked, when the caller knows it. */
  question?: string;
  /** The sentence about to be sent. */
  answer: string;
}

export interface AnswerVerifier {
  /** The spans of the answer that its own evidence does not support. */
  spans(check: AnswerCheck): Promise<VerifiedSpan[]>;
}
