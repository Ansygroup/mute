import type { Presentation } from '../shared/presentation.ts';
import type { AnswerChoices } from '../shared/answer-choices.ts';
import type { RuntimeContext } from '../ports/agent.ts';
import type { Computer } from '../ports/computer.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { OutputEvidence } from '../shared/output-rules.ts';
import type { Claim } from '../shared/corrections.ts';
import type { PartsPlan } from '../shared/parts-plan.ts';
import type { PartsRun } from './parts.ts';

export interface ReplyDelivery {
  delivered: boolean;
  presentation: 'none' | 'original';
}

export interface Turn {
  context: RuntimeContext;
  computer: Computer;
  execution: ExecutionScope;
  reply(
    text: string,
    id?: string,
    replyToMessageId?: string,
    presentation?: Presentation,
    handoff?: boolean,
    partial?: boolean,
  ): Promise<ReplyDelivery>;
  pause(
    reason: 'question' | 'approval' | 'credentials' | 'browser',
    message?: string,
    answerChoices?: AnswerChoices,
    options?: { deferred?: boolean; answered?: boolean; replyToMessageId?: string },
  ): Promise<boolean>;
  checkInCost?(): { spent: string; plan: string } | undefined;
  confirm(result: unknown): Promise<unknown>;
  /*
   * What this turn actually produced: one entry per tool call that returned. A message that claims
   * something is finished is held to this list, so "done" needs a result behind it.
   */
  evidence?(): OutputEvidence[];
  /*
   * The reply gate for this thread: a repeated shape or a finished claim with nothing recorded is
   * refused before the message leaves, and the refusal is what the model gets to answer.
   */
  checkReply?(text: string): string;
  /* Claims this thread already made, so a superseded one cannot be repeated without a correction. */
  claims?(): Claim[];
  visited(browserId: string, url: string): void;
  delegate?(title: string, instruction: string): Promise<string>;
  /*
   * One task run as several parts at the same time, then one merge agent over all of them. The plan
   * is the split; this owns the order, the shared context and the single result.
   */
  parts?(plan: PartsPlan): Promise<PartsRun>;
}
