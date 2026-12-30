export function startupErrorDetails(error, seen = new Set()) {
  if (!error || seen.has(error)) return '';
  seen.add(error);
  return [
    error.code,
    error.stack || error.message,
    error.details,
    startupErrorDetails(error.cause, seen),
    ...(Array.isArray(error.errors)
      ? error.errors.map((cause) => startupErrorDetails(cause, seen))
      : []),
  ]
    .filter(Boolean)
    .join('\n');
}

export function createDesktopLifecycle({
  openDatabase,
  prepareRuntime,
  stopRuntime,
  validateStart,
  startEngine,
  stopEngine,
  onRuntimeStatus,
  onRuntime,
}) {
  let database;
  let opened;
  let runtime;
  let warming;
  let serving;
  let installing;
  let closing;
  let closed = false;
  let failure;
  let cleanupRequired = false;
  let movedWaiters = [];
  let choose;
  const chosen = new Promise((resolve) => {
    choose = resolve;
  });
  const controllers = new Set();

  function checkOpen(signal) {
    if (closed || signal?.aborted) throw new Error('Mute is closing.');
  }

  function controlled() {
    const controller = new AbortController();
    controllers.add(controller);
    return controller;
  }

  function aborted(signal) {
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(new Error('Mute is closing.')), { once: true }),
    );
  }

  function report(value) {
    if (closed) return;
    onRuntimeStatus({
      phase: 'preparing',
      stage: 'computer',
      progress: undefined,
      secondsLeft: undefined,
      needsRuntimeArchive: false,
      needsWsl: false,
      needsKvm: false,
      needsStorage: false,
      ...value,
    });
  }

  function runtimeFailure(error) {
    failure = error;
    report({
      phase: 'error',
      message: error.message,
      details: startupErrorDetails(error),
      failure: error,
      needsRuntimeArchive: error.code === 'RUNTIME_ARCHIVE_REQUIRED',
      needsWsl: error.code === 'MUTE_WSL_REQUIRED',
      needsKvm: error.code === 'MUTE_KVM_UNAVAILABLE',
      needsStorage: error.code === 'MUTE_COMPUTER_STORAGE_FULL',
    });
    if (!closed) onRuntime?.({ error });
  }

  function storage(signal) {
    database ??= openDatabase({ signal }).then(
      (value) => (opened = value),
      (error) => {
        database = undefined;
        throw error;
      },
    );
    return database;
  }

  function moved() {
    for (const resolve of movedWaiters.splice(0)) resolve();
  }

  /*
   * The service only. The setup window asks for warmup before the chat window exists, and the
   * computer used to start here and compete with the window it was preparing for (issue 1608).
   * Nothing prepares it at launch any more: a turn or an opened window asks for it through
   * `prepareComputer`, and `desktop/main/startup-gate.mjs` decides which one.
   */
  function warmup() {
    checkOpen();
    void serve().catch((error) => {
      if (!closed) runtimeFailure(error);
    });
  }

  function computer({ retry = false } = {}) {
    checkOpen();
    if (runtime) return Promise.resolve(runtime);
    if (warming) return warming;
    if (installing) return installing;
    if (failure && !retry) return Promise.reject(failure);
    failure = undefined;
    const controller = controlled();
    warming = Promise.resolve()
      .then(async () => {
        const value = await storage(controller.signal);
        checkOpen(controller.signal);
        report({ message: 'Setting up Mute on this computer…' });
        const prepared = await prepareRuntime({
          signal: controller.signal,
          database: value,
          onMoved: moved,
          onStatus: (status) =>
            report({
              message: typeof status === 'string' ? status : status.message,
              stage: typeof status === 'object' ? (status.stage ?? 'computer') : 'computer',
              progress: typeof status === 'object' ? status.progress : undefined,
              secondsLeft: typeof status === 'object' ? status.secondsLeft : undefined,
            }),
        });
        runtime = prepared;
        checkOpen(controller.signal);
        // What a person is told while the two big images are still coming down. It names what
        // is not ready and what still works, so the answer is a sentence rather than a silence.
        const arriving =
          'Your private computer is still arriving. Chat works now; files, the workspace and the browser open as soon as it lands.';
        if (prepared.computerReady) {
          report({ phase: 'ready', stage: 'ready', message: 'Mute is ready.' });
          onRuntime?.({ environment: prepared.environment, pending: { message: arriving } });
          prepared.computerReady.then(
            () => {
              if (closed) return;
              report({
                phase: 'ready',
                stage: 'ready',
                message: 'Your private computer is ready.',
              });
              onRuntime?.({ environment: prepared.environment });
            },
            (error) => {
              if (!closed) runtimeFailure(error);
            },
          );
          return prepared;
        }
        report({ phase: 'ready', stage: 'ready', message: 'Your private computer is ready.' });
        onRuntime?.({ environment: prepared.environment });
        return prepared;
      })
      .catch((error) => {
        if ([error.code, error.cause?.code].includes('MUTE_RUNTIME_STOP_FAILED'))
          cleanupRequired = true;
        runtimeFailure(error);
        throw error;
      })
      .finally(() => {
        warming = undefined;
        controllers.delete(controller);
      });
    return warming;
  }

  function serve(options) {
    checkOpen();
    if (serving) return serving;
    const controller = controlled();
    serving = Promise.resolve()
      .then(async () => {
        const value = await storage(controller.signal);
        checkOpen(controller.signal);
        if (value.pendingMove) {
          const waiting = new Promise((resolve) => movedWaiters.push(resolve));
          await Promise.race([waiting, computer(options), aborted(controller.signal)]);
          if (value.pendingMove) throw failure ?? new Error('Mute could not move your saved data.');
        }
        await Promise.race([chosen, aborted(controller.signal)]);
        checkOpen(controller.signal);
        await validateStart();
        checkOpen(controller.signal);
        await startEngine({ database: value, signal: controller.signal });
      })
      .finally(() => {
        serving = undefined;
        controllers.delete(controller);
      });
    return serving;
  }

  function start(options) {
    checkOpen();
    choose();
    /*
     * The service, and only the service. Preparing the computer is the work that starves the first
     * window on a fresh profile - a 3 GB guest archive to gunzip and import - so it is not on this
     * path at all; the caller asks for it with `prepareComputer` when a turn or an opened window
     * says the person is in the app. The exception is a profile whose saved data still has to move
     * into the computer, which `serve` waits for below.
     */
    return validateStart().then(() => serve(options));
  }

  /**
   * Prepare the private computer now. Idempotent: an ask that arrives while one is in flight joins
   * it, and an already prepared computer is returned as it is. This is the only way in, apart from
   * `install` and the move that `serve` waits for.
   */
  function prepareComputer(options) {
    checkOpen();
    return computer(options);
  }

  function install(installer, { warmup: prepare = true } = {}) {
    checkOpen();
    if (warming || installing || runtime)
      throw new Error('Wait for Mute to finish its current setup step.');
    const controller = controlled();
    installing = Promise.resolve()
      .then(async () => {
        checkOpen(controller.signal);
        report({ message: 'Setting up Mute on this computer…' });
        await installer({ signal: controller.signal, onStatus: report });
        checkOpen(controller.signal);
        failure = undefined;
      })
      .catch((error) => {
        runtimeFailure(error);
        throw error;
      })
      .finally(() => {
        installing = undefined;
        controllers.delete(controller);
      })
      .then(() => (prepare ? computer({ retry: true }) : undefined));
    return installing;
  }

  function close() {
    if (closing) return closing;
    closed = true;
    for (const controller of controllers) controller.abort();
    closing = (async () => {
      await Promise.allSettled([warming, serving, installing, database].filter(Boolean));
      try {
        await stopEngine();
      } finally {
        try {
          if (runtime) await runtime.close?.();
          else if (cleanupRequired) await stopRuntime?.();
          runtime = undefined;
          cleanupRequired = false;
        } finally {
          await opened?.close();
          opened = undefined;
          database = undefined;
        }
      }
    })().catch((error) => {
      closing = undefined;
      throw error;
    });
    return closing;
  }

  return {
    warmup,
    start,
    prepareComputer,
    allowEngine: () => choose(),
    install,
    close,
    get busy() {
      return Boolean(warming || serving || installing);
    },
  };
}

