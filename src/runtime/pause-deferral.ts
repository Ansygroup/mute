import type { Turn } from './turn.ts';

/*
 * Whether a pause may be held until the step that raised it ends.
 *
 * Deferral exists for one case: the pick-a-choice question. Its card is raised after the step that
 * sent it, so the owner reads the text before he is asked to choose. Every other reason means the
 * turn has stopped reaching outside itself and the batch must stop with it: an approval, a
 * credential or a browser handoff held back would let the rest of that step keep acting after the
 * owner was asked, which is worse than a wrong status. A caller that asks for a deferral on one of
 * those gets the pause committed at once instead.
 */
export function deferrablePause(reason: Parameters<Turn['pause']>[0]) {
  return reason === 'question';
}
