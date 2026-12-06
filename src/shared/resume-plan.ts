export type StepKind = 'read' | 'write' | 'send' | 'pay' | 'publish';

export interface PlannedStep {
  id: string;
  kind: StepKind;
  done: boolean;
}

export interface ResumePlan {
  nextStepId: string | null;
  needsApproval: string[];
}

const externalKinds: ReadonlySet<StepKind> = new Set<StepKind>(['send', 'pay', 'publish']);

export function isExternal(kind: StepKind): boolean {
  return externalKinds.has(kind);
}

export function resumePlan(steps: PlannedStep[]): ResumePlan {
  const pending = steps.filter((step) => !step.done);
  return {
    nextStepId: pending[0]?.id ?? null,
    needsApproval: pending.filter((step) => isExternal(step.kind)).map((step) => step.id),
  };
}