export function startRuntimeWakeMonitor({
  powerMonitor,
  active,
  checkHealth,
  recover,
  onError,
  retryDelayMs = 1_000,
}) {
  let stopped = false;
  let checking = false;
  let resumePending = false;
  let retryTimer;
  let currentController;

  const delay = (ms, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      const onAbort = () => {
        clearTimeout(retryTimer);
        retryTimer = undefined;
        resolve(false);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      retryTimer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        retryTimer = undefined;
        resolve(true);
      }, ms);
      retryTimer.unref?.();
    });

  const run = async () => {
    if (stopped || checking || !active()) return;
    checking = true;
    const controller = new AbortController();
    currentController = controller;
    try {
      let lastError;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (stopped || controller.signal.aborted || !active()) return;
        try {
          await checkHealth(controller.signal);
          return;
        } catch (error) {
          lastError = error;
          if (attempt === 0) {
            const waited = await delay(retryDelayMs, controller.signal);
            if (!waited) return;
          }
        }
      }
      if (!stopped && !controller.signal.aborted && active()) {
        await recover(lastError);
      }
    } catch (error) {
      if (!stopped && !controller.signal.aborted) onError?.(error);
    } finally {
      if (currentController === controller) currentController = undefined;
      checking = false;
      if (resumePending && !stopped) {
        resumePending = false;
        void run();
      }
    }
  };

  const onResume = () => {
    if (stopped || !active()) return;
    if (checking) resumePending = true;
    else void run();
  };

  powerMonitor.on('resume', onResume);
  return () => {
    stopped = true;
    resumePending = false;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    currentController?.abort();
    currentController = undefined;
    powerMonitor.removeListener('resume', onResume);
  };
}
