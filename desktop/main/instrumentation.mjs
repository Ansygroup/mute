/*
 * Ready-path instrumentation.
 *
 * The app writes startup.log, and until now the region that blocks the main process between
 * `Local runtime prepared.` and the first browser step had no line of any kind in it - 125 seconds
 * on the 31 December run, 55.4 of them blocks, with nothing to say which call held the loop.
 *
 * Two rules make these marks worth reading:
 *
 * They are written synchronously by the caller (`writeDiagnosticSync` in the main process), because
 * a writer that chains on a promise lands after the block or never - and the one thing a block
 * cannot hide is a line written before it.
 *
 * Every mark is written before the call it names, never after. A call that never returns then
 * leaves a `begin` with no `end`, which names it as precisely as a pair does.
 */

/** One mark writer per region, so every `ms=` in a region measures from the same instant. */
export function createStepper(mark, origin = Date.now()) {
  return (name, edge, detail) =>
    mark?.(`step=${name} edge=${edge}${detail ? ` ${detail}` : ''} ms=${Date.now() - origin}`);
}

/**
 * Wrap `ipcMain.handle` so every renderer request records when it arrived and when it was served.
 *
 * The freeze ate a click on the 31 December run: the walk pressed while the loop was blocked, and
 * that could only be inferred from two timestamps in different logs. The channel is the whole of
 * what is recorded - a payload is the person's data, and the question here is timing, not content.
 *
 * The wrapper is applied before the handlers are registered, so a channel added later is covered
 * without anyone remembering to mark it.
 */
export function wrapIpcHandle(ipcMain, mark) {
  const handle = ipcMain.handle.bind(ipcMain);
  const step = createStepper(mark);
  ipcMain.handle = (channel, listener) =>
    handle(channel, async (event, ...args) => {
      step('input', 'arrived', `channel=${channel}`);
      try {
        const value = await listener(event, ...args);
        step('input', 'served', `channel=${channel}`);
        return value;
      } catch (error) {
        step('input', 'error', `channel=${channel}`);
        throw error;
      }
    });
  return () => {
    ipcMain.handle = handle;
  };
}
