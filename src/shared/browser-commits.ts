/*
 * The browser steps that commit: the ones the browser tool reviews before it runs them, through its
 * own check and its own card. One list, two readers - the tool, which asks, and the risk floor, which
 * leaves those steps to the tool because it asks. Two copies of this list would be two answers to
 * "does this step need a card", and a step whose verdict depends on which layer looked at it is the
 * defect this list exists to prevent.
 */
export function commitsBrowserStep(step: { action: string; text?: string }): boolean {
  return (
    ['click', 'press', 'drag', 'accept_dialog', 'evaluate', 'select', 'check', 'uncheck'].includes(
      step.action,
    ) ||
    (step.action === 'type' && /[\r\n]/.test(step.text ?? ''))
  );
}
