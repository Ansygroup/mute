import { ContextLimitError, ModelRequestError, OutputLimitError } from '../ports/agent.ts';
import { spendingLimitReached } from './ledger.ts';
import { recordSkillRun, type SkillRun, type SkillSource } from './skill-runs.ts';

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

type Loaded = { source: SkillSource; startedAt: number };

export function createSkillOutcomes(
  record: (name: string, succeeded: boolean) => unknown,
  onRun: (run: SkillRun) => unknown = (run) => recordSkillRun(run),
  now: () => number = () => Date.now(),
) {
  const used = new Map<string, Map<string, Loaded>>();
  // The turn's loaded guides are taken once: a second end for the same turn writes nothing.
  function take(turnId: string) {
    const loaded = used.get(turnId);
    used.delete(turnId);
    return loaded;
  }
  function emit(loaded: Map<string, Loaded>, succeeded: boolean) {
    const finishedAt = now();
    for (const [name, { source, startedAt }] of loaded)
      void onRun({ name, source, succeeded, durationMs: finishedAt - startedAt });
  }
  return {
    use(turnId: string, name: string, source: SkillSource = 'learned') {
      let loaded = used.get(turnId);
      if (!loaded) {
        loaded = new Map();
        used.set(turnId, loaded);
      }
      // The first load of a guide in a turn is when its run started.
      if (!loaded.has(name)) loaded.set(name, { source, startedAt: now() });
    },
    succeeded(turnId: string) {
      const loaded = take(turnId);
      if (!loaded?.size) return;
      for (const name of loaded.keys()) void record(name, true);
      emit(loaded, true);
    },
    failed(turnId: string, error: unknown, aborted?: boolean) {
      const loaded = take(turnId);
      if (!loaded?.size) return;
      if (transientFailure(error, aborted)) return;
      for (const name of loaded.keys()) void record(name, false);
      emit(loaded, false);
    },
  };
}
