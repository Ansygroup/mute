import { ContextLimitError, ModelRequestError, OutputLimitError } from '../ports/agent.ts';
import { spendingLimitReached } from './ledger.ts';

// A failure caused by the model service, a limit or the owner stopping the turn says nothing
// About the skill, so only the other failures count against it.
export function transientFailure(error: unknown, aborted?: boolean) {
  return Boolean(
    aborted ||
    error instanceof ModelRequestError ||
    error instanceof ContextLimitError ||
    error instanceof OutputLimitError ||
    (error instanceof Error &&
      (error.name === 'AbortError' || error.message === spendingLimitReached)),
  );
}

export function createSkillOutcomes(record: (name: string, succeeded: boolean) => unknown) {
  const used = new Map<string, Set<string>>();
  return {
    use(turnId: string, name: string) {
      let names = used.get(turnId);
      if (!names) {
        names = new Set();
        used.set(turnId, names);
      }
      names.add(name);
    },
    succeeded(turnId: string) {
      const names = used.get(turnId);
      used.delete(turnId);
      for (const name of names ?? []) void record(name, true);
    },
    failed(turnId: string, error: unknown, aborted?: boolean) {
      const names = used.get(turnId);
      used.delete(turnId);
      if (!transientFailure(error, aborted))
        for (const name of names ?? []) void record(name, false);
    },
  };
}
