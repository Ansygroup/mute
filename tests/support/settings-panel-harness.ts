/**
 * Driving the settings panel from a test.
 *
 * The panel reads its sections' data and draws their rows a tick after it mounts, so a harness that
 * asserts straight after one render reads a half-built page. This waits on the thing the assertion
 * needs - a row, a switch, a section's own markup - and never on a fixed number of ticks: a wait
 * that counts ticks passes on a fast machine and fails on a slow one, which is a flaky test wearing
 * a helper's clothes.
 */
export type PanelAct = (run: () => Promise<void>) => Promise<void>;

export async function waitFor(
  act: PanelAct,
  predicate: () => unknown,
  what = 'the expected state',
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) throw new Error('The panel never reached ' + what);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

/** The rail's section buttons, which only exist for the group that is open. */
export const panelItems = (root: ParentNode = document) =>
  [...root.querySelectorAll('.mute-settings-item')] as HTMLElement[];

/** Open a section by its label, opening its group first. Reaching it is a click, as it is for a person. */
export async function openSection(act: PanelAct, label: string): Promise<void> {
  const found = () => panelItems().find((item) => item.textContent?.trim().startsWith(label));
  for (const group of [
    ...document.querySelectorAll('.mute-settings-group-label'),
  ] as HTMLElement[]) {
    if (found()) break;
    await act(async () => {
      group.click();
    });
  }
  const item = found();
  if (!item) throw new Error('No settings section labelled ' + label);
  await act(async () => {
    item.click();
  });
}
