import {
  app,
  autoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  utilityProcess,
} from 'electron';
import { createEngineLog } from './engine-log.mjs';
import { isSetupDocumentUrl, setupFiles, setupPrefix } from './setup-server.mjs';
import { setupDocumentUrl, startSetupServer } from './setup-server-main.mjs';
import { writeEngineOrigin } from './engine-origin.mjs';
import { loadSetupWithRetry, setupLoadAttempts } from './setup-load.mjs';
import {
  pastWelcome,
  shouldOpenChatWindow,
  waitForFirstScreen,
  welcomeTransferStep,
} from './startup-gate.mjs';
import { spawn } from 'node:child_process';
import { gapShapeSentence, watchEventLoop } from './event-loop-watch.mjs';
import { runPrepareImage } from './prepare-runner.mjs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  access,
  appendFile,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, uptime } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createSettingsStore,
  desktopContentPolicy,
  serverOrigin,
  serverToken,
  setupResource,
} from './settings.mjs';
import { createDesktopAnalytics } from './analytics.mjs';

// Same rule as src/shared/env-namespace.mjs: the old NOD_ names are published
// Under their MUTE_ spelling before anything reads the environment. The copy is
// Inline because the engine is staged under Resources/engine, out of reach of a
// Relative import from here.
{
  const oldPrefix = 'NOD_';
  const newPrefix = 'MUTE_';
  const adopted = [];
  for (const name of Object.keys(process.env)) {
    if (name.startsWith(oldPrefix)) {
      const current = newPrefix + name.slice(oldPrefix.length);
      adopted.push(`${name} (now ${current})`);
      if (process.env[current] === undefined) process.env[current] = process.env[name];
    } else if (name.startsWith(newPrefix)) {
      const old = oldPrefix + name.slice(newPrefix.length);
      if (process.env[old] === undefined) process.env[old] = process.env[name];
    }
  }
  if (adopted.length > 0)
    console.warn(
      `Mute read ${adopted.join(', ')}. Rename them: the old names stop working in the next release.`,
    );
}
import {
  assistantNotificationPreview,
  createReadinessNotice,
  createUnreadBadge,
  isQuietTime,
  watchAssistantMessages,
} from './notifications.mjs';
import { createAppPreferencesStore } from './app-preferences.mjs';
import { createComputerHelper } from './computer-helper.mjs';
import { createComputerOverlay } from './computer-overlay.mjs';
import { createChatReadCursorStore } from './chat-read-cursors.mjs';
import { chromiumFetch } from './chromium-fetch.mjs';
import { registerArtifactFileHandlers } from './artifact-file-handlers.mjs';
import { saveArtifactDownload } from './downloads.mjs';
import {
  createDesktopLifecycle,
  startRuntimeWakeMonitor,
  startupErrorDetails,
} from './lifecycle.mjs';
import { createMainProfile, profileFileName } from './main-profile.mjs';
import { createMaskedText } from './masked-text.mjs';
import { createStatusUi } from './status-ui.mjs';
import { createMacEncryption } from './mac-encryption.mjs';
import {
  createDesktopUpdater,
  createNoticeUpdater,
  createUpdateSource,
  trustedUpdateSource,
  macInstallerRunning,
  startDesktopUpdateChecks,
} from './updates.mjs';
import {
  connectFlatpakPortal,
  createFlatpakUpdater,
  flatpakUpdatesEnabled,
} from './flatpak-update.mjs';
import { clearInstalledWindowsUpdates, startWindowsInstall } from './windows-update.mjs';
import { appOpenPath } from './app-links.mjs';
import {
  consoleCapLine,
  consoleDetails,
  consoleLine,
  navigationDetails,
  navigationLine,
} from './chat-window-events.mjs';
import {
  chatFailureRecord,
  RENDER_TICK_MS,
  rearmAfterBlock,
  renderFailureMessage,
  renderVerdict,
  tickCanJudge,
} from './render-deadline.mjs';
import { pageErrorAppend, pageErrorCapLine, pageErrorLine } from './page-errors.mjs';
import { trustSystemCertificates } from './system-certificates.mjs';
import {
  launchedInBackground,
  openedAtLogin,
  opensAtLogin,
  refreshLoginItem,
  setOpenAtLogin,
} from './login-item.mjs';
import { createStartupFeedbackClient } from './feedback-client.mjs';
import { createSystemAwake } from './system-awake.mjs';
import { STARTUP_LOG_CAP_BYTES, rotatedStartupLog } from './startup-log.mjs';

trustSystemCertificates();

const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engineRoot = app.isPackaged
  ? join(process.resourcesPath, 'engine')
  : resolve(desktopRoot, '..');
const notificationIcon = join(engineRoot, app.isPackaged ? 'dist/web' : 'public', 'mute-logo.png');
const appPages = JSON.parse(readFileSync(join(engineRoot, 'src/shared/app-pages.json'), 'utf8'));
const posthogConfig = JSON.parse(
  readFileSync(join(engineRoot, 'src/shared/posthog-host.json'), 'utf8'),
);
const posthogHost = posthogConfig.host;
const appContentPolicy = desktopContentPolicy(posthogHost);
let pendingAppPath = process.argv.map((value) => appOpenPath(value, appPages)).find(Boolean);
let appLinksReady = false;
app.on('open-url', (event, value) => {
  event.preventDefault();
  const path = appOpenPath(value, appPages);
  if (!path) return;
  pendingAppPath = path;
  if (appLinksReady) showEngine();
});
const setupPath = app.isPackaged
  ? join(desktopRoot, 'ui', 'index.html')
  : join(engineRoot, 'dist', 'desktop-ui', 'index.html');
const setupURL = 'mute-setup://app/index.html';
protocol.registerSchemesAsPrivileged([
  { scheme: 'mute-setup', privileges: { standard: true, secure: true } },
  // The old scheme stays registered for one release, so a setup window opened
  // By an older copy of the app still resolves.
  { scheme: 'nod-setup', privileges: { standard: true, secure: true } },
]);
if (app.isPackaged)
  for (const name of [
    'remote-debugging-port',
    'remote-debugging-pipe',
    'auto-open-devtools-for-tabs',
  ])
    app.commandLine.removeSwitch(name);
// The switches are removed first because a packaged build must not honour one that an installer or
// A shortcut could add. The release check drives the app's own window, so the one switch it needs is
// Put back only when MUTE_DEBUG_PORT is set in this process's environment, which no installer sets.
if (app.isPackaged) {
  const debugPort = process.env.MUTE_DEBUG_PORT;
  if (
    typeof debugPort === 'string' &&
    /^[1-9]\d{0,4}$/.test(debugPort) &&
    Number(debugPort) <= 65535
  )
    app.commandLine.appendSwitch('remote-debugging-port', debugPort);
}
const rendererSecurity = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  devTools: !app.isPackaged,
};
const testInstall =
  app.isPackaged &&
  JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8')).muteBuild?.testProfile ===
    true;
const appName = testInstall ? 'mute Setup Test' : 'Mute';
app.setName(process.platform === 'darwin' && app.isPackaged && !testInstall ? 'mute' : appName);
if (process.platform === 'win32') app.setAppUserModelId(process.execPath);
const developmentDataRoot =
  !app.isPackaged || testInstall ? process.env.MUTE_DESKTOP_USER_DATA : undefined;
if (developmentDataRoot && !isAbsolute(developmentDataRoot))
  throw new Error('The development profile path must be absolute.');
app.setPath(
  'userData',
  developmentDataRoot || join(app.getPath('appData'), testInstall ? 'mute Setup Test' : 'Mute'),
);
const profileRoot = join(app.getPath('userData'), 'profiles', 'local');
const agentDesktop = app.isPackaged
  ? process.platform === 'darwin'
    ? join(process.resourcesPath, '..', 'Helpers')
    : join(process.resourcesPath, 'agent-desktop')
  : join(desktopRoot, 'node_modules', 'agent-desktop', 'bin');
const executable = process.platform === 'win32' ? '.exe' : '';
const systemAwake =
  process.platform === 'win32'
    ? createSystemAwake({
        onFailure: (reason) =>
          void writeDiagnostic(`Windows keep-awake failed. ${reason}`).catch(() => {}),
      })
    : undefined;
const computerOverlay = createComputerOverlay({
  onStop: () => {
    void computerHelper.cancel();
    void engineRequest('/api/thread/stop', { method: 'POST' }).catch(() => {});
  },
  focusSelf: () => showEngine(),
});
const computerHelper = createComputerHelper({
  presence: computerOverlay,
  binary: join(
    agentDesktop,
    app.isPackaged
      ? `agent-desktop${executable}`
      : `agent-desktop-${process.platform}-${process.arch}${executable}`,
  ),
  helper:
    process.platform === 'darwin'
      ? join(
          agentDesktop,
          app.isPackaged
            ? 'agent-desktop-macos-helper'
            : `agent-desktop-macos-helper-darwin-${process.arch}`,
        )
      : undefined,
  home: join(profileRoot, 'computer-use'),
  sandboxed: process.platform === 'linux' && Boolean(process.env.FLATPAK_ID),
  requestPermission: async (which) => {
    if (which === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true);
    else
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      );
  },
});
const freshLocalProfile = await stat(profileRoot).then(
  () => false,
  (error) => error.code === 'ENOENT',
);
const resumePath = join(profileRoot, 'update-resume.json');
const resumeRead = readFile(resumePath, 'utf8').catch(() => undefined);
const windowsUpdates = join(process.env.LOCALAPPDATA || app.getPath('temp'), 'Mute', 'updates');
const settings = createSettingsStore(
  join(profileRoot, 'settings.json'),
  process.platform === 'darwin' && app.isPackaged && !testInstall
    ? createMacEncryption(safeStorage)
    : safeStorage,
);
const analyticsConfiguration = createDesktopAnalytics(join(profileRoot, 'analytics-id'), {
  env: process.env,
});
let appOpeningAt;
let freshAppOpening;
let freshAppOpenCapture;
let appOpeningDeferred = false;
let appOpeningConsentVersion = 0;
let localSetupObservation;
const secondsSinceBootAtLaunch = uptime();
const claimedAppOpens = new Set();
const appUIOpenings = new Map();
function loginItemState() {
  try {
    return opensAtLogin() ? 'registered' : 'not_registered';
  } catch {
    return 'unknown';
  }
}
function sinceBootAtLaunch() {
  return secondsSinceBootAtLaunch < 300
    ? 'under_5m'
    : secondsSinceBootAtLaunch < 3600
      ? 'under_1h'
      : 'over_1h';
}
function deferAppOpening() {
  appOpeningDeferred = true;
  appOpeningConsentVersion++;
  freshAppOpening = undefined;
  appUIOpenings.clear();
}
let setupWindow;
let setupWindowLoaded;
/*
 * The child that serves the setup document, once it has bound a port. It is the only thing that
 * answers the document: `mute-setup://` forwards to it rather than serving files itself, because two
 * servers over one allowlist is how the two drift apart.
 */
let setupServer;
/*
 * Which call to `showSettings` owns the setup document right now. Every open and every section
 * change starts a new one and reassigns `setupWindowLoaded`; the older load is aborted by the newer
 * navigation, and this token is how it knows to stop rather than reloading the address the person
 * left - or, worse, destroying the window the newer call is filling.
 */
let setupLoadGeneration = 0;
let engineWindow;
let engineFocusRequested = false;
let resumeWindow;
let resumePort;
let pendingFeedback = false;
let startupFeedbackOpen = false;
let engine;
let engineFailure;
let welcomePassed = false;
let welcomeNavigation = false;
let transferringWelcome;
let welcomeTransferError;
let engineReady = false;
// The app's own record that the background service answered: what the render deadline follows.
let engineListening = false;
/*
 * The app's own record that the chat window has presented, which is what the private computer waits
 * for. Preparing that computer on a fresh profile gunzips a 3 GB guest archive and hands it to
 * `wsl --import`, and issue 1608 is the run where that work began before the chat window could
 * present and starved the loop the window needed: the setup window was up, asked for warmup, and the
 * chat window behind it was called late. It resolves on the chat window presenting, on that window
 * failing, or after the bound below, so a machine whose window never presents still gets a computer.
 */
let firstChatWindowPresented;
const chatWindowPresented = new Promise((resolve) => {
  firstChatWindowPresented = resolve;
});
// The person asking for the app: pressing Get started. On a fresh profile this is the only first
// screen that can happen before the chat window, because the window itself waits for the handoff
// that the press begins.
let firstAskForApp;
const askedForApp = new Promise((resolve) => {
  firstAskForApp = resolve;
});
const PRESENT_BEFORE_COMPUTER_MS = 120_000;
let presentedForComputer;
function afterFirstScreen() {
  if (presentedForComputer) return presentedForComputer;
  presentedForComputer = new Promise((resolve) => {
    let settled = false;
    const done = (reason) => {
      if (settled) return;
      settled = true;
      /*
       * A first-run log has to say which path it took: the computer starting behind an open window is
       * the design, and the computer starting with no window at all is the fallback. Without this line
       * the two are the same log, and the next person reading a first-run failure cannot tell them
       * apart. The normal path writes nothing, because it is the normal path.
       */
      if (reason !== 'opened')
        void writeDiagnostic(
          reason === 'asked'
            ? 'Preparing the local runtime because the person asked for the app, before any chat window presented.'
            : reason === 'timeout'
              ? `Preparing the local runtime without a window: ${PRESENT_BEFORE_COMPUTER_MS / 1000}s passed after the background service answered and no chat window presented.`
              : 'Preparing the local runtime after the chat window failed to present.',
          { event: 'computer_first_screen', reason },
        ).catch(() => {});
      resolve(reason);
    };
    void waitForFirstScreen({
      chatWindowPresented,
      askedForApp,
      timeoutMs: PRESENT_BEFORE_COMPUTER_MS,
    }).then(done);
  });
  return presentedForComputer;
}
let computerState;
let enginePreferencesReady = false;
let preparing;
let onboardingCompleted = false;
let nativePreferencesPending = false;
let guidedStartup = false;
let quitting = false;
// Who asked the app to quit. A quit during setup aborts whatever the runtime was doing, and the
// abort is what reached the log (code=20 on Windows on 2026-12-23), never the caller. One line in
// quit() now names it; `unknown` means no call in this file asked, so Electron or the system did.
let quitReason = 'unknown';
let installingUpdate = false;
let macInstallerBusy = false;
let macInstallerWait;
let updateSource;
let updates;
let checkingUpdates;
let updateRequestedManually = false;
let updateRestartRequested = false;
let updateRestartConfirmed = false;
let updatePhase = 'idle';
let updateStep = 'checking';
let updateProgress;
let updateFailure;
let nextUpdateFailureId = 0;
let installUpdateOnQuit = true;
let dismissedUpdateVersion;
let pendingPreload;
let stopUpdateChecks;
let stopWakeMonitor;
let disposeArtifactFiles;
let closingEngine = false;
let tray;
let engineOrigin = '';
let engineBound = false;
let authToken = '';
let remoteConnection;
let awakeBlocker;
let engineWorking = false;
let waiting;
let waitingTimer;
let trayKey;
let openedInBackground = false;
let resumeHidden = false;
let engineRestarts = [];
let connectionSettingsOpen = false;
let onboardingSetupOpen = false;
let connectionReturnsToOnboarding = false;
let clientPartition = 'persist:nod-app';
let replayingProductOnboarding = process.argv.includes('--onboarding');
let stopNotifications;
let unreadBadge;
let preferences = {
  theme: 'system',
  notifications: false,
  notificationSound: false,
  launchAtLogin: false,
  keepAwake: true,
};
const displayedNotifications = new Set();
let status = {
  platform: process.platform,
  unlockingKeys: false,
  phase: 'idle',
  stage: 'computer',
  message: 'Set up Mute on your computer.',
  runtime: {
    phase: 'idle',
    stage: 'computer',
    message: 'Your computer will prepare in the background.',
    needsRuntimeArchive: false,
  },
};

// The loop is watched from here, where the app's own phase is available to name in the record. A gap
// means the window did not repaint and clicks did not land while it lasted, which looks like a hang to
// the person in front of it and looks like nothing in the log. The line names the length and the phase
// the gap started in, because the phase is what says which call was running. Shutdown diagnostics go
// to startup.log, not stderr, so an empty stderr is not silence - two attributions went wrong on that
// reading in one night.
/*
 * One second, not five.
 *
 * The threshold used to sit above the complaint it was built for: a 3.0 s freeze at 100% garbage
 * collection in a fresh launch produced no line at all, so "no block lines" could be true while the
 * window was frozen. A freeze a person can feel is a line.
 */
watchEventLoop({
  gapMs: 1_000,
  onGap: ({ lateMs, monoMs, shape, from, to, phase, stage, runtime }) => {
    void writeDiagnostic(
      /*
       * What was measured, and only that. This clause used to read "was blocked for 9.5s, so the
       * window could not repaint", which is a verdict the timer cannot reach: on a clock step the
       * same line then said "the app was not blocked" and contradicted itself in one sentence.
       * The timer arriving late is the fact; `shape` and the profile say what it means.
       */
      `The main process's timer arrived ${(lateMs / 1000).toFixed(1)}s late. ` +
        `phase=${phase} stage=${stage} runtime=${runtime}. ` +
        // The window, so a profile can say afterwards whether the thread was busy or idle through it.
        `from=${from} to=${to}. ` +
        /*
         * Both clocks, and what their difference settles. The wall alone cannot say whether the timer
         * arrived late because the thread was busy, because the process was not scheduled, or because
         * the wall clock stepped; the monotonic clock does not follow a step, so the pair rules the
         * third one in or out, and the profile decides between the other two.
         */
        `wall=${Math.round(lateMs)}ms mono=${Math.round(monoMs)}ms shape=${shape}. ` +
        gapShapeSentence({ shape, lateMs, monoMs }),
      { event: 'event_loop_gap', ms: lateMs, monoMs: Math.round(monoMs), shape, from, to },
    ).catch(() => {});
  },
  describe: () => ({
    phase: status?.phase ?? 'unknown',
    stage: status?.stage ?? 'unknown',
    // Which step of the private computer was running, because that is the work that blocks on a
    // fresh profile and a duration alone named nothing: issue 1608 asked for the operation.
    runtime: status?.runtime?.phase ?? 'unknown',
  }),
});
const { environmentSecrets } = await import(
  pathToFileURL(join(engineRoot, 'src/shared/environment-secrets.mjs')).href
);
const { createLiteralMasker } = await import(
  pathToFileURL(join(engineRoot, 'src/shared/literal-masks.mjs')).href
);
const { startupStatusFacts, startupEventFacts, startupErrorFacts } = await import(
  pathToFileURL(join(engineRoot, 'src/shared/startup-feedback-facts.mjs')).href
);
/*
 * The values that must never reach a log: the environment's secrets now, and five more added as they
 * become known - the engine's auth token, the database password, the database URL, `MUTE_VAULT_KEY`
 * and the traces token.
 *
 * `bounded` rebuilds its masker when the number of literals changes, so it picks each of those up on
 * the line after it is added. That relies on this set only ever growing: a same-size swap - one
 * secret removed as another is added, or a `clear()` - would keep the old masker and leave the new
 * value unmasked, silently. If a removal is ever needed here, the masker has to be told some other
 * way than by counting.
 */
const knownSecrets = new Set(environmentSecrets(process.env));
const startupFeedback = createStartupFeedbackClient({
  fork: (...args) => utilityProcess.fork(...args),
  file: join(engineRoot, 'desktop', 'main', 'feedback.mjs'),
  environment: Object.fromEntries(
    Object.entries(baseEnvironment()).filter(
      ([key]) => !key.startsWith('NOD_') || key.startsWith('MUTE_FEEDBACK_'),
    ),
  ),
  input: async () => {
    return {
      dataRoot: profileRoot,
      context: await feedbackContext(),
      status: startupStatusFacts(status),
      startupLog: startupLogSnapshot(),
    };
  },
});
const engineWindows = new Set();
const overlayWindows = new WeakSet();
const zoomStates = new WeakMap();
let lastZoomWindow;
let zoomPersistence = Promise.resolve();
let downloadShown = false;
let bounceWhenReady = false;
const pendingRenderers = new Map();
let appPreferences = createAppPreferencesStore(join(profileRoot, 'preferences.json'), {
  request: (path, options) => engineRequest(path, options),
  isReady: () => Boolean(engine) && enginePreferencesReady && !closingEngine && !quitting,
});
let chatReadCursors = createChatReadCursorStore(join(profileRoot, 'chat-read-cursors.json'), {
  owner: async () => JSON.parse(await readFile(join(profileRoot, 'profile.json'), 'utf8')).ownerId,
});

const lifecycle = createDesktopLifecycle({
  /*
   * The lifecycle owns the ready path's two calls; the log line is written here, synchronously, for
   * the same reason the rest of the ready-path marks are: the loop is what blocks, and a queued
   * writer lands after the block or never.
   */
  onStep: (line) => writeDiagnosticSync(`Ready path step. ${line}`),
  openDatabase: async ({ signal }) => {
    await mkdir(profileRoot, { recursive: true, mode: 0o700 });
    const started = Date.now();
    const { openDatabase } = await import(
      pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'database.mjs')).href
    );
    try {
      const database = await openDatabase({
        dataRoot: profileRoot,
        resourcesPath: engineRoot,
        signal,
        onEvent: ({ event, error, details }) =>
          void writeDiagnostic(
            [
              event === 'database_restarted'
                ? 'Database restarted after it stopped.'
                : 'Database restart failed.',
              details,
            ]
              .filter(Boolean)
              .join('\n'),
            { event, ...(error ? { error } : {}) },
          ).catch(() => {}),
      });
      knownSecrets.add(database.password);
      await writeDiagnostic(`Database opened. ${diagnosticFields({ ms: Date.now() - started })}`, {
        event: 'database_ready',
        durationMs: Date.now() - started,
      }).catch(() => {});
      return database;
    } catch (error) {
      await writeDiagnostic(
        `Database failed. ${diagnosticFields({ code: error.code, ms: Date.now() - started })}`,
        { event: 'database_failed', error, durationMs: Date.now() - started },
      ).catch(() => {});
      throw error;
    }
  },
  prepareRuntime: async ({ signal, onStatus, database, onMoved }) => {
    await mkdir(profileRoot, { recursive: true, mode: 0o700 });
    await writeDiagnostic('Preparing local runtime.', { event: 'runtime_prepare' }).catch(() => {});
    const started = Date.now();
    let phase = 'runtime';
    let step;
    try {
      const { prepareRuntime } = await import(
        pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'index.mjs')).href
      );
      const prepared = await prepareRuntime({
        dataRoot: profileRoot,
        resourcesPath: engineRoot,
        /*
         * The 3 GB gunzip runs in a child process, forked from here rather than from the engine.
         *
         * `utilityProcess` exists only in the main process, and the thread that has to be freed is
         * main's - it was 22,752 ms of file opens inside a 23.0 s gap where the window could not
         * repaint. Forking from the engine would move the work into the process that answers
         * `/api/desktop/status`, and its silence is what turned a poll into a 177-second false
         * failure. The work leaves the thread that draws, and it does not land on the one that
         * answers.
         */
        prepareImageFile: (job) =>
          runPrepareImage({
            job,
            fork: (args) => {
              const child = utilityProcess.fork(
                join(desktopRoot, 'main', 'prepare-image.mjs'),
                [],
                {
                  serviceName: 'Mute image preparation',
                },
              );
              child.postMessage(args);
              return child;
            },
          }),
        preserveRuntimeCache: testInstall,
        computerDirectory: await settings.computerDirectory(),
        resolveDownloadUrl: updateSource?.runtimeDownloadUrl,
        fetch: chromiumFetch,
        signal,
        onStatus: (value) => {
          const message = typeof value === 'string' ? value : value?.message;
          /*
           * Where a first run spends its minutes was not in the log at all: the runtime wrote a start
           * line and an end line and nothing between them, so a 108-second preparation could only be
           * guessed at. One line per change of the app's own sentence, with the elapsed milliseconds,
           * makes the split readable and cannot be wrong about what it names.
           */
          if (typeof message === 'string' && message && message !== step) {
            step = message;
            void writeDiagnostic(
              `Local runtime step. ${diagnosticFields({ ms: Date.now() - started, message })}`,
              { event: 'runtime_step', durationMs: Date.now() - started },
            ).catch(() => {});
          }
          onStatus(value);
        },
        database,
        onMoved: async () => {
          phase = 'engine';
          await writeDiagnostic(
            `Saved data moved. ${diagnosticFields({ ms: Date.now() - started })}`,
            { event: 'database_moved', durationMs: Date.now() - started },
          ).catch(() => {});
          await onMoved();
          phase = 'runtime';
        },
      });
      await writeDiagnostic(
        `Local runtime prepared. ${diagnosticFields({ ms: Date.now() - started })}`,
        { event: 'runtime_ready', durationMs: Date.now() - started },
      ).catch(() => {});
      return prepared;
    } catch (error) {
      await writeDiagnostic(
        // `code` alone named nothing on 2026-12-23: a run failed with `code=20` during
        // "Installing your private computer…" and the child's own stderr, which is the only thing
        // That says which command it was, was on `details` and never written. `exitCode` is the
        // Child's status and `details` is its last words, both bounded so the line stays one line.
        `Local runtime failed. ${diagnosticFields({
          phase,
          step,
          code: error.code,
          substep: error.step,
          exitCode: error.exitCode,
          details: error.details && String(error.details).slice(-400),
          signal: error.signal,
          status: error.status,
          url: error.url,
          received: error.received,
          part: error.part,
          total: error.total,
          parts: error.parts,
          ms: Date.now() - started,
        })}`,
        { event: 'runtime_failed', stage: phase, error, durationMs: Date.now() - started },
      ).catch(() => {});
      throw error;
    }
  },
  validateStart,
  startEngine,
  stopEngine,
  stopRuntime: async () => {
    const { stopRuntime } = await import(
      pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'index.mjs')).href
    );
    await stopRuntime({ dataRoot: profileRoot, resourcesPath: engineRoot });
  },
  onRuntimeStatus: (value) => {
    const runtime = {
      ...value,
      message: bounded(value.message),
      details: value.details ? bounded(value.details, 256 * 1024) : undefined,
      failure: value.failure ? startupErrorFacts(value.failure) : undefined,
    };
    if (value.phase === 'error')
      void writeDiagnostic([runtime.message, runtime.details].filter(Boolean).join('\n')).catch(
        () => {},
      );
    if (
      !engineReady &&
      preparing &&
      !engineFailure &&
      !welcomeTransferError &&
      status.phase !== 'starting' &&
      value.phase !== 'error'
    )
      update({
        runtime,
        phase: 'preparing',
        stage: runtime.stage,
        message: runtime.message,
        progress: value.progress,
        secondsLeft: value.secondsLeft,
        needsRuntimeArchive: false,
      });
    else update({ runtime });
  },
  onRuntime: (value) => {
    computerState = value.error
      ? {
          error: {
            code: typeof value.error.code === 'string' ? value.error.code : undefined,
            message: bounded(value.error.message),
          },
        }
      : value.pending
        ? { pending: { message: bounded(value.pending.message) }, environment: value.environment }
        : { environment: value.environment };
    sendComputerState();
    preloadPendingUpdate();
    if (engineReady && computerState.error?.code === 'MUTE_WSL_REQUIRED') void installWslOnce();
  },
});

let wslInstall;
let wslInstalled = false;

async function installWslOnce() {
  if (process.platform !== 'win32' || remoteConnection || quitting) return;
  if (!welcomePassed && !onboardingCompleted) return;
  if (wslInstalled) {
    update({
      runtime: {
        ...status.runtime,
        message:
          'Restart your PC to finish installing WSL. Mute’s browser and workspace start after that.',
        needsWsl: false,
      },
    });
    return;
  }
  if (wslInstall) return;
  const marker = join(profileRoot, 'wsl-install.json');
  wslInstall = (async () => {
    if (
      await access(marker).then(
        () => true,
        () => false,
      )
    )
      return;
    await writeFile(marker, JSON.stringify({ requestedAt: new Date().toISOString() }), {
      mode: 0o600,
    });
    const { installWsl } = await import(
      pathToFileURL(join(engineRoot, 'desktop/runtime/windows.mjs')).href
    );
    await lifecycle.install(async (options) => {
      await installWsl(options);
      wslInstalled = true;
    });
  })().catch(
    (error) => void writeDiagnostic(`WSL install failed. ${error.message}`).catch(() => {}),
  );
}

function sendComputerState() {
  if (engine && engineReady && computerState)
    engine.postMessage({ type: 'nod-runtime', ...computerState });
}

const readinessNotice = createReadinessNotice({
  notify: async (eligible) => {
    const saved = await appPreferences.get();
    if (!eligible() || quitting || !preferences.notifications || foregroundWindow()) return false;
    if (!Notification.isSupported() || isQuietTime(saved.preferences)) return true;
    const notification = new Notification({
      silent: !preferences.notificationSound,
      title: 'Mute is ready',
      icon: notificationIcon,
      body: onboardingCompleted ? 'You can chat with Mute now.' : 'Come back to finish setup.',
    });
    displayedNotifications.add(notification);
    notification.on('show', () => {
      if (!displayedNotifications.has(notification) || !preferences.notifications || quitting)
        notification.close();
    });
    notification.on('click', () => {
      if (!quitting) showEngine();
    });
    notification.on('close', () => displayedNotifications.delete(notification));
    notification.on('failed', () => displayedNotifications.delete(notification));
    notification.show();
    return true;
  },
});

function foregroundWindow() {
  return [setupWindow, ...engineWindows].some(
    (window) => window && !window.isDestroyed() && window.isFocused(),
  );
}

function focusedEngineWindow() {
  return [...engineWindows].some((window) => !window.isDestroyed() && window.isFocused());
}

function updateReadinessNotice() {
  void readinessNotice.update({
    runtimePhase: engineReady ? 'ready' : 'preparing',
    guided: guidedStartup,
    enabled: preferences.notifications,
    foreground: foregroundWindow(),
    quitting,
    completed: onboardingCompleted,
    engineReady: Boolean(engine) && engineReady && status.phase === 'ready',
  });
}

/*
 * Masked, then bounded.
 *
 * The two roots are fixed before this runs; the secrets are not. The engine's token, the database
 * password and URL, the vault key and the traces token are added to `knownSecrets` later, so the
 * masker is kept but rebuilt whenever that set grows - see `bounded` below. Building it on every call
 * is what cost 2,672 ms on a blocked main thread, in the diagnostic that was trying to report the
 * freeze it was inside; freezing it at the first call is what would leave those five values unmasked
 * for the rest of the launch.
 */
let maskedText = null;
const maskedTextSources = () => [
  [profileRoot, '<profile>'],
  [profileRoot.replaceAll('\\', '/'), '<profile>'],
  [engineRoot, '<engine>'],
  [engineRoot.replaceAll('\\', '/'), '<engine>'],
  ...[...knownSecrets].filter(Boolean).map((secret) => [secret, '[redacted]']),
  ['[redacted]', '[redacted]'],
  ['<profile>', '<profile>'],
  ['<engine>', '<engine>'],
];

function bounded(value, limit = 2000) {
  // Built on the first call rather than at module evaluation, so a harness that loads this file
  // without its imports still evaluates it. The masker rebuilds itself when the set of secrets grows
  // - `knownSecrets` gains the engine's token, the database password and URL, the vault key and the
  // traces token after startup - so a secret known later is masked on the next line, not never.
  maskedText ??= createMaskedText({
    literals: maskedTextSources,
    createMasker: createLiteralMasker,
  });
  return maskedText.bounded(value, limit);
}

let lastTooltip = null;
let statusUi = null;

function flushStatusUi() {
  if (tray) {
    const tooltip = `Mute — ${status.phase === 'ready' ? 'Running' : status.message}`;
    if (tooltip !== lastTooltip) {
      lastTooltip = tooltip;
      tray.setToolTip(tooltip);
    }
  }
  refreshTray();
  showDownloadProgress();
  updateReadinessNotice();
}

function requestStatusUi() {
  // Created on the first status update, not at module evaluation, for the same reason as `bounded`.
  statusUi ??= createStatusUi({
    flush: flushStatusUi,
    onError: (error) =>
      void writeDiagnostic(`The status refresh failed: ${error.message}`).catch(() => {}),
  });
  statusUi.request();
}

function update(value) {
  status = {
    ...status,
    ...value,
    message: bounded(value.message || status.message),
  };
  if (value.phase === 'ready' || value.phase === 'error') status.unlockingKeys = false;
  if (value.phase && (value.phase !== 'error' || !value.failure)) delete status.failure;
  if (value.error) status.error = bounded(value.error);
  else if (Object.hasOwn(value, 'error') || (value.phase && value.phase !== 'error'))
    delete status.error;
  if (value.details) status.details = bounded(value.details, 256 * 1024);
  else if (Object.hasOwn(value, 'details') || Object.hasOwn(value, 'error') || value.phase)
    delete status.details;
  for (const window of [setupWindow, engineWindow])
    if (window && !window.isDestroyed()) window.webContents.send('mute:status', status);
  /*
   * The native UI is refreshed once per turn of the loop, not once per status update.
   *
   * A runtime step reports progress many times in a burst, and every one of those updates set the
   * tray tooltip and asked every window whether it is focused and snapped: the profile of a frozen
   * first launch shows 2,173 ms in `setToolTip` and 2,237 ms in `isSnapped`, both reached from here,
   * both inside one block. Coalescing changes nothing a person can see - the tooltip and the notice
   * show the newest state a tick later - and the tooltip is skipped outright when its text has not
   * changed.
   */
  requestStatusUi();
  captureLocalSetup();
}

function showDownloadProgress() {
  const progress = status.runtime?.progress;
  const downloading = Number.isFinite(progress);
  if (downloading || downloadShown)
    for (const window of [setupWindow, engineWindow])
      if (window && !window.isDestroyed()) window.setProgressBar(downloading ? progress : -1);
  downloadShown = downloading;
  bounceWhenReady ||= downloading;
  if (!bounceWhenReady || downloading || !status.engineReady) return;
  bounceWhenReady = false;
  if (!foregroundWindow()) app.dock?.bounce('informational');
}

function publicPreferences() {
  return {
    ...preferences,
    resolvedTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  };
}

async function readDesktopSettings() {
  return {
    ...(remoteConnection ? { onboardingPreferenceStep: 'complete' } : await settings.get()),
    ...publicPreferences(),
    // A usage row asks permission to send something. When this build has no destination there is
    // nothing to send, so the window is not told to show it: a permission with nothing behind it
    // reads as a claim that data is going somewhere.
    usageDestination: await usageDestinationAvailable(),
  };
}

async function usageDestinationAvailable() {
  if (!posthogConfig.configured) return false;
  const analytics = await analyticsConfiguration().catch(() => null);
  return Boolean(analytics?.enabled && analytics.distinctId);
}

function windowsTitleBar(dark) {
  return process.platform === 'win32'
    ? {
        titleBarStyle: 'hidden',
        titleBarOverlay: {
          color: dark ? '#191919' : '#fafafa',
          symbolColor: dark ? '#fafafa' : '#191919',
          height: 48,
        },
      }
    : {};
}

function publishPreferences() {
  const value = publicPreferences();
  for (const window of [setupWindow, ...engineWindows]) {
    if (!window || window.isDestroyed()) continue;
    window.setBackgroundColor(value.resolvedTheme === 'dark' ? '#191919' : '#fafafa');
    if (overlayWindows.has(window))
      window.setTitleBarOverlay(windowsTitleBar(value.resolvedTheme === 'dark').titleBarOverlay);
    window.webContents.send('mute:preferences', value);
  }
}

function applyPreferences(saved) {
  preferences = {
    theme: saved.theme,
    notifications: saved.notifications,
    notificationSound: saved.notificationSound,
    launchAtLogin: saved.launchAtLogin,
    keepAwake: saved.keepAwake,
  };
  nativeTheme.themeSource = saved.theme;
  publishPreferences();
  synchronizeNotifications();
  updateReadinessNotice();
  holdAwake();
}

function persistZoomFactor(contents) {
  const factor = contents.getZoomFactor();
  for (const window of engineWindows)
    if (
      !window.isDestroyed() &&
      window.webContents !== contents &&
      zoomStates.get(window.webContents)?.ready
    )
      window.webContents.setZoomFactor(factor);
  const operation = zoomPersistence.then(async () => {
    if ((await settings.get()).zoomFactor !== factor) await settings.save({ zoomFactor: factor });
  });
  zoomPersistence = operation.catch(() => {});
  return operation;
}

function persistCurrentZoomFactor() {
  const windows = [...engineWindows].filter(
    (window) => !window.isDestroyed() && zoomStates.get(window.webContents)?.ready,
  );
  const window =
    windows.find((candidate) => candidate.isFocused()) ??
    windows.find((candidate) => candidate === lastZoomWindow) ??
    windows.find((candidate) => candidate === engineWindow) ??
    windows[0];
  return window ? persistZoomFactor(window.webContents) : zoomPersistence;
}

function trackZoomFactor(window) {
  const contents = window.webContents;
  let resolve;
  const state = {
    ready: false,
    loaded: new Promise((done) => {
      resolve = done;
    }),
  };
  zoomStates.set(contents, state);
  if (window.isFocused()) lastZoomWindow = window;
  window.on('focus', () => {
    lastZoomWindow = window;
  });
  contents.once('did-finish-load', () => {
    void (async () => {
      await zoomPersistence;
      const windows = [...engineWindows].filter(
        (candidate) =>
          candidate !== window &&
          !candidate.isDestroyed() &&
          zoomStates.get(candidate.webContents)?.ready,
      );
      const current =
        windows.find((candidate) => candidate.isFocused()) ??
        windows.find((candidate) => candidate === lastZoomWindow) ??
        windows[0];
      const zoomFactor = current
        ? current.webContents.getZoomFactor()
        : (await settings.get()).zoomFactor;
      if (!window.isDestroyed()) contents.setZoomFactor(zoomFactor);
    })()
      .catch((error) => void writeDiagnostic(error.message).catch(() => {}))
      .finally(() => {
        state.ready = true;
        resolve();
      });
  });
  window.once('closed', () => resolve());
  for (const event of ['blur', 'hide', 'close'])
    window.on(event, () => {
      if (!state.ready || window.isDestroyed()) return;
      const focused = [...engineWindows].find(
        (candidate) =>
          !candidate.isDestroyed() &&
          candidate.isFocused() &&
          zoomStates.get(candidate.webContents)?.ready,
      );
      const source = event === 'blur' ? window : (focused ?? lastZoomWindow);
      if (!source || source.isDestroyed() || !zoomStates.get(source.webContents)?.ready) return;
      lastZoomWindow = source;
      void persistZoomFactor(source.webContents).catch(
        (error) => void writeDiagnostic(error.message).catch(() => {}),
      );
    });
}

function synchronizeNotifications() {
  if (
    !preferences.notifications ||
    !(engine || remoteConnection) ||
    status.phase !== 'ready' ||
    quitting
  ) {
    const clear = !preferences.notifications || quitting;
    stopNotifications?.({ clear });
    stopNotifications = undefined;
    if (clear) {
      unreadBadge?.stop();
      unreadBadge = undefined;
      for (const notification of displayedNotifications) notification.close();
      displayedNotifications.clear();
    }
    return;
  }
  if (!stopNotifications) {
    const cursors = chatReadCursors;
    const owner = remoteConnection?.cursorOwner;
    const badge = createUnreadBadge({
      initialCount: unreadBadge?.count,
      request: (path, options) => engineRequest(path, options),
      readCursor: async (threadId) => cursors.get(owner ?? (await profileOwner()), threadId),
      writeCursor: async (threadId, cursor) =>
        cursors.set(owner ?? (await profileOwner()), threadId, cursor),
      onCount: (count) => {
        if (unreadBadge === badge)
          app.dock?.setBadge(count ? (count >= 100 ? '99+' : String(count)) : '');
      },
    });
    unreadBadge = badge;
    const stop = watchAssistantMessages({
      request: (path, options) => engineRequest(path, options),
      onState: (state) => badge.update(state),
      onMessage: (message, threadId) =>
        void notifyAssistantMessage(message, threadId).catch(() => {}),
    });
    stopNotifications = (options) => {
      stop();
      badge.stop(options);
      if (options?.clear !== false && unreadBadge === badge) unreadBadge = undefined;
    };
  }
}

async function notifyAssistantMessage(message, threadId) {
  if (!preferences.notifications || !Notification.isSupported() || quitting) return;
  if ([...engineWindows].some((window) => !window.isDestroyed() && window.isFocused())) return;
  const sourceEngine = remoteConnection || engine;
  const saved = await appPreferences.get();
  if (
    !sourceEngine ||
    (remoteConnection || engine) !== sourceEngine ||
    !preferences.notifications ||
    quitting ||
    isQuietTime(saved.preferences) ||
    [...engineWindows].some((window) => !window.isDestroyed() && window.isFocused())
  )
    return;
  const notification = new Notification({
    silent: !preferences.notificationSound,
    title: 'Mute',
    icon: notificationIcon,
    body: assistantNotificationPreview(message, knownSecrets),
  });
  displayedNotifications.add(notification);
  notification.on('show', () => {
    if (!displayedNotifications.has(notification) || !preferences.notifications || quitting)
      notification.close();
  });
  notification.on('click', () => {
    if (quitting) return;
    showEngine();
    const window = engineWindow;
    if (!window || window.isDestroyed() || status.phase !== 'ready') return;
    const focus = () => {
      if (quitting || window.isDestroyed() || status.phase !== 'ready') return;
      window.webContents.send(
        'mute:focus-message',
        (remoteConnection || engine) === sourceEngine ? { threadId, messageId: message.id } : null,
      );
    };
    if (window.webContents.isLoadingMainFrame()) window.webContents.once('did-finish-load', focus);
    else focus();
  });
  notification.on('close', () => displayedNotifications.delete(notification));
  notification.on('failed', () => displayedNotifications.delete(notification));
  app.dock?.bounce('informational');
  notification.show();
}

function showNotificationConfirmation() {
  if (!preferences.notifications || quitting || !Notification.isSupported()) return;
  const notification = new Notification({
    silent: !preferences.notificationSound,
    title: 'Mute',
    icon: notificationIcon,
    body: 'Notifications are on.',
  });
  displayedNotifications.add(notification);
  notification.on('show', () => {
    if (!displayedNotifications.has(notification) || !preferences.notifications || quitting)
      notification.close();
  });
  notification.on('close', () => displayedNotifications.delete(notification));
  notification.on('failed', () => displayedNotifications.delete(notification));
  notification.show();
}

let diagnosticWrites = Promise.resolve();
let pageErrorFileReady;
const startupEvents = [];
let startupEventBytes = 0;
let startupEventsTruncated = false;

function startupLogSnapshot() {
  const now = Date.now();
  return {
    entries: startupEvents.map(({ at, facts }) => ({
      ageMs: Math.min(31_536_000_000, Math.max(0, Math.round(now - at))),
      ...facts,
    })),
    truncated: startupEventsTruncated,
  };
}

function writeDiagnostic(value, details) {
  const facts = startupEventFacts(undefined, details);
  const bytes = Buffer.byteLength(JSON.stringify(facts));
  startupEvents.push({ at: Date.now(), facts });
  startupEventBytes += bytes;
  while (startupEvents.length > 100 || startupEventBytes > 48_000) {
    startupEventBytes -= Buffer.byteLength(JSON.stringify(startupEvents.shift().facts));
    startupEventsTruncated = true;
  }
  const written = diagnosticWrites.then(async () => {
    const directory = join(profileRoot, 'logs');
    const path = join(directory, 'startup.log');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    /*
     * The page-error file is created here, empty, the first time anything is logged - so that after a
     * run its absence means the app never got this far, which is a different fact from "nothing
     * threw". A walk that cannot tell those apart reads a missing file as a clean page.
     */
    pageErrorFileReady ??= appendFile(join(directory, 'page-errors.log'), '', {
      flag: 'a',
      mode: 0o600,
    }).catch(() => undefined);
    // Bounded, and bounded without losing the prologue: the first lines of this file are the start
    // record and the runtime preparation, which is what a cold-start number is made of, and keeping
    // only the newest half threw them away on exactly the long runs a benchmark reads.
    if ((await stat(path).catch(() => undefined))?.size > STARTUP_LOG_CAP_BYTES) {
      await writeFile(path, rotatedStartupLog(await readFile(path, 'utf8')), { mode: 0o600 });
    }
    const home = homedir() || '<home>';
    const line = bounded(value, 256 * 1024)
      .replaceAll(home, '<home>')
      .replaceAll(home.replaceAll('\\', '/'), '<home>')
      .replace(/https?:\/\/\S+/g, '<url>')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<address>');
    await appendFile(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  });
  diagnosticWrites = written.catch(() => {});
  return written;
}

/*
 * A page error goes to two files, on purpose.
 *
 * The startup log keeps its rotation contract - capped at 64 KiB, first 8 KiB and newest 24 KiB kept
 * - because the cold-start numbers are read from it and this lane must not change that. A page error
 * written mid-run is dropped by that rotation once a profile is old enough, so the page's errors are
 * also kept in their own file, capped by count instead, where the newest are always the ones kept.
 * If the second file cannot be written, that fact goes to the first: a record that cannot say it was
 * written is the defect, not the write.
 */
async function recordPageError({ message, component }) {
  const line = pageErrorLine({ message, component });
  if (!line) return;
  const directory = join(profileRoot, 'logs');
  const path = join(directory, 'page-errors.log');
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const existing = await readFile(path, 'utf8').catch(() => '');
    const count = existing ? existing.split('\n').filter(Boolean).length : 0;
    const decision = pageErrorAppend({ existing: count });
    if (decision === 'entry') await appendFile(path, line, { mode: 0o600 });
    else if (decision === 'cap') await appendFile(path, pageErrorCapLine(), { mode: 0o600 });
  } catch (cause) {
    await writeDiagnostic(
      `Page error file could not be written (${String(cause?.code ?? cause?.message ?? cause)}); the page error line is the only record of it.`,
      { event: 'page_error_file_failed' },
    ).catch(() => undefined);
  }
}

/*
 * A diagnostic that is on disk before the work it names starts.
 *
 * `writeDiagnostic` chains on a promise, so a line queued immediately before a blocked event loop is
 * written after the block - or never, because the loop never turns. The ready path is exactly where
 * those lines are needed: the block the app already reports names its length and the phase it began
 * in, and the phase was `ready` for all 99.2 seconds of it. These lines are written synchronously,
 * so a call that never returns leaves its begin line and no end line, which names it as precisely as
 * a pair does.
 */
function writeDiagnosticSync(value) {
  try {
    const directory = join(profileRoot, 'logs');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const home = homedir() || '<home>';
    const line = bounded(value, 4096)
      .replaceAll(home, '<home>')
      .replaceAll(home.replaceAll('\\', '/'), '<home>')
      .replace(/https?:\/\/\S+/g, '<url>')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<address>');
    appendFileSync(join(directory, 'startup.log'), `${line}\n`, { mode: 0o600 });
  } catch {
    // A diagnostic that cannot be written must never change what the app does.
  }
}

function diagnosticFields(details) {
  return Object.entries(details)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(
      ([key, value]) =>
        `${key}=${/\s/.test(String(value)) ? JSON.stringify(String(value)) : value}`,
    )
    .join(' ');
}

function updateEvent(stage, details = {}) {
  return writeDiagnostic(`update ${stage} ${diagnosticFields(details)}`.trimEnd(), {
    event: 'update',
  }).catch(() => {});
}

async function recordStart() {
  const build = await feedbackContext();
  const log = await readFile(join(profileRoot, 'logs', 'startup.log'), 'utf8').catch(() => '');
  const previous = [...log.matchAll(/^\S+ start version=(\S+)/gm)].at(-1)?.[1];
  const executable = process.execPath.toLowerCase();
  const within = (root) => Boolean(root) && executable.startsWith(`${root.toLowerCase()}\\`);
  await writeDiagnostic(
    `start ${diagnosticFields({
      version: build.appVersion,
      commit: build.appRelease ?? 'unknown',
      modified: build.appModified ?? 'unknown',
      mode: app.isPackaged ? 'packaged' : 'development',
      platform: build.platform,
      os: process.getSystemVersion(),
      electron: process.versions.electron,
      locale: app.getLocale(),
      previous: previous ?? 'unknown',
      updated: previous ? previous !== build.appVersion : 'unknown',
      install:
        process.platform === 'darwin'
          ? app.isInApplicationsFolder()
            ? 'applications'
            : 'other'
          : process.platform !== 'win32'
            ? 'other'
            : within(process.env.LOCALAPPDATA)
              ? 'per-user'
              : ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432'].some((name) =>
                    within(process.env[name]),
                  )
                ? 'per-machine'
                : 'other',
      translocated:
        process.platform === 'darwin' ? executable.includes('/apptranslocation/') : undefined,
    })}`,
  );
}

function isSetupURL(url) {
  /*
   * Both addresses the document can have: the scheme, which stays for one release, and the loopback
   * address this launch's child is serving. Recognising only the scheme meant the window loaded and
   * then could ask the app nothing - every gated handler answered "This action is unavailable."
   */
  return setupResource(url) === 'index.html' || isSetupDocumentUrl(url, setupServer);
}

function isSetup(event) {
  return (
    setupWindow &&
    !setupWindow.isDestroyed() &&
    event.sender === setupWindow.webContents &&
    event.senderFrame === event.sender.mainFrame &&
    isSetupURL(event.senderFrame?.url)
  );
}

function isEngine(event) {
  return (
    [...engineWindows].some(
      (window) => !window.isDestroyed() && event.sender === window.webContents,
    ) &&
    event.senderFrame === event.sender.mainFrame &&
    trustedAppURL(event.senderFrame?.url)
  );
}

function isTrustedAppFrame(sender, details) {
  return Boolean(
    engineBound &&
    details?.isMainFrame === true &&
    trustedAppURL(details.requestingUrl) &&
    (details.securityOrigin === undefined || trustedAppURL(details.securityOrigin)) &&
    isEngine({ sender, senderFrame: sender?.mainFrame }),
  );
}

function saveEngineDownload(event, item, sender, frame) {
  if (!isEngine({ sender, senderFrame: frame })) return;
  saveArtifactDownload(event, item, {
    origin: engineOrigin,
    directory: app.getPath('downloads'),
    onError: async (recoveryPath) => {
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: 'Mute could not save the file to Downloads.',
        detail: recoveryPath
          ? 'The downloaded file is available in a temporary folder.'
          : 'Try downloading the file again.',
        buttons: recoveryPath ? ['Show file', 'Close'] : ['OK'],
        cancelId: recoveryPath ? 1 : 0,
        noLink: true,
      });
      if (recoveryPath && response === 0) shell.showItemInFolder(recoveryPath);
    },
  });
}

function trustedAppURL(value) {
  try {
    const url = new URL(value);
    return (
      url.origin === engineOrigin &&
      (appOpenPath(`mute://open${url.pathname}`, appPages) !== null ||
        ['/onboarding', '/you', '/memory', '/trust', '/browser', '/privacy', '/privacy/'].includes(
          url.pathname,
        ) ||
        /^\/(vault|credentials|payments|approvals|browser-connect)\/[A-Za-z0-9_-]+\/?$/.test(
          url.pathname,
        ))
    );
  } catch {
    return false;
  }
}

function allowSetup(event) {
  if (!isSetup(event)) throw new Error('This action is unavailable.');
}

function allowLocalRuntime(event) {
  if (!isSetup(event) && !(isEngine(event) && !remoteConnection))
    throw new Error('This action is unavailable.');
}

async function openExternal(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('This link is unavailable.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('This link is unavailable.');
  const bot = /^\/([A-Za-z0-9_]{1,64})$/.exec(url.pathname)?.[1];
  const start = url.searchParams.get('start');
  if (
    url.protocol === 'https:' &&
    url.hostname === 't.me' &&
    !url.port &&
    !url.hash &&
    bot &&
    start &&
    /^[A-Za-z0-9_-]{32}$/.test(start) &&
    [...url.searchParams].length === 1
  ) {
    const native = new URL('tg://resolve');
    native.searchParams.set('domain', bot);
    native.searchParams.set('start', start);
    try {
      await shell.openExternal(native.href);
      return;
    } catch {}
  }
  await shell.openExternal(url.href);
}

function protectWindow(window, origin) {
  if (origin) trackZoomFactor(window);
  window.on('close', () => window.once('closed', () => setTimeout(appClosed, 0)));
  window.on('focus', updateReadinessNotice);
  for (const event of ['blur', 'hide', 'closed'])
    window.on(event, () => setTimeout(updateReadinessNotice, 100));
  window.webContents.on('will-prevent-unload', (event) => {
    if (quitting) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (quitting) return { action: 'deny' };
    if (origin && trustedAppURL(url))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 820,
          webPreferences: {
            preload: join(desktopRoot, 'preload', 'engine.cjs'),
            ...rendererSecurity,
            partition: clientPartition,
            additionalArguments: remoteConnection ? ['--nod-remote'] : [],
          },
        },
      };
    void openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('did-create-window', (child) => {
    engineWindows.add(child);
    protectWindow(child, engineOrigin);
    child.on('closed', () => engineWindows.delete(child));
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (quitting) return event.preventDefault();
    if ((!origin && isSetupURL(url)) || (origin && trustedAppURL(url))) return;
    event.preventDefault();
    void openExternal(url).catch(() => {});
  });
  window.webContents.on('will-redirect', (event, url) => {
    if ((!origin && isSetupURL(url)) || (origin && trustedAppURL(url))) return;
    event.preventDefault();
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

/*
 * When each window last asked the main process for anything. Evidence that the page is alive, and
 * per window because the two windows ask different things: the setup page fetches its document and
 * calls `mute:status`, and the chat window loads the engine's own origin and polls `mute:status`.
 * One app-wide clock meant the chat window's evidence never moved - run 53258707546 was called
 * "stopped being served" 135 seconds after it opened because the last setup request was 169 seconds
 * before, and the page had been asking its own questions the whole time.
 */
const lastServedAt = new WeakMap();

function noteServed(event) {
  const sender = event?.sender;
  if (sender) lastServedAt.set(sender, Date.now());
}

function waitForRenderer(window, present, failed) {
  // The deadline follows the app's own startup record rather than the clock on the wall: see
  // render-deadline.mjs for the run that made a flat 30 seconds take the first screen away from a
  // machine that was slow rather than broken.
  let openedAt = Date.now();
  let listeningAt;
  let dueAt = openedAt + RENDER_TICK_MS;
  const timer = setInterval(() => {
    const now = Date.now();
    if (!tickCanJudge({ now, dueAt })) {
      /*
       * The loop was blocked, so this tick cannot tell a window that was slow from one nobody could
       * have seen present: the callback that records a present was queued behind the same block. So
       * it re-arms from here rather than failing on a measurement taken while it was not running.
       */
      const blockedMs = now - dueAt;
      ({ openedAt, listeningAt } = rearmAfterBlock({ openedAt, listeningAt, blockedMs }));
      dueAt = now + RENDER_TICK_MS;
      void writeDiagnostic(
        `The window deadline moved by ${(blockedMs / 1000).toFixed(1)}s because the main process was blocked for it.`,
        { event: 'render_deadline_rearmed', ms: blockedMs },
      ).catch(() => {});
      return;
    }
    dueAt = now + RENDER_TICK_MS;
    if (engineListening && listeningAt === undefined) listeningAt = now;
    const verdict = renderVerdict({
      listened: engineListening,
      listeningAt,
      openedAt,
      now,
      // The last time this window asked the app for anything. Undefined means it never has, which is
      // a different fault from one that stopped being served, and the failure sentence says which.
      servedAt: lastServedAt.get(window.webContents),
    });
    if (verdict.verdict !== 'fail') return;
    clearInterval(timer);
    failed(new Error(renderFailureMessage(verdict)), { listened: verdict.listened });
  }, 1_000);
  timer.unref?.();
  pendingRenderers.set(window, () => {
    clearInterval(timer);
    present();
  });
  window.once('closed', () => {
    clearInterval(timer);
    pendingRenderers.delete(window);
  });
}

function openingBounds(bounds) {
  const area = (
    bounds.x === undefined ? screen.getPrimaryDisplay() : screen.getDisplayMatching(bounds)
  ).workArea;
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  const x = bounds.x ?? area.x + Math.floor((area.width - width) / 2);
  const y = bounds.y ?? area.y + Math.floor((area.height - height) / 2);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height,
  };
}

function showSettings(section = 'general', loading = false) {
  if (quitting) return;
  void app.dock?.show();
  if (!loading && onboardingCompleted && (engine || remoteConnection) && status.phase === 'ready') {
    showEngine();
    const window = engineWindow;
    if (!window || window.isDestroyed()) return;
    const open = () => {
      if (!window.isDestroyed()) window.webContents.send('mute:settings:focus', section);
    };
    if (window.webContents.isLoadingMainFrame()) window.webContents.once('did-finish-load', open);
    else open();
    return;
  }
  if (setupWindow && !setupWindow.isDestroyed()) {
    const window = setupWindow;
    if (!pendingRenderers.has(window)) {
      window.show();
      window.focus();
    }
    return setupWindowLoaded.then(() => {
      if (window.isDestroyed()) return;
      window.webContents.send('mute:status', status);
    });
  }
  const resumed = resumeWindow;
  resumeWindow = undefined;
  const bounds = openingBounds(resumed?.bounds ?? { width: 1200, height: 860 });
  setupWindow = new BrowserWindow({
    show: false,
    ...bounds,
    minWidth: Math.min(700, bounds.width),
    minHeight: Math.min(600, bounds.height),
    title: 'Mute',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#fafafa',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 20, y: 17 } } : {}),
    ...windowsTitleBar(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: join(desktopRoot, 'preload', 'index.cjs'),
      ...rendererSecurity,
      partition: 'nod-settings',
    },
  });
  if (process.platform === 'win32') overlayWindows.add(setupWindow);
  const window = setupWindow;
  let presented;
  const ready = new Promise((resolve) => {
    presented = resolve;
  });
  const failed = () => {
    if (quitting || window.isDestroyed() || !pendingRenderers.has(window)) return;
    window.destroy();
    update({ windowError: 'Mute could not open setup. Try again.' });
    void dialog.showMessageBox({
      type: 'error',
      message: 'Mute could not open setup.',
      detail: 'Close and reopen Mute to try again. Your progress is saved.',
      buttons: ['OK'],
    });
  };
  waitForRenderer(
    window,
    () => {
      if ((!quitting || status.phase === 'updating') && !window.isDestroyed()) {
        window.show();
        if (
          section === 'general' &&
          !onboardingCompleted &&
          !welcomePassed &&
          !remoteConnection &&
          !connectionSettingsOpen &&
          !onboardingSetupOpen
        ) {
          appOpeningAt ??= Date.now();
          captureFreshAppOpen();
        }
        if (resumed?.maximized) window.maximize();
      }
      presented();
    },
    failed,
  );
  protectWindow(window);
  window.on('closed', () => {
    pendingRenderers.delete(window);
    presented();
    if (setupWindow === window) {
      setupWindow = undefined;
      connectionSettingsOpen = false;
      onboardingSetupOpen = false;
      startupFeedbackOpen = false;
    }
  });
  const setupSearch = `?${new URLSearchParams({
    firstSetup: String(!onboardingCompleted && !welcomePassed),
    ...(section === 'server' ? { server: 'true' } : {}),
    ...(section === 'onboarding'
      ? { onboarding: 'true', remote: String(Boolean(remoteConnection || status.remote)) }
      : {}),
    ...(status.unlockingKeys ? { unlocking: process.platform } : {}),
  })}`;
  /*
   * The child's address when there is one, and the scheme when there is not. The fallback is not a
   * second server: with no child the protocol handler answers 404, so a window opened in that state
   * fails to load and says so, rather than quietly being served by the thread this change exists to
   * take out of the path.
   */
  const setupAddress = setupServer
    ? setupDocumentUrl({ ...setupServer, search: setupSearch })
    : `${setupURL}${setupSearch}`;
  /*
   * A load that fails because this thread was inside a native call is not a window that cannot open:
   * it is a window nobody was serving for a moment. `failed` destroys the window and tells the person
   * to quit and open Mute again, so it is reached only after every attempt has been spent.
   */
  const generation = (setupLoadGeneration += 1);
  setupWindowLoaded = Promise.all([
    loadSetupWithRetry({
      load: () => window.loadURL(setupAddress),
      failed,
      isCurrent: () => generation === setupLoadGeneration,
      note: ({ attempt, delayMs, code }) => {
        void writeDiagnostic(
          `The setup document did not load (${code ?? 'no code'}), so it is asked for again in ${delayMs}ms: attempt ${attempt} of ${setupLoadAttempts()}.`,
          { event: 'setup_load_retry', attempt, ms: delayMs, code: code ?? null },
        ).catch(() => {});
      },
    }),
    ready,
  ]);
  return setupWindowLoaded;
}

async function showEngine({ focus = true } = {}) {
  await accessCookieReady;
  if (quitting) return;
  void app.dock?.show();
  if (startupFeedbackOpen && setupWindow && !setupWindow.isDestroyed()) {
    if (focus) {
      setupWindow.show();
      setupWindow.focus();
    }
    return;
  }
  if (
    (connectionSettingsOpen || onboardingSetupOpen) &&
    setupWindow &&
    !setupWindow.isDestroyed()
  ) {
    if (focus) {
      setupWindow.show();
      setupWindow.focus();
    }
    return;
  }
  // Until the engine is serving, the loading setup window carries the progress. Creating this
  // window first would hand the renderer a connection refused and turn "still opening" into
  // "Mute could not open" on the very launches that needed the time.
  if (
    !shouldOpenChatWindow({
      enginePreferencesReady,
      engineOrigin,
      engineReady,
      onboardingCompleted,
      welcomePassed,
    })
  ) {
    showSettings('general', true);
    return;
  }
  if (engineWindow && !engineWindow.isDestroyed()) {
    if (pendingRenderers.has(engineWindow)) {
      if (focus && setupWindow) void showSettings('general', true);
      else if (focus) engineFocusRequested = true;
      return;
    }
    if (replayingProductOnboarding) {
      replayingProductOnboarding = false;
      void engineWindow.loadURL(`${engineOrigin}/onboarding?replay=1`);
    }
    if (focus) {
      engineWindow.show();
      engineWindow.focus();
    } else engineWindow.showInactive();
    deliverFeedbackRequest(engineWindow);
    deliverAppLink(engineWindow);
    return;
  }
  const previousSetup = setupWindow;
  const initialWelcome = welcomeNavigation;
  const initialReplay = replayingProductOnboarding;
  engineFocusRequested = false;
  update({ windowError: undefined });
  const bounds =
    setupWindow && !setupWindow.isDestroyed()
      ? setupWindow.getNormalBounds()
      : openingBounds({ width: 1200, height: 860 });
  engineWindow = new BrowserWindow({
    show: false,
    ...bounds,
    minWidth: Math.min(700, bounds.width),
    minHeight: Math.min(600, bounds.height),
    title: 'Mute',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#fafafa',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 20, y: 17 } } : {}),
    ...windowsTitleBar(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: join(desktopRoot, 'preload', 'engine.cjs'),
      ...rendererSecurity,
      partition: clientPartition,
      additionalArguments: remoteConnection ? ['--nod-remote'] : [],
    },
  });
  engineWindows.add(engineWindow);
  if (process.platform === 'win32') overlayWindows.add(engineWindow);
  protectWindow(engineWindow, engineOrigin);
  const window = engineWindow;
  /*
   * The gate above is supposed to make this window impossible before the engine is ready, and a
   * release run on 2026-12-24 opened one thirty-five seconds before `Local runtime prepared.`, so
   * either the gate's inputs were not what the gate assumes or a path reached here without it. The
   * four inputs and the caller are written here because they are the only facts that tell those two
   * apart, and neither is visible after the fact: `engineReady` is a mutable flag, and every caller
   * of showEngine() looks the same in a stack once it is gone.
   */
  void writeDiagnostic(
    `Chat window created. ${diagnosticFields({
      ms: Math.round(performance.now()),
      enginePreferencesReady,
      hasOrigin: Boolean(engineOrigin),
      engineReady,
      pastWelcome: pastWelcome({ onboardingCompleted, welcomePassed }),
      from: new Error().stack?.split('\n')[2]?.trim().slice(0, 160),
    })}`,
    { event: 'chat_window_created' },
  ).catch(() => {});
  /*
   * A load that fails leaves no record, so a window that never presents is indistinguishable from one
   * whose page simply never asked. Run 53258707546 is that shape: the chat window was created at
   * 51.6 s with the engine ready, no "Chat window opened." line was ever written, and the only thing
   * the record said 135 seconds later was that the window had stopped being served - which is what
   * the deadline says when nothing is known. The code and the address are what turn that silence
   * into a fact, and they are written before the deadline can speak.
   */
  /*
   * What the page did, while it is doing it.
   *
   * Run 572 (2027-01-02): the window was created, the document was served, a renderer existed, and
   * 121 seconds later the deadline failed the window for silence - with nothing in any log saying
   * whether the document was ever parsed or what the page said. The three navigation stamps below
   * separate "handed over and never parsed" from "parsed", and the console handler is the only place
   * a CSP refusal or a parse error is ever written down: the engine runs Fastify with `logger: false`,
   * so no request is recorded, and `page-errors.log` can only speak once the page's own script runs.
   * Bounded in `chat-window-events.mjs`, and only the error and warning levels are written.
   */
  let consoleWritten = 0;
  let consoleCapped = false;
  window.webContents.on('did-start-navigation', (...args) => {
    const line = navigationLine('started', navigationDetails(args));
    if (line) void writeDiagnostic(line, { event: 'chat_window_navigation', kind: 'started' });
  });
  window.webContents.on('dom-ready', () => {
    void writeDiagnostic(navigationLine('parsed', { isMainFrame: true }), {
      event: 'chat_window_navigation',
      kind: 'parsed',
    });
  });
  window.webContents.on('did-finish-load', () => {
    void writeDiagnostic(navigationLine('finished', { isMainFrame: true }), {
      event: 'chat_window_navigation',
      kind: 'finished',
    });
  });
  window.webContents.on('console-message', (...args) => {
    const details = consoleDetails(args);
    const line = consoleLine(details, consoleWritten);
    if (line) {
      consoleWritten += 1;
      void writeDiagnostic(line, { event: 'chat_window_console', level: details.level });
      return;
    }
    if (details.level === 'error' || details.level === 'warning') {
      if (consoleCapped) return;
      consoleCapped = true;
      void writeDiagnostic(consoleCapLine(), { event: 'chat_window_console_capped' });
    }
  });
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || quitting) return;
    void writeDiagnostic(`Chat window load failed (${code} ${description}) for ${url}.`, {
      event: 'chat_window_load_failed',
      code,
    }).catch(() => {});
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    if (quitting || window.isDestroyed() || details.reason === 'clean-exit') return;
    void writeDiagnostic(
      `Window renderer stopped (${details.reason}, code ${details.exitCode}).`,
    ).catch(() => {});
    window.destroy();
    update({ windowError: 'Mute’s window stopped unexpectedly. Try again or report the bug.' });
    void showSettings('general', true);
  });
  const failed = (cause, detail) => {
    if (quitting || window.isDestroyed() || !pendingRenderers.has(window)) return;
    firstChatWindowPresented('failed');
    // The person sees a recovery screen, so the reason has to survive somewhere a run can read:
    // the startup log is what tells "still opening" from "could not open" after the fact.
    const reason = cause instanceof Error ? cause.message : 'the window closed before it presented';
    /*
     * Where the page had got to, read before the window is destroyed: the deadline fires on silence,
     * and silence is the one state that writes nothing of its own. A navigation that stops without
     * failing produces neither `did-finish-load` nor `did-fail-load`, so this is the only place the
     * run can learn whether the renderer existed and what it was waiting on.
     */
    const loadState = (() => {
      try {
        return {
          loading: window.webContents.isLoading(),
          url: window.webContents.getURL(),
          pid: window.webContents.getOSProcessId(),
        };
      } catch {
        return { loading: undefined, url: '', pid: 0 };
      }
    })();
    void writeDiagnostic(chatFailureRecord(reason, loadState), {
      event: 'chat_window_failed',
      listened: detail?.listened === true,
      loading: loadState.loading === true,
      rendererProcessId: loadState.pid,
    }).catch(() => {});
    welcomeNavigation ||= initialWelcome;
    replayingProductOnboarding ||= initialReplay;
    window.destroy();
    // Try again is the only control on the overlay, and when the service has not answered it is the
    // one thing that cannot help. Say which of the two happened and what does help.
    update({
      windowError:
        detail?.listened === true
          ? "Mute's window did not finish loading. Quit Mute and open it again; Try again reloads the same window."
          : "Mute's background service is still starting, so the window has nothing to show yet. It opens when the service answers; if this message stays, quit Mute and open it again.",
    });
    if (!setupWindow && (!previousSetup || engineFocusRequested))
      void showSettings('general', true);
  };
  waitForRenderer(
    window,
    () => {
      if (quitting || window.isDestroyed()) return;
      firstChatWindowPresented('opened');
      void writeDiagnostic('Chat window opened.', { event: 'chat_window_opened' }).catch(() => {});
      const startup = setupWindow;
      if (startup && !startup.isDestroyed()) {
        window.setBounds(startup.getNormalBounds());
        const waiting = pendingRenderers.has(startup);
        if (startup.isMinimized()) window.minimize();
        else if (startup.isVisible() || waiting) {
          if (startup.isFocused() || waiting) window.show();
          else window.showInactive();
          if (startup.isMaximized()) window.maximize();
        }
        startup.destroy();
      } else if (!previousSetup || engineFocusRequested) {
        if (focus || engineFocusRequested) window.show();
        else window.showInactive();
      }
      deliverFeedbackRequest(window);
      deliverAppLink(window);
      void loaded.then(() => {
        if (!quitting && !window.isDestroyed() && replayingProductOnboarding) showEngine();
      });
    },
    failed,
  );
  window.webContents.on('did-finish-load', () => {
    deliverFeedbackRequest(window);
    deliverAppLink(window);
  });
  engineWindow.on('closed', () => {
    pendingRenderers.delete(window);
    engineWindows.delete(window);
    if (engineWindow === window) engineWindow = undefined;
  });
  const destination = nativePreferencesPending
    ? `${engineOrigin}/onboarding?preferences=required`
    : welcomeNavigation
      ? `${engineOrigin}/onboarding?welcome=complete`
      : replayingProductOnboarding
        ? `${engineOrigin}/onboarding?replay=1`
        : engineOrigin;
  welcomeNavigation = false;
  replayingProductOnboarding = false;
  const loaded = window.loadURL(destination).catch((error) => failed(error));
}

function showFeedback() {
  if (quitting) return;
  if (
    !enginePreferencesReady ||
    status.phase === 'error' ||
    status.windowError ||
    status.runtime?.phase === 'error'
  ) {
    startupFeedbackOpen = true;
    void showSettings('general', true).then(() => {
      if (startupFeedbackOpen && setupWindow && !setupWindow.isDestroyed())
        setupWindow.webContents.send('mute:startup-feedback:open');
    });
    return;
  }
  pendingFeedback = true;
  showEngine();
}

function deliverAppLink(window) {
  if (
    quitting ||
    !pendingAppPath ||
    !onboardingCompleted ||
    window.isDestroyed() ||
    pendingRenderers.has(window) ||
    window.webContents.isLoadingMainFrame()
  )
    return;
  window.webContents.send('mute:navigate', pendingAppPath);
  pendingAppPath = undefined;
}

function deliverFeedbackRequest(window) {
  if (
    quitting ||
    !pendingFeedback ||
    window.isDestroyed() ||
    window.webContents.isLoadingMainFrame()
  )
    return;
  pendingFeedback = false;
  window.webContents.send('mute:feedback:open');
}

function buildIdentity(muteBuild) {
  return {
    appRelease: typeof muteBuild?.source === 'string' ? muteBuild.source : null,
    appModified: typeof muteBuild?.modified === 'boolean' ? muteBuild.modified : null,
  };
}

async function feedbackContext() {
  const { muteBuild } = JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8'));
  return {
    appVersion: app.getVersion(),
    ...buildIdentity(muteBuild),
    development: !app.isPackaged,
    source: 'desktop',
    platform: `${process.platform}-${process.arch}`,
  };
}

async function captureFeedbackScreenshot(event) {
  const window = [...engineWindows].find((window) => event.sender === window.webContents);
  const url = event.senderFrame.url;
  if (
    !window?.isVisible() ||
    /^\/(?:usage|trust|vault|credentials|payments|browser|browser-connect|onboarding)(?:\/|$)/.test(
      new URL(url).pathname,
    )
  )
    return null;
  const contents = event.sender;
  const safe = async () =>
    isEngine(event) &&
    contents.getURL() === url &&
    (await contents.executeJavaScript(`!document.querySelector(
      '[data-analytics-private], .browser-handoff, .pending-attachments, input[type="password"], input[autocomplete="one-time-code"], input[autocomplete="current-password"], input[autocomplete="new-password"], dialog[open], [role="dialog"]:not(.feedback-intro), [role="alertdialog"], iframe, webview'
    ) && !Array.from(document.querySelectorAll('input, textarea, [contenteditable]')).some((element) => {
      if (element instanceof HTMLInputElement)
        return !['hidden', 'button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color'].includes(element.type) && !!element.value;
      if (element instanceof HTMLTextAreaElement) return !!element.value;
      return element.getAttribute('contenteditable')?.toLowerCase() !== 'false' &&
        (!!element.textContent?.trim() || !!element.querySelector('img, canvas, video, audio, svg, iframe, object, embed'));
    })`));
  if (!(await safe())) return null;
  let image = await contents.capturePage(undefined, { stayHidden: true });
  if (image.isEmpty() || !(await safe())) return null;
  const { width, height } = image.getSize();
  const scale = Math.min(1, 1600 / Math.max(width, height));
  if (scale < 1)
    image = image.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    });
  const bytes = image.toJPEG(85);
  return bytes.length && bytes.length <= 2 * 1024 * 1024 ? bytes : null;
}

function availablePort(preferred = 0) {
  return new Promise((accept, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(preferred, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close((error) => (error ? reject(error) : accept(port)));
    });
  });
}

function baseEnvironment() {
  return Object.fromEntries(
    [
      'HOME',
      'USER',
      'LOGNAME',
      'TMPDIR',
      'LANG',
      'LC_ALL',
      'PATH',
      'SHELL',
      'SYSTEMROOT',
      'USERPROFILE',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
      ...(developmentDataRoot ? ['MUTE_DESKTOP_USER_DATA', 'MUTE_COMPOSIO_PROXY_URL'] : []),
      'MUTE_FEEDBACK_ENABLED',
      'MUTE_FEEDBACK_URL',
      'MUTE_FEEDBACK_TOKEN',
      'MUTE_FEEDBACK_RECEIPT_URL_PREFIX',
      'MUTE_TRACES_URL',
      'MUTE_TRACES_TOKEN',
      'MUTE_ONBOARDING_EMAIL_URL',
      'OTEL_EXPORTER_OTLP_ENDPOINT',
      'AWS_BEDROCK_FORCE_HTTP1',
    ]
      .filter((key) => typeof process.env[key] === 'string')
      .map((key) => [key, process.env[key]]),
  );
}

async function answerComputer(child, { id, request }) {
  if (typeof id !== 'string' || !request || typeof request !== 'object') return;
  const answer = await computerHelper.request(request).then(
    (result) => ({ result }),
    (error) => ({ error: error.message }),
  );
  if (engine === child) child.postMessage({ type: 'nod-computer-result', id, ...answer });
}

async function moveToTrash(child, { id, path }) {
  if (typeof id !== 'string' || typeof path !== 'string' || !isAbsolute(path)) return;
  const error = await shell.trashItem(path).then(
    () => undefined,
    () => 'The item could not be moved to the Trash.',
  );
  if (engine === child)
    child.postMessage({ type: 'nod-trash-result', id, ...(error ? { error } : {}) });
}

async function profileOwner() {
  const path = join(profileRoot, 'profile.json');
  async function published() {
    if (process.platform === 'win32') return;
    const directory = await open(profileRoot, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  try {
    const file = await open(path, 'r+');
    try {
      const value = JSON.parse(await file.readFile('utf8'));
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.ownerId)
      )
        throw new Error('The local profile identity is invalid.');
      await file.sync();
      await published();
      return value.ownerId;
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const ownerId = randomUUID();
    const temporary = join(profileRoot, `.profile-${randomUUID()}`);
    try {
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify({ ownerId }));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
      await published();
    } finally {
      await rm(temporary, { force: true });
    }
    return ownerId;
  }
}

function analyticsEnvironment(metadata) {
  return !testInstall &&
    app.isPackaged &&
    metadata?.release === true &&
    /^\d+\.\d+\.\d+$/.test(app.getVersion())
    ? 'production'
    : 'development';
}

async function captureNativeAnalytics({
  event,
  distinctId,
  openedAt,
  uuid,
  properties,
  verifyConsent,
}) {
  try {
    const route = event === 'server_connection_verified' ? '/server' : '/onboarding';
    const { muteBuild } = JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8'));
    const saved = await settings.get();
    if (saved.welcome?.usageData === false) deferAppOpening();
    if (appOpeningDeferred) return false;
    if (verifyConsent && !(await verifyConsent())) return false;
    if (appOpeningDeferred) return false;
    const response = await fetch(`${posthogConfig.host}/i/v0/e/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(3_000),
      body: JSON.stringify({
        api_key: posthogConfig.key,
        event,
        distinct_id: distinctId,
        uuid,
        timestamp: new Date(openedAt).toISOString(),
        properties: {
          analytics_schema: posthogConfig.schemaVersion,
          environment: analyticsEnvironment(muteBuild),
          surface: 'desktop',
          app_version: app.getVersion(),
          ...properties,
          route,
          $current_url: `https://app.example${route}`,
          $pathname: route,
          $host: 'app.example',
          $process_person_profile: false,
          $geoip_disable: true,
        },
      }),
    });
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {});
      return false;
    }
    const result = await response.json();
    const limited = result?.quota_limited;
    const accepted =
      result?.status === 'Ok' &&
      (limited == null ||
        limited === '' ||
        (Array.isArray(limited) && limited.length === 0) ||
        (typeof limited === 'object' && Object.keys(limited).length === 0));
    return accepted;
  } catch {
    return false;
  }
}

function captureFreshAppOpen() {
  if (
    !freshLocalProfile ||
    !app.isPackaged ||
    testInstall ||
    process.env.MUTE_ANALYTICS_ENABLED !== 'true' ||
    process.env.MUTE_ANALYTICS_ID ||
    freshAppOpenCapture
  )
    return;
  freshAppOpenCapture = (async () => {
    const saved = await settings.get().catch(() => null);
    if (
      !saved ||
      saved.serverUrl ||
      saved.onboardingPreferenceStep === 'complete' ||
      saved.welcome ||
      remoteConnection ||
      onboardingCompleted ||
      welcomePassed ||
      connectionSettingsOpen ||
      onboardingSetupOpen
    )
      return false;
    const analytics = await analyticsConfiguration().catch(() => null);
    if (!analytics?.enabled || !analytics.distinctId) return false;
    const openedAt = appOpeningAt ?? Date.now();
    const uuid = randomUUID();
    freshAppOpening = { distinctId: analytics.distinctId, openedAt, uuid };
    const accepted = await captureNativeAnalytics({
      event: 'app_opened',
      distinctId: analytics.distinctId,
      openedAt,
      uuid,
      properties: { entry: 'native_setup', server_connection_telemetry_available: true },
    });
    if (accepted) claimedAppOpens.add(analytics.distinctId);
    return accepted;
  })().catch(() => false);
}

function captureStartupPath(path) {
  if (appOpeningDeferred || onboardingCompleted || welcomePassed || remoteConnection) return;
  localSetupObservation = path === 'local' ? {} : undefined;
  captureLocalSetup();
  const openedAt = Date.now();
  return Promise.resolve(freshAppOpenCapture)
    .then(async () => {
      if (appOpeningDeferred) return;
      const saved = await settings.get();
      if (
        appOpeningDeferred ||
        saved.welcome?.usageData === false ||
        saved.welcome?.continued === true
      )
        return;
      if (
        saved.welcome?.usageData !== true &&
        !(freshLocalProfile && freshAppOpening && !saved.welcome)
      )
        return;
      const analytics = await analyticsConfiguration();
      if (!analytics.enabled || !analytics.distinctId) return;
      if (freshAppOpening && freshAppOpening.distinctId !== analytics.distinctId) return;
      return captureNativeAnalytics({
        event: 'startup_path_selected',
        distinctId: analytics.distinctId,
        openedAt,
        uuid: randomUUID(),
        properties: { path, local_setup_telemetry_available: true },
      });
    })
    .catch(() => {});
}

function captureLocalSetup() {
  const observation = localSetupObservation;
  if (
    !observation ||
    appOpeningDeferred ||
    quitting ||
    onboardingCompleted ||
    welcomePassed ||
    remoteConnection
  )
    return;
  const phase = (value) =>
    value === 'error'
      ? 'failed'
      : ['idle', 'preparing', 'starting', 'ready'].includes(value)
        ? value
        : 'unknown';
  const failure =
    (status.phase === 'error' && status.failure) ||
    (status.runtime?.phase === 'error' && status.runtime.failure) ||
    {};
  const code = failure.code ?? failure.errno;
  const properties = {
    runtime_status: phase(status.runtime?.phase),
    startup_status: phase(status.phase),
    setup_available: status.engineReady === true,
    platform: ['darwin', 'win32', 'linux'].includes(process.platform) ? process.platform : 'other',
    ...(code && { failure_code: code }),
    ...(failure.step && { failure_step: failure.step }),
    ...(failure.class && { failure_class: failure.class }),
    ...(failure.exitCode !== undefined && { failure_exit_code: failure.exitCode }),
    ...(failure.httpStatus && { failure_http_status: failure.httpStatus }),
    ...(failure.signal && { failure_signal: failure.signal }),
    ...(failure.syscall && { failure_syscall: failure.syscall }),
  };
  const key = JSON.stringify(properties);
  if (observation.previous === key) return;
  observation.previous = key;
  const openedAt = Date.now();
  const consentVersion = appOpeningConsentVersion;
  void (async () => {
    const saved = await settings.get();
    if (saved.welcome?.usageData !== true) return;
    const analytics = await analyticsConfiguration();
    if (!analytics.enabled || !analytics.distinctId || testInstall) return;
    await captureNativeAnalytics({
      event: 'local_setup_observed',
      distinctId: analytics.distinctId,
      openedAt,
      uuid: randomUUID(),
      properties,
      verifyConsent: () =>
        !quitting &&
        localSetupObservation === observation &&
        appOpeningConsentVersion === consentVersion,
    });
  })().catch(() => {});
}

async function engineRequest(path, options = {}) {
  if (!engineBound) throw new Error('Mute is not ready.');
  /*
   * An aborted engine request used to leave nothing behind: every caller catches it and most of them
   * swallow it, so a request that timed out while the engine was busy preparing the first-run runtime
   * was invisible. The profile of a frozen launch puts 7,658 ms of self time inside undici's teardown
   * of one aborted fetch, and no log line said which request it was. This names it: the method, the
   * path and how long it waited. It is written before the error is rethrown, so the caller's own
   * handling is unchanged.
   */
  const started = Date.now();
  try {
    return await fetch(`${engineOrigin}${path}`, {
      ...options,
      headers: { ...options.headers, ...authenticationHeaders() },
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(5000),
    });
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError')
      void writeDiagnostic(
        `An engine request was aborted after ${Date.now() - started} ms: ` +
          `${options.method ?? 'GET'} ${path}.`,
        { event: 'engine_request_aborted', ms: Date.now() - started },
      ).catch(() => {});
    throw error;
  }
}

function authenticationHeaders() {
  return remoteConnection
    ? { Authorization: `Bearer ${authToken}` }
    : { 'x-mute-desktop-token': authToken };
}

let accessCookieReady = Promise.resolve();

/**
 * An EventSource cannot set a header, so the window takes the access cookie once the engine is up.
 * The request proves the desktop token by header first; only then does the engine hand back the
 * HttpOnly, SameSite=Strict cookie the stream will carry. The value is stored on the app session,
 * so the renderer never sees it.
 */
function adoptAccessCookie() {
  if (remoteConnection || !engineBound) return accessCookieReady;
  const jar = session.fromPartition(clientPartition);
  accessCookieReady = engineRequest('/api/access', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
    .then(async (response) => {
      if (!response.ok) return;
      const header =
        response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? '';
      const pair = /^([^=;]+)=([^;]*)/.exec(header);
      if (!pair) return;
      await jar.cookies.set({
        url: engineOrigin,
        name: pair[1],
        value: pair[2],
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        expirationDate: Math.floor(Date.now() / 1000) + 34_560_000,
      });
    })
    .catch(() => undefined);
  return accessCookieReady;
}

function configureAppSession() {
  const appSession = session.fromPartition(clientPartition);
  if (app.isPackaged)
    appSession.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== 'mainFrame' || !trustedAppURL(details.url)) return callback({});
      const headers = { ...details.responseHeaders };
      const name =
        Object.keys(headers).find((key) => key.toLowerCase() === 'content-security-policy') ??
        'Content-Security-Policy';
      headers[name] = [...(headers[name] ?? []), appContentPolicy];
      callback({ responseHeaders: headers });
    });
  appSession.setPermissionCheckHandler((sender, permission, origin, details) => {
    return (
      (permission === 'notifications' ||
        permission === 'clipboard-sanitized-write' ||
        (permission === 'media' && details.mediaType === 'audio')) &&
      trustedAppURL(origin) &&
      isTrustedAppFrame(sender, details)
    );
  });
  appSession.setPermissionRequestHandler((sender, permission, callback, details) => {
    callback(
      (permission === 'notifications' ||
        permission === 'clipboard-sanitized-write' ||
        (permission === 'media' &&
          details.mediaTypes?.length === 1 &&
          details.mediaTypes[0] === 'audio')) &&
        isTrustedAppFrame(sender, details),
    );
  });
  appSession.on('will-download', saveEngineDownload);
  appSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    for (const key of Object.keys(headers))
      if (['x-mute-desktop-token', 'authorization'].includes(key.toLowerCase()))
        delete headers[key];
    const window = [...engineWindows].find(
      (candidate) => !candidate.isDestroyed() && details.webContentsId === candidate.webContents.id,
    );
    const main = window?.webContents.mainFrame;
    const trustedFrame =
      main &&
      details.frame?.routingId === main.routingId &&
      details.frame?.processId === main.processId &&
      trustedAppURL(main.url);
    if (
      engineBound &&
      new URL(details.url).origin === engineOrigin &&
      window &&
      ((details.resourceType === 'mainFrame' && trustedAppURL(details.url)) || trustedFrame)
    )
      Object.assign(headers, authenticationHeaders());
    callback({ requestHeaders: headers });
  });
}

function showConnectionSettings() {
  if (quitting) return;
  const returnToOnboarding = onboardingSetupOpen;
  captureStartupPath('remote');
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.destroy();
  connectionReturnsToOnboarding = returnToOnboarding;
  connectionSettingsOpen = true;
  return showSettings('server', true);
}

async function checkRemoteConnection(connection) {
  const url = serverOrigin(connection.url);
  const token = serverToken(connection.token);
  knownSecrets.add(token);
  let response;
  try {
    response = await fetch(`${url}/api/session`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError')
      throw new Error(
        'Could not reach your server: no answer in 10 seconds. Check the address and that the server is running.',
      );
    const code = [error?.cause?.code, error?.code].find(
      (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value),
    );
    throw new Error(
      `Could not reach your server${code ? ` (${code})` : ''}. Check its address and HTTPS certificate.`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(
      response.status === 401 || response.status === 403
        ? 'Your server rejected this token. Check its address and authentication token.'
        : `This address did not respond as a Mute server (HTTP ${response.status}).`,
    );
  }
  let account;
  try {
    account = await response.json();
  } catch {}
  if (
    !account ||
    typeof account.user?.id !== 'string' ||
    !account.user.id ||
    account.user.id.length > 200 ||
    typeof account.settings?.onboardingCompleted !== 'boolean'
  )
    throw new Error('This address did not respond as a Mute server.');
  const revision = account.settings.usageDataRevision;
  const usageDataRevision =
    typeof revision === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(revision) ? revision : null;
  return {
    url,
    token,
    owner: account.user.id,
    usageDataRevision,
    analyticsAllowed:
      usageDataRevision !== null &&
      account.settings.usageData === true &&
      account.analytics?.enabled === true,
  };
}

async function startRemote(connection) {
  update({ remote: true, phase: 'starting', message: 'Connecting to your server.' });
  const connected = await checkRemoteConnection(connection);
  if (quitting) return;
  remoteConnection = { url: connected.url, token: connected.token, owner: connected.owner };
  const activeConnection = remoteConnection;
  engineOrigin = connected.url;
  authToken = connected.token;
  engineBound = true;
  adoptAccessCookie();
  enginePreferencesReady = true;
  engineReady = true;
  onboardingCompleted = true;
  welcomePassed = true;
  const id = createHash('sha256').update(`${connected.url}\0${connected.owner}`).digest('hex');
  const directory = join(app.getPath('userData'), 'profiles', 'servers', id);
  clientPartition = `persist:mute-server-${id}`;
  configureAppSession();
  appPreferences = createAppPreferencesStore(join(directory, 'preferences.json'), {
    request: (path, options) => engineRequest(path, options),
    isReady: () => engineBound && !quitting,
  });
  const cursorOwner = `${id.slice(0, 8)}-${id.slice(8, 12)}-4${id.slice(13, 16)}-8${id.slice(17, 20)}-${id.slice(20, 32)}`;
  remoteConnection.cursorOwner = cursorOwner;
  chatReadCursors = createChatReadCursorStore(join(directory, 'chat-read-cursors.json'), {
    owner: async () => cursorOwner,
  });
  update({
    phase: 'ready',
    message: 'Connected to your server.',
    needsServerConnection: false,
    engineReady: true,
    runtime: { phase: 'ready', message: 'Your server is ready.' },
  });
  synchronizeNotifications();
  if (!openedInBackground || openWindow()) showEngine();
  if (connected.analyticsAllowed && !testInstall)
    void analyticsConfiguration()
      .then((analytics) => {
        if (!analytics.enabled || !analytics.distinctId || quitting) return;
        return captureNativeAnalytics({
          event: 'server_connection_verified',
          distinctId: analytics.distinctId,
          openedAt: Date.now(),
          uuid: randomUUID(),
          properties: {},
          verifyConsent: async () => {
            if (quitting || remoteConnection !== activeConnection) return false;
            const current = await checkRemoteConnection(activeConnection);
            return (
              !quitting &&
              remoteConnection === activeConnection &&
              current.owner === connected.owner &&
              current.analyticsAllowed &&
              current.usageDataRevision === connected.usageDataRevision
            );
          },
        });
      })
      .catch(() => {});
  return status;
}

async function saveConnection(input) {
  if (quitting) throw new Error('Mute is closing.');
  if (input !== null) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Enter your server address and authentication token.');
    const connection = await checkRemoteConnection(input);
    input = { ...input, token: connection.token };
  }
  if (!(await confirmRestart())) return;
  await settings.saveConnection(input);
  quitReason = 'connection-save';
  await quit(() => {
    app.relaunch();
    app.exit();
  });
}

function stayAwake(working) {
  engineWorking = working;
  holdAwake();
  refreshTray();
}

function holdAwake() {
  const hold =
    !quitting &&
    (engineWorking ||
      (preferences.keepAwake &&
        Boolean(waiting?.next || waiting?.channels.length) &&
        !powerMonitor.isOnBatteryPower()));
  systemAwake?.set(hold);
  if (hold && awakeBlocker === undefined)
    awakeBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!hold && awakeBlocker !== undefined) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = undefined;
  }
}

async function checkWaiting() {
  const current = engine;
  if (!current || !engineReady || remoteConnection || quitting) return;
  try {
    const response = await engineRequest('/api/desktop/status');
    if (!response.ok) return;
    const value = await response.json();
    if (engine !== current || quitting) return;
    waiting = {
      running: Array.isArray(value.running) ? value.running : [],
      next:
        typeof value.next?.title === 'string' && Number.isFinite(Date.parse(value.next.at))
          ? { title: value.next.title, at: new Date(value.next.at) }
          : null,
      channels: Array.isArray(value.channels)
        ? value.channels.filter((name) => ['telegram', 'whatsapp'].includes(name))
        : [],
    };
  } catch {
    return;
  }
  holdAwake();
  refreshTray();
  return waiting;
}

function watchWaiting() {
  clearTimeout(waitingTimer);
  waitingTimer = setTimeout(() => {
    void checkWaiting()
      .then(updateWhenIdle)
      .catch((error) => void writeDiagnostic(error.message).catch(() => {}))
      .finally(() => {
        if (!quitting) watchWaiting();
      });
  }, 60_000);
  waitingTimer.unref?.();
}

function runTime(at) {
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(at);
  return at.toDateString() === new Date().toDateString()
    ? `at ${time}`
    : `on ${new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(at)} at ${time}`;
}

function workNames(running) {
  return [
    ...new Set(
      running.map((turn) =>
        turn?.task
          ? 'a task'
          : turn?.visible
            ? 'a reply in your chat'
            : turn?.source === 'schedule'
              ? 'a scheduled task'
              : 'a background check',
      ),
    ),
  ];
}

async function stoppedWork() {
  if (!engine || !engineReady || remoteConnection) return '';
  const current = await checkWaiting();
  if (!current)
    return 'Mute could not check its work. Turning off now may stop work in progress, and scheduled tasks won’t run until you open Mute again.';
  const work = workNames(current.running);
  const next =
    current.next && current.next.at.getTime() - Date.now() < 86_400_000
      ? `${current.next.title} won’t run ${runTime(current.next.at)}`
      : '';
  const channels = current.channels.length
    ? `${new Intl.ListFormat('en').format(current.channels.map((name) => (name === 'telegram' ? 'Telegram' : 'WhatsApp')))} won’t get replies`
    : '';
  return [
    work.length ? `Turning off now stops ${new Intl.ListFormat('en').format(work)}.` : '',
    next && channels
      ? `${next}, and ${channels}, until you open Mute again.`
      : next || channels
        ? `${next || channels} until you open Mute again.`
        : '',
  ]
    .filter(Boolean)
    .join(' ');
}

async function turnOff() {
  if (quitting) return;
  const stopping = await stoppedWork();
  if (stopping) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: 'Turn off Mute?',
      detail: stopping,
      buttons: ['Turn Off', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0 || quitting) return;
  }
  quitReason = 'turn-off';
  app.quit();
}

function openWindow() {
  return [setupWindow, ...engineWindows].some((window) => window && !window.isDestroyed());
}

function showStartupError() {
  if (openedInBackground && status.phase === 'error' && !openWindow())
    showSettings('general', true);
}

function closeApp() {
  if (quitting) return;
  quitReason = 'close-app';
  if (!onboardingCompleted) return app.quit();
  for (const window of [setupWindow, ...engineWindows])
    if (window && !window.isDestroyed()) window.close();
}

function appClosed() {
  if (quitting || !onboardingCompleted || openWindow()) return;
  app.dock?.hide();
  void showKeptOnNotice().catch(() => {});
}

async function showKeptOnNotice() {
  if (
    !preferences.notifications ||
    !Notification.isSupported() ||
    (await settings.keptOnNoticeShown())
  )
    return;
  await settings.saveKeptOnNotice();
  const notification = new Notification({
    title: 'Mute is still on',
    icon: notificationIcon,
    body: `Open it or turn it off from the ${process.platform === 'darwin' ? 'menu bar' : 'tray'}.`,
    silent: !preferences.notificationSound,
  });
  displayedNotifications.add(notification);
  notification.on('click', () => {
    if (!quitting) showEngine();
  });
  notification.on('close', () => displayedNotifications.delete(notification));
  notification.on('failed', () => displayedNotifications.delete(notification));
  notification.show();
}

async function updateWhenIdle(current) {
  if (!updates?.ready || quitting || checkingUpdates || macInstallerBusy || openWindow()) return;
  if (
    !remoteConnection &&
    (!current ||
      current.running.length ||
      (current.next && current.next.at.getTime() - Date.now() < 15 * 60_000))
  )
    return;
  void updateEvent('idle-restart', { version: updates.ready.version });
  await rememberState(undefined, true);
  quitReason = 'idle-restart';
  await quit(installUpdate, undefined, true);
}

async function stopEngine() {
  void computerHelper.cancel().catch(() => {});
  waiting = undefined;
  stayAwake(false);
  enginePreferencesReady = false;
  engineReady = false;
  engineListening = false;
  stopNotifications?.();
  stopNotifications = undefined;
  unreadBadge?.stop();
  unreadBadge = undefined;
  if (!engine) return;
  closingEngine = true;
  const child = engine;
  await new Promise((accept, reject) => {
    let finalTimeout;
    const timeout = setTimeout(() => {
      if (child.pid) {
        try {
          process.kill(child.pid, 'SIGKILL');
        } catch {}
      }
      finalTimeout = setTimeout(
        () =>
          reject(new Error('The previous Mute process has not stopped. Quit and reopen the app.')),
        5000,
      );
    }, 20_000);
    child.once('exit', () => {
      clearTimeout(timeout);
      clearTimeout(finalTimeout);
      accept();
    });
    child.kill();
  });
  if (engine === child) engine = undefined;
  closingEngine = false;
}

async function transferWelcome() {
  if (transferringWelcome) return transferringWelcome;
  if (quitting) return;
  transferringWelcome = (async () => {
    const saved = await settings.get().catch(() => undefined);
    const step = welcomeTransferStep({
      enginePreferencesReady,
      onboardingCompleted,
      welcomePassed,
      welcomeContinued: Boolean(saved?.welcome?.continued),
    });
    // Behind the request log, not in the person's face: a first install that dead-ends has to say
    // which of the three answers it gave, or the next run can only report the screen it ended on.
    if (process.env.MUTE_REQUEST_LOG === 'on')
      console.log(
        `[welcome] transfer step=${step} enginePreferencesReady=${enginePreferencesReady} ` +
          `onboardingCompleted=${onboardingCompleted} welcomePassed=${welcomePassed} ` +
          `continued=${Boolean(saved?.welcome?.continued)}`,
      );
    if (step !== 'transfer') return;
    if (!saved) return;
    if (!saved.welcome.acknowledged) {
      const response = await engineRequest('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: engineOrigin },
        body: JSON.stringify({ usageData: saved.welcome.usageData }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => undefined);
        const reason = typeof failure?.error === 'string' ? failure.error.trim() : '';
        throw new Error(
          `Mute could not save your choice (HTTP ${response.status})${reason ? `: ${reason.replace(/[.\s]+$/, '')}` : ''}. Try again.`,
        );
      }
      const result = await response.json();
      if (result.settings?.usageData !== saved.welcome.usageData)
        throw new Error('Mute could not confirm your choice. Try again.');
      await settings.acknowledgeWelcome(saved.welcome);
    }
    if (engineFailure) throw new Error(engineFailure);
    welcomeNavigation = true;
    welcomePassed = true;
    welcomeTransferError = undefined;
    if (computerState?.error?.code === 'MUTE_WSL_REQUIRED') void installWslOnce();
    update({
      phase: engineReady ? 'ready' : 'preparing',
      message: engineReady ? 'Mute is running on your computer.' : status.runtime.message,
      error: undefined,
    });
    if (pendingFeedback || foregroundWindow()) showEngine();
    else if (setupWindow && !setupWindow.isDestroyed()) showEngine({ focus: false });
  })()
    .catch((error) => {
      welcomeTransferError = bounded(error.message);
      update({ phase: 'error', error: welcomeTransferError, message: welcomeTransferError });
      throw error;
    })
    .finally(() => {
      transferringWelcome = undefined;
    });
  return transferringWelcome;
}

async function saveRendererSettings(event, value) {
  if (!isSetup(event) && !isEngine(event)) throw new Error('This action is unavailable.');
  if (quitting) throw new Error('Mute is closing.');
  const allowed = ['theme', 'notifications', 'notificationSound', 'launchAtLogin', 'keepAwake'];
  if (isEngine(event) && value?.onboardingCompleted === true && Object.keys(value).length === 1) {
    if (!remoteConnection) await reconcileLocalSetup(true);
    else if (!(await accountSetupComplete()))
      throw new Error('Finish onboarding before continuing.');
    for (const window of engineWindows) deliverAppLink(window);
    return readDesktopSettings();
  }
  if (isEngine(event) && !onboardingCompleted) allowed.push('onboardingPreferenceStep');
  if (isSetup(event) && !onboardingCompleted) allowed.push('welcome');
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((field) => !allowed.includes(field))
  )
    throw new Error('These settings are not supported.');
  let loginChanged = typeof value.launchAtLogin === 'boolean';
  let previousLogin;
  if (loginChanged) {
    try {
      previousLogin = opensAtLogin();
      setOpenAtLogin(value.launchAtLogin);
      if (opensAtLogin() !== value.launchAtLogin)
        throw new Error(
          'Open at login could not be updated. Check Mute in your computer’s login items, then try again.',
        );
    } catch (error) {
      if (value.onboardingPreferenceStep !== 'complete' || value.launchAtLogin !== true)
        throw error;
      if (typeof previousLogin === 'boolean') {
        try {
          setOpenAtLogin(previousLogin);
        } catch {}
      }
      value = { ...value };
      delete value.launchAtLogin;
      loginChanged = false;
    }
  }
  let saved;
  try {
    saved = await settings.save(value);
  } catch (error) {
    if (loginChanged) {
      try {
        setOpenAtLogin(previousLogin);
      } catch {}
    }
    throw error;
  }
  if (value.welcome?.usageData === false) deferAppOpening();
  if (value.welcome?.continued === false) captureStartupPath('local');
  // The other half of the same race: if the engine finished preparing before this choice reached
  // disk, the engine's own path already asked and got `wait`. The save asks again, so both orders
  // end in the chat instead of only the one where the save happens to arrive first.
  if (value.welcome?.continued === true && !onboardingCompleted && !welcomePassed)
    void transferWelcome().catch(() => {});
  if (onboardingCompleted) nativePreferencesPending = false;
  const confirmNotifications = value.notifications === true && !preferences.notifications;
  applyPreferences(saved);
  if (confirmNotifications) showNotificationConfirmation();
  for (const window of engineWindows) deliverAppLink(window);
  if (!['preparing', 'starting', 'error'].includes(status.phase)) update({ message: 'Ready.' });
  return readDesktopSettings();
}

async function accountSetupComplete() {
  const response = await engineRequest('/api/session');
  if (!response.ok)
    throw new Error(
      `Mute could not read account setup: ${response.status} ${bounded(await response.text()) || response.statusText}`,
    );
  return (await response.json()).settings?.onboardingCompleted === true;
}

async function reconcileLocalSetup(required = false) {
  if (remoteConnection || !engine || !enginePreferencesReady || quitting)
    throw new Error('Local setup is unavailable.');
  const activeEngine = engine;
  const completed = await accountSetupComplete();
  const saved = await settings.get();
  if (quitting || engine !== activeEngine || remoteConnection)
    throw new Error(engineFailure || 'Local setup stopped before it could be checked.');
  const preferencesComplete = saved.onboardingPreferenceStep === 'complete' || saved.launchAtLogin;
  if (required && (!completed || !preferencesComplete))
    throw new Error('Finish onboarding before continuing.');
  if (completed && saved.launchAtLogin && saved.onboardingPreferenceStep !== 'complete')
    await settings.save({ onboardingPreferenceStep: 'complete' });
  if (quitting || engine !== activeEngine || remoteConnection)
    throw new Error(engineFailure || 'Local setup stopped before it could be checked.');
  onboardingCompleted = completed && preferencesComplete;
  nativePreferencesPending = completed && !preferencesComplete;
  if (nativePreferencesPending) {
    welcomePassed = true;
    welcomeNavigation = false;
  }
  updateReadinessNotice();
}

async function finishEnginePreparation() {
  /*
   * The ready path, timed from here. Every call below is marked before and after, and the marks are
   * written synchronously: the block this is measuring began with `phase=ready stage=ready
   * runtime=ready`, which is set in this function, so one of these is what held the loop for 99.2
   * seconds on a first run and no line existed to say which.
   */
  const readyAt = Date.now();
  const mark = (step, edge) =>
    writeDiagnosticSync(`Ready path step. step=${step} edge=${edge} ms=${Date.now() - readyAt}`);
  mark('preferences', 'begin');
  await appPreferences.sync();
  mark('preferences', 'end');
  if (quitting || !engine) throw new Error(engineFailure || 'Mute is closing.');
  mark('reconcileLocalSetup', 'begin');
  await reconcileLocalSetup();
  mark('reconcileLocalSetup', 'end');
  if (quitting || !engine) throw new Error(engineFailure || 'Mute is closing.');
  engineReady = true;
  sendComputerState();
  if (computerState?.error?.code === 'MUTE_WSL_REQUIRED') void installWslOnce();
  update({
    phase: 'ready',
    stage: 'ready',
    message: 'Mute is running on your computer.',
    progress: undefined,
    secondsLeft: undefined,
    engineReady: true,
  });
  mark('transferWelcome', 'begin');
  if (!welcomeTransferError) await transferWelcome().catch(() => {});
  mark('transferWelcome', 'end');
  if (welcomeTransferError)
    update({ phase: 'error', error: welcomeTransferError, message: welcomeTransferError });
  // The other half of the gate: the window was held back while the engine started, so the one
  // Place that knows the engine is ready has to open it. Same question, same answer.
  if (pastWelcome({ onboardingCompleted, welcomePassed })) {
    mark('showEngine', 'begin');
    /*
     * Not awaited, which is how it was: awaiting here would make the window's first paint part of
     * the startup chain. The end mark rides the promise instead, so the line is written when the
     * call settles without changing when anything else runs.
     */
    const shown =
      pendingFeedback || foregroundWindow()
        ? showEngine()
        : setupWindow && !setupWindow.isDestroyed()
          ? showEngine({ focus: false })
          : undefined;
    void shown?.then(
      () => mark('showEngine', 'end'),
      () => mark('showEngine', 'error'),
    );
  }
  mark('synchronizeNotifications', 'begin');
  synchronizeNotifications();
  mark('synchronizeNotifications', 'end');
  mark('updateReadinessNotice', 'begin');
  updateReadinessNotice();
  mark('updateReadinessNotice', 'end');
  mark('checkWaiting', 'begin');
  void checkWaiting();
  mark('checkWaiting', 'end');
  return status;
}

function preloadPendingUpdate() {
  if (!pendingPreload || !computerState?.environment) return;
  const assets = pendingPreload;
  pendingPreload = undefined;
  void preloadUpdateImages(assets);
}

function reportUpdateStatus(phase, progress) {
  if (['checking', 'preparing', 'downloading'].includes(phase)) updateStep = phase;
  const percent = Number.isFinite(progress)
    ? Math.min(100, Math.max(0, Math.floor(progress * 100)))
    : undefined;
  if (phase === updatePhase && percent === updateProgress) return;
  updatePhase = phase;
  updateProgress = percent;
  refreshUpdateMenu();
}

function publicUpdateStatus() {
  return {
    phase: updatePhase,
    checking: Boolean(checkingUpdates),
    ...(updateProgress === undefined ? {} : { progress: updateProgress }),
    ...(updates?.ready ? { readyVersion: updates.ready.version } : {}),
    ...(dismissedUpdateVersion ? { dismissedVersion: dismissedUpdateVersion } : {}),
    ...(updateFailure ? { failure: { ...updateFailure } } : {}),
  };
}

function updateFailureDetails(error) {
  const parts = [];
  const seen = new Set();
  for (
    let current = error;
    current && parts.length < 3 && !seen.has(current);
    current = current.cause
  ) {
    seen.add(current);
    let text = String(current.message || 'The update operation failed.').slice(0, 8000);
    const start = text.indexOf('{');
    let details;
    if (start >= 0) {
      try {
        details = JSON.parse(text.slice(start));
      } catch {}
      text = text.slice(0, start);
      for (const key of ['reason', 'message'])
        if (typeof details?.[key] === 'string') text += ` ${details[key]}`;
    }
    const value = bounded(current.code ?? details?.code);
    const code =
      /^-?\d{1,5}$/.test(value) ||
      [
        'EACCES',
        'EPERM',
        'ENOENT',
        'ENOSPC',
        'EBUSY',
        'EEXIST',
        'EIO',
        'EROFS',
        'ECONNRESET',
        'ECONNREFUSED',
        'ECONNABORTED',
        'ENOTFOUND',
        'EAI_AGAIN',
        'ETIMEDOUT',
        'ABORT_ERR',
        'ERR_ABORTED',
        'ERR_INVALID_URL',
        'ERR_SOCKET_CLOSED',
        'ERR_STREAM_PREMATURE_CLOSE',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT',
        'UND_ERR_BODY_TIMEOUT',
        'UND_ERR_SOCKET',
        'MUTE_RUNTIME_STOP_FAILED',
        'MUTE_WSL_REQUIRED',
        'RUNTIME_ARCHIVE_REQUIRED',
      ].includes(value)
        ? `${value}: `
        : '';
    const status = [current.status, current.statusCode, details?.status, details?.statusCode].find(
      (value) => Number.isInteger(value) && value >= 100 && value <= 599,
    );
    const message = bounded(text, 8000)
      .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '<redacted>')
      .replace(/\b(?:authorization|cookie|set-cookie)\s*:[^\r\n]+/gi, '<redacted>')
      .replace(
        /\b(?:[a-z_-]*(?:password|secret|token|credential|key)|passwd|pwd)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
        '<redacted>',
      )
      .replace(/https?:\/\/[^\s<>"']+/gi, '<url>')
      .replace(/'[^'\r\n]*[\\/][^'\r\n]*'|"[^"\r\n]*[\\/][^"\r\n]*"/g, '<path>')
      .replace(/(?:[A-Z]:[\\/]|\\\\)[^\r\n<>"']+/gi, '<path>')
      .replace(/(?<![\w<>])\/[^/\s:'"<>][^\r\n:'"<>]*/g, '<path>')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<address>')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b(?::\d{1,5})?(?:[/?#][^\s<>"']*)?/g, '<host>')
      .replace(
        /\[?(?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}(?:%[a-z0-9_.-]+)?\]?(?::\d{1,5})?(?:[/?#][^\s<>"']*)?/gi,
        '<host>',
      )
      .replace(
        /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}\b(?::\d{1,5})?(?:[/?#][^\s<>"']*)?/gi,
        '<host>',
      )
      .replace(/\blocalhost(?::\d{1,5})?/gi, '<host>')
      .replace(/(\b(?:ENOTFOUND|EAI_AGAIN)\s+)[^\s,;]+/g, '$1<host>')
      .replace(/[A-Za-z0-9+/_=-]{24,}/g, '<redacted>');
    parts.push(`${code}${message}${status ? ` (HTTP ${status})` : ''}`);
  }
  return parts.join(' ').slice(0, 2000);
}

async function openUpdateDownload() {
  while (!installingUpdate) {
    try {
      await shell.openExternal('https://nod.n8n.io/docs/get-started/install-desktop/');
      return;
    } catch (error) {
      const detail = updateFailureDetails(error);
      await updateEvent('download-page-failed', { message: detail });
      const { response } = await dialog.showMessageBox({
        type: 'info',
        message: 'Mute could not open the download page.',
        detail: `${detail}\n\nhttps://nod.n8n.io/docs/get-started/install-desktop/`,
        buttons: ['Try again', quitting ? 'Quit Mute' : 'Not now'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (response !== 0) return;
    }
  }
}

function publishUpdateStatus() {
  const value = publicUpdateStatus();
  for (const window of engineWindows)
    if (!window.isDestroyed()) window.webContents.send('mute:updates:status', value);
}

function waitForMacInstaller() {
  if (!macInstallerBusy || quitting) return Promise.resolve();
  if (macInstallerWait) return macInstallerWait;
  let waiting;
  waiting = (async () => {
    while (!quitting && macInstallerBusy) {
      const running = await macInstallerRunning('dev.mute.desktop.ShipIt').catch(() => true);
      if (!running) {
        macInstallerBusy = false;
        break;
      }
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        timer.unref?.();
      });
    }
  })().finally(() => {
    if (macInstallerWait === waiting) macInstallerWait = undefined;
    refreshUpdateMenu();
  });
  macInstallerWait = waiting;
  refreshUpdateMenu();
  return waiting;
}

function updateMenuLabel() {
  return macInstallerBusy
    ? 'Waiting for update installer…'
    : updatePhase === 'downloading' && updateProgress !== undefined
      ? `Downloading update… ${updateProgress}%`
      : {
          checking: 'Checking for updates…',
          preparing: 'Preparing update…',
          downloading: 'Downloading update…',
        }[updatePhase] || (updateFailure ? 'Update Failed. Try Again…' : 'Check for Updates…');
}

function restartMenuLabel() {
  return updates?.ready ? `Restart to update to ${updates.ready.version}…` : 'Restart to update…';
}

function trayStatus() {
  if (remoteConnection) return 'Connected to your server';
  if (status.phase === 'error') return 'Mute needs attention';
  if (status.phase === 'updating') return 'Mute is updating';
  if (status.phase !== 'ready' || !engineReady) return 'Mute is starting';
  return engineWorking ? 'Mute is working' : 'Mute is on';
}

function refreshTray() {
  if (!tray || quitting) return;
  const items = [
    { label: trayStatus(), enabled: false },
    ...(waiting?.next
      ? [
          {
            label: `Next: ${waiting.next.title.slice(0, 40)} ${runTime(waiting.next.at)}`,
            enabled: false,
          },
        ]
      : []),
    { type: 'separator' },
    { label: 'Open Mute', click: showEngine },
    { label: 'Settings…', click: () => showSettings() },
    { label: 'Report bug…', click: showFeedback },
    {
      label: updateMenuLabel(),
      enabled: Boolean(updates) && !checkingUpdates && !macInstallerBusy,
      click: () => void checkForUpdates(),
    },
    {
      label: restartMenuLabel(),
      visible: Boolean(updates?.ready),
      enabled: Boolean(updates?.ready) && !checkingUpdates && !macInstallerBusy,
      click: () => void checkForUpdates(true, true),
    },
    ...(process.platform === 'win32'
      ? [{ label: 'Replay onboarding…', click: replayOnboarding }]
      : []),
    { type: 'separator' },
    { label: 'Turn Off Mute', click: () => void turnOff() },
  ];
  const key = JSON.stringify(items.map(({ label, enabled, visible }) => [label, enabled, visible]));
  if (key === trayKey) return;
  trayKey = key;
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function refreshUpdateMenu() {
  if (quitting) return;
  const label = updateMenuLabel();
  const item = Menu.getApplicationMenu?.()?.getMenuItemById('desktop-update');
  if (item) {
    item.label = label;
    item.enabled = Boolean(updates) && !checkingUpdates && !macInstallerBusy;
  }
  const restartLabel = restartMenuLabel();
  const restartItem = Menu.getApplicationMenu?.()?.getMenuItemById('desktop-restart');
  if (restartItem) {
    restartItem.label = restartLabel;
    restartItem.visible = Boolean(updates?.ready);
    restartItem.enabled = Boolean(updates?.ready) && !checkingUpdates && !macInstallerBusy;
  }
  refreshTray();
  publishUpdateStatus();
}

async function checkForUpdates(manual = true, restartReady = false, confirmed = false) {
  if (!updates || quitting) return;
  if (checkingUpdates) {
    if (manual) updateRequestedManually = true;
    if (restartReady) updateRestartRequested = true;
    if (confirmed) updateRestartConfirmed = true;
    return checkingUpdates;
  }
  if (macInstallerBusy) {
    updateRequestedManually = manual;
    updateRestartRequested = restartReady;
    updateRestartConfirmed = confirmed;
    let waiting;
    waiting = waitForMacInstaller()
      .then(() => {
        if (quitting) return;
        if (checkingUpdates === waiting) checkingUpdates = undefined;
        return checkForUpdates(
          updateRequestedManually,
          updateRestartRequested && Boolean(updates.ready),
          updateRestartConfirmed,
        );
      })
      .finally(() => {
        if (checkingUpdates === waiting) checkingUpdates = undefined;
        refreshUpdateMenu();
      });
    checkingUpdates = waiting;
    refreshUpdateMenu();
    return waiting;
  }
  updateRequestedManually = manual;
  updateRestartConfirmed = confirmed;
  updateStep = 'checking';
  const release = () => {
    if (checkingUpdates === checking) checkingUpdates = undefined;
    refreshUpdateMenu();
  };
  const checking = (async () => {
    let restarting = false;
    while (!quitting) {
      try {
        if (restarting) {
          await updates.restart();
          return;
        }
        const previousVersion = updates.ready?.version;
        if (!restartReady)
          void updateEvent('check-started', {
            trigger: updateRequestedManually ? 'manual' : 'automatic',
          });
        const candidate = restartReady ? updates.ready : await updates.check();
        if (!restartReady)
          void updateEvent('check-finished', { ready: candidate?.version ?? 'none' });
        updateFailure = undefined;
        if (quitting) return;
        if (!candidate) {
          if (updateRequestedManually)
            await dialog.showMessageBox({ message: 'Mute is up to date.', buttons: ['OK'] });
          return;
        }
        if (candidate.command) {
          await announcePackageUpdate(candidate);
          return;
        }
        if (!updateRequestedManually) {
          if (candidate.version !== previousVersion) await notifyUpdate(candidate);
          if (!updateRequestedManually || quitting) return;
        }
        if (!updateRestartConfirmed) {
          const { response } = await dialog.showMessageBox({
            message: `Mute ${candidate.version} is ready.`,
            buttons: ['Restart', 'Later'],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          });
          void updateEvent('prompt', {
            version: candidate.version,
            response: response === 0 ? 'restart' : 'later',
          });
          if (response !== 0 || quitting) return;
        }
        restarting = true;
        await updates.restart();
        return;
      } catch (error) {
        if (quitting) return;
        const phase = restarting ? 'restart' : updateStep;
        const message = updateFailureDetails(error);
        if (
          updateRequestedManually ||
          updateFailure?.phase !== phase ||
          updateFailure?.message !== message
        )
          updateFailure = { id: ++nextUpdateFailureId, phase, message };
        publishUpdateStatus();
        await updateEvent('error', {
          phase,
          message,
        });
        if (quitting) return;
        if (!updateRequestedManually && !restarting) throw error;
        const { response } = await dialog.showMessageBox({
          type: 'info',
          message: restarting ? 'Couldn’t restart Mute' : 'Couldn’t update Mute',
          detail: `${message}\n\nYou can keep using Mute.`,
          buttons: [restarting ? 'Retry restart' : 'Try again', 'Download Mute', 'Not now'],
          defaultId: 2,
          cancelId: 2,
          noLink: true,
        });
        if (response === 1 && !quitting) await openUpdateDownload();
        if (response !== 0 || quitting) return;
      }
    }
  })()
    .finally(() => diagnosticWrites)
    .finally(release);
  checkingUpdates = checking;
  refreshUpdateMenu();
  return checking;
}

async function announcePackageUpdate(candidate) {
  if (updateRequestedManually) {
    const { response } = await dialog.showMessageBox({
      message: `Mute ${candidate.version} is available.`,
      detail: `Update Mute from a terminal:\n\n${candidate.command}`,
      buttons: ['Copy command', 'OK'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) clipboard.writeText(candidate.command);
    return;
  }
  if (candidate.version === (await settings.announcedPackageVersion())) return;
  if ((await notifyUpdate(candidate)) === 'shown')
    await settings.saveAnnouncedPackageVersion(candidate.version);
}

async function notifyUpdate(candidate) {
  let { notifications } = await settings.get();
  if (!notifications || !Notification.isSupported() || quitting || focusedEngineWindow())
    return false;
  const quietTime = isQuietTime((await appPreferences.get()).preferences);
  ({ notifications } = await settings.get());
  if (quietTime || !notifications || quitting || focusedEngineWindow()) return 'quiet';
  const notification = new Notification({
    silent: !preferences.notificationSound,
    title: `Mute ${candidate.version} is ${candidate.command ? 'available' : 'ready'}`,
    icon: notificationIcon,
    body: candidate.command
      ? `Run ${candidate.command} in a terminal.`
      : 'Restart Mute to use the new version.',
  });
  displayedNotifications.add(notification);
  notification.on('show', () => {
    if (
      !displayedNotifications.has(notification) ||
      !notifications ||
      quitting ||
      focusedEngineWindow()
    )
      notification.close();
  });
  notification.on('click', () => {
    if (quitting) return;
    if (candidate.command) {
      const current = checkingUpdates;
      void (current
        ? current.then(
            () => checkForUpdates(true),
            () => checkForUpdates(true),
          )
        : checkForUpdates(true));
    } else if (checkingUpdates || updates?.ready) void checkForUpdates(true, true);
  });
  notification.on('close', () => displayedNotifications.delete(notification));
  notification.on('failed', () => displayedNotifications.delete(notification));
  notification.show();
  return 'shown';
}

async function preloadUpdateImages(assets, signal) {
  const { preloadRuntimeImages } = await import(
    pathToFileURL(join(engineRoot, 'desktop/runtime/index.mjs')).href
  );
  await preloadRuntimeImages({ dataRoot: profileRoot, assets, signal }).catch(
    (error) => void writeDiagnostic(error.message).catch(() => {}),
  );
}

async function restartForUpdate() {
  if (quitting) return;
  if (macInstallerBusy) await waitForMacInstaller();
  if (quitting) return;
  void updateEvent('restart-requested', { version: updates?.ready?.version });
  if (!(await confirmRestart())) return updateEvent('restart-deferred');
  update({ phase: 'updating', message: 'Updating…' });
  const window = [engineWindow, setupWindow].find((item) => item && !item.isDestroyed());
  if (engineWindow && !engineWindow.isDestroyed()) engineWindow.show();
  else await showSettings('general', true);
  await rememberState(window);
  quitReason = 'restart-requested';
  await quit(installUpdate, undefined, true);
}

async function rememberState(window, hidden = false) {
  session.fromPartition(clientPartition).flushStorageData();
  const state = JSON.stringify({
    version: updates?.ready?.version,
    hidden,
    path: URL.parse(window?.webContents.getURL() ?? '')?.pathname,
    bounds: window?.getNormalBounds(),
    maximized: window?.isMaximized(),
    port: remoteConnection ? undefined : Number(URL.parse(engineOrigin)?.port) || undefined,
  });
  await mkdir(profileRoot, { recursive: true, mode: 0o700 })
    .then(() => writeFile(resumePath, state, { mode: 0o600 }))
    .catch(() => {});
}

async function openedDuringUpdateRestart() {
  if (process.platform !== 'darwin' || !app.isPackaged || testInstall) return false;
  const running = await macInstallerRunning('dev.mute.desktop.ShipIt').catch(async (error) => {
    await updateEvent('installer-check-failed', { code: error.code, signal: error.signal });
  });
  macInstallerBusy = running !== false;
  if (!running) return false;
  const version = await resumeRead.then((text) => JSON.parse(text).version).catch(() => undefined);
  const restart = typeof version === 'string' && version !== app.getVersion();
  await updateEvent('installer-running', { restart });
  return restart;
}

async function resumeState() {
  const text = await resumeRead;
  if (text === undefined) return;
  await rm(resumePath, { force: true }).catch(() => {});
  try {
    const saved = JSON.parse(text);
    if (typeof saved.version === 'string' && /^\d+\.\d+\.\d+$/.test(saved.version))
      void updateEvent('installed', {
        expected: saved.version,
        running: app.getVersion(),
        applied: saved.version === app.getVersion(),
      });
    resumeHidden = saved.hidden === true;
    pendingAppPath ||= appOpenPath(`mute://open${saved.path}`, appPages) || undefined;
    if (Number.isInteger(saved.port) && saved.port > 1023 && saved.port < 65536)
      resumePort = saved.port;
    const { x, y, width, height } = saved.bounds;
    if (
      [x, y, width, height].every(Number.isInteger) &&
      screen
        .getAllDisplays()
        .some(
          ({ workArea: area }) =>
            x < area.x + area.width &&
            x + width > area.x &&
            y < area.y + area.height &&
            y + height > area.y,
        )
    )
      resumeWindow = { bounds: { x, y, width, height }, maximized: saved.maximized === true };
  } catch {}
}

async function confirmRestart() {
  if (!engine) return true;
  let running;
  try {
    const response = await engineRequest('/api/desktop/status');
    if (response.ok) running = (await response.json()).running;
  } catch {}
  if (Array.isArray(running) && !running.length) return true;
  const work = Array.isArray(running) ? workNames(running) : [];
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: work.length ? 'Mute is still working.' : 'Mute could not check its current work.',
    detail: work.length
      ? `Restarting now stops ${new Intl.ListFormat('en').format(work)}. You can ask Mute to continue afterwards.`
      : 'Restarting now may stop a task in progress.',
    buttons: ['Restart now', 'Later'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0 && !quitting;
}

async function installUpdate({ relaunch = true } = {}) {
  const version = updates?.ready?.version;
  if (process.platform === 'win32') {
    await updateEvent('install-started', { method: 'windows-installer', version });
    await startWindowsInstall({
      directory: join(windowsUpdates, updates.ready.version),
      appPath: process.execPath,
      pid: process.pid,
      systemRoot: process.env.SystemRoot,
      relaunch,
    });
    await updateEvent('installer-launched', { version });
    installingUpdate = true;
    app.exit();
    return;
  }
  if (process.platform === 'linux') {
    await updateEvent('install-started', { method: 'flatpak', version });
    const child = spawn('flatpak-spawn', ['--latest-version', '--directory=/', 'nod'], {
      detached: true,
      stdio: 'ignore',
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    installingUpdate = true;
    app.exit();
    return;
  }
  await updateEvent('quit-and-install', { version });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      autoUpdater.removeListener('error', failed);
      app.removeListener('before-quit', accepted);
    };
    const failed = (error) => {
      cleanup();
      installingUpdate = false;
      void updateEvent('error', { phase: 'install', message: updateFailureDetails(error) });
      reject(error);
    };
    const accepted = () => {
      cleanup();
      resolve();
    };
    autoUpdater.once('error', failed);
    app.once('before-quit', accepted);
    installingUpdate = true;
    try {
      autoUpdater.quitAndInstall();
    } catch (error) {
      failed(error);
    }
  });
}

const quitInstallDeadlineMs = Number(process.env.MUTE_QUIT_INSTALL_DEADLINE_MS || 10_000);

/*
 * Filled in when the profile is running, and called first in `quitApp`.
 *
 * The harness ends a failed run with `--quit`, so a profiler that only wrote on a clean exit wrote
 * nothing in exactly the run it was added for: the first profile run reached the app, started the
 * profiler, failed the walk, was quit, and left one line and no profile. This is the path that has
 * to flush, and it is bounded so a quit never waits on an instrument.
 */
let flushMainProfile = async () => {};

async function quitApp() {
  /*
   * The flush is bounded so a quit never waits on an instrument - but a bound that expires in
   * silence is the same defect as an instrument that writes nothing: run 53268059961 set
   * MUTE_MAIN_PROFILE=1, the profiler started, the harness quit the app, and the startup log held
   * one line and no profile on both phases. A three-second race that loses writes nothing down, so
   * the run reads as though a profile was taken. It now says which of the two happened.
   */
  const flushed = await Promise.race([
    flushMainProfile()
      .then(() => true)
      .catch(() => false),
    new Promise((resolve) => setTimeout(() => resolve(false), 3_000)),
  ]);
  if (!flushed)
    writeDiagnosticSync(
      'Main thread profile: the flush did not finish within 3 s of the quit, so this launch has no profile.',
    );
  if (installUpdateOnQuit && process.platform === 'win32' && updates?.ready) {
    /*
     * Installing an update can stop without ever saying so: the launcher fails to start, or the
     * failure dialog waits for a click nobody gives on a machine with no one in front of it. The
     * quit then never finishes and the app keeps running, which a quit request must never do.
     *
     * One bound covers the whole branch - the install, the catch and the dialog it opens - so there
     * is no second deadline inside installUpdate to reason about. Ten seconds is what a person will
     * wait after closing the window; an install that needs longer finishes on the next launch.
     */
    const installed = await Promise.race([
      quit(() => installUpdate({ relaunch: false }), undefined, true).then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), quitInstallDeadlineMs)),
    ]);
    if (installed) return;
    await writeDiagnostic(
      `The update did not finish installing within ${quitInstallDeadlineMs} ms. The step was: ${quitStep}. ` +
        'Mute is quitting anyway.',
    ).catch(() => {});
    app.exit();
    return;
  }
  await quit(() => app.exit());
}

// The whole chain has one bound, because every await inside it was unbounded: the engine stop, the
// database flush and the chat cursor flush run in sequence, and finishQuit can fall into a dialog
// nobody is there to answer. Thirty seconds is generous for a quit that works - these steps take
// milliseconds on an idle machine, and the Windows check allows 35 - and short enough that a window
// that will not close becomes an exit rather than a wait. The line names the last step entered, so
// the next run says which await held it instead of only saying that one did.
const QUIT_DEADLINE_MS = 30_000;
let quitStep = 'not started';

function boundQuit() {
  const timer = setTimeout(() => {
    void (async () => {
      await writeDiagnostic(
        `Mute did not finish shutting down within ${QUIT_DEADLINE_MS / 1000}s. ` +
          `The step that did not return was: ${quitStep}. Exiting anyway.`,
      ).catch(() => {});
      app.exit();
    })();
  }, QUIT_DEADLINE_MS);
  return () => clearTimeout(timer);
}

async function quit(complete, failure = 'Mute could not finish shutting down.', update = false) {
  quitting = true;
  const release = boundQuit();
  try {
    quitStep = 'the quit diagnostic';
    void writeDiagnostic(`Mute is quitting. reason=${quitReason}`).catch(() => {});
    quitStep = 'closing the startup feedback';
    startupFeedback.close();
    stayAwake(false);
    systemAwake?.close();
    quitStep = 'persisting the zoom factor';
    await persistCurrentZoomFactor().catch(
      (error) => void writeDiagnostic(error.message).catch(() => {}),
    );
    quitStep = 'the zoom factor write';
    await zoomPersistence;
    stopWakeMonitor?.();
    stopUpdateChecks?.();
    quitStep = 'disposing the updater';
    const stoppingUpdates = updates?.dispose();
    updateReadinessNotice();
    stopNotifications?.();
    unreadBadge?.stop();
    unreadBadge = undefined;
    for (const notification of displayedNotifications) notification.close();
    await stoppingUpdates;
    quitStep = 'flushing the chat read cursors';
    await chatReadCursors.flush().catch(() => {});
    quitStep = 'finishing the quit';
    await finishQuit(complete, failure, update);
  } finally {
    release();
  }
}

async function removeAllData() {
  if (quitting) return;
  if (remoteConnection) return replayOnboarding();
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: 'Remove all data and start over?',
    detail:
      'This permanently deletes your conversations, unsent drafts, files, memory, saved logins, cards, model and app connections, and settings from this computer. You cannot undo this.\n\nMute stays installed and restarts automatically. You will need to complete setup again.',
    buttons: ['Remove all data', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0 || quitting) return;
  quitReason = 'remove-all-data';
  await quit(async () => {
    const { removeProfile } = await import(
      pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'index.mjs')).href
    );
    setOpenAtLogin(false);
    const browser = session.fromPartition('persist:nod-app');
    await browser.clearStorageData();
    await browser.clearCache();
    await removeProfile({ dataRoot: profileRoot, resourcesPath: engineRoot });
    app.relaunch();
    app.exit();
  }, 'Mute could not remove all its data.');
}

async function finishQuit(complete, failure, update = false) {
  while (true) {
    let installing = false;
    try {
      quitStep = 'disposing the artifact files';
      await disposeArtifactFiles?.();
      quitStep = 'closing the lifecycle';
      await lifecycle.close();
      installing = update;
      quitStep = installing ? 'installing the update' : 'exiting the app';
      await complete();
      return;
    } catch (error) {
      const detail = updateFailureDetails(error);
      await writeDiagnostic(detail).catch(() => {});
      // A dialog with nobody to answer it is what held the process: the deadline above now names
      // this step, and the retry loop below is bounded by it like everything else here.
      quitStep = `asking what to do after: ${detail}`;
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: installing ? 'Mute could not install the update.' : failure,
        detail: `${detail}\n\n${installing ? 'Mute has stopped. Try the installation again or download Mute.' : 'Try again to finish quitting.'}`,
        buttons: installing
          ? ['Retry installation', 'Download Mute', 'Quit without updating']
          : ['Try again', 'Quit anyway'],
        defaultId: installing ? 2 : 0,
        cancelId: installing ? 2 : 0,
        noLink: true,
      });
      if (installing && response === 1) await openUpdateDownload();
      if (installing && response !== 0) {
        app.exit();
        return;
      }
      if (response === 1) {
        app.exit();
        return;
      }
    }
  }
}

async function validateStart() {
  await settings.get();
  if (quitting) throw new Error('Mute is closing.');
}

async function startEngine({ database, signal }) {
  void writeDiagnostic('Starting the background service.', { event: 'engine_start' }).catch(
    () => {},
  );
  if (engineFailure) throw new Error(engineFailure);
  if (engine && enginePreferencesReady) return finishEnginePreparation();
  if (engine) {
    if (!(await confirmRestart()))
      throw Object.assign(new Error('Restart Mute when it finishes its current work.'), {
        code: 'MUTE_RESTART_DEFERRED',
      });
    await stopEngine();
  }
  if (quitting) throw new Error('Mute is closing.');
  const startup = setupWindow;
  if (startup && pendingRenderers.has(startup)) await setupWindowLoaded;
  if (quitting || signal.aborted) throw new Error('Mute is closing.');
  if (startup?.isDestroyed() || status.windowError)
    throw new Error('Mute could not open setup. Reopen the window, then try again.');
  const port = await availablePort(resumePort).catch(() => availablePort());
  if (quitting || signal.aborted) throw new Error('Mute is closing.');
  engineBound = false;
  authToken = randomBytes(32).toString('base64url');
  knownSecrets.add(authToken);
  engineOrigin = `http://127.0.0.1:${port}`;
  /*
   * Written down here, before the engine answers, because this is the only moment the address is
   * known and the only place it is decided. The startup log cannot carry it: `writeDiagnostic`
   * redacts every URL by design. A check that needs to tell the chat window from the setup document
   * reads this file rather than guessing from a page's shape.
   */
  try {
    writeEngineOrigin(profileRoot, engineOrigin);
  } catch (error) {
    void writeDiagnostic(`The engine address could not be written down: ${String(error)}`, {
      event: 'engine_origin_unwritten',
    }).catch(() => {});
  }
  update({
    phase: 'starting',
    stage: 'storage',
    message: 'Unlocking your saved API keys…',
    unlockingKeys: true,
  });
  await new Promise((accept) => setTimeout(accept, 50));
  if (quitting || signal.aborted) throw new Error('Mute is closing.');
  const providerEnvironment = await settings.environment();
  const owner = await profileOwner();
  if (providerEnvironment.MUTE_VAULT_KEY) knownSecrets.add(providerEnvironment.MUTE_VAULT_KEY);
  knownSecrets.add(database.url);
  const { computerNames, workspaceBudget } = await import(
    pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'index.mjs')).href
  );
  const workspaceLimits = workspaceBudget();
  const containers = computerNames(profileRoot);
  const { muteBuild } = JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8'));
  const tracesToken =
    typeof muteBuild?.tracesToken === 'string'
      ? muteBuild.tracesToken
      : process.env.MUTE_TRACES_TOKEN;
  if (tracesToken) knownSecrets.add(tracesToken);
  const analytics = await analyticsConfiguration().catch(() => ({ enabled: false }));
  const build = buildIdentity(muteBuild);
  const started = Date.now();
  const environment = {
    ...baseEnvironment(),
    DATABASE_URL: database.url,
    BROWSER_CONTAINER: containers.browser,
    WORKSPACE_CONTAINER: containers.workspace,
    MUTE_WORKSPACE_MEMORY: workspaceLimits.memory,
    MUTE_WORKSPACE_CPUS: workspaceLimits.cpus,
    ...providerEnvironment,
    NODE_ENV: 'production',
    PORT: String(port),
    MUTE_DESKTOP: 'true',
    MUTE_HOST: '127.0.0.1',
    MUTE_APP_VERSION: app.getVersion(),
    ...(build.appRelease ? { MUTE_APP_RELEASE: build.appRelease } : {}),
    ...(build.appModified === null ? {} : { MUTE_APP_MODIFIED: String(build.appModified) }),
    MUTE_ELECTRON_VERSION: process.versions.electron,
    MUTE_OS_VERSION: process.getSystemVersion(),
    MUTE_DESKTOP_OWNER_ID: owner,
    MUTE_DESKTOP_AUTH_TOKEN: authToken,
    MUTE_ANALYTICS_ENABLED: String(!testInstall && analytics.enabled),
    MUTE_ANALYTICS_ENVIRONMENT: analyticsEnvironment(muteBuild),
    MUTE_PUBLIC_URL: engineOrigin,
    MUTE_DATA_ROOT: profileRoot,
    MUTE_WEB_ROOT: join(engineRoot, 'dist', 'web'),
    ...(process.env.MUTE_FEEDBACK_URL === '' ? { MUTE_FEEDBACK_ENABLED: 'false' } : {}),
    ...(tracesToken ? { MUTE_TRACES_TOKEN: tracesToken } : {}),
    PI_CODING_AGENT_DIR: join(profileRoot, 'pi'),
  };
  if (quitting || signal.aborted) throw new Error('Mute is closing.');
  update({
    phase: 'starting',
    message: 'Starting Mute.',
    needsRuntimeArchive: false,
    unlockingKeys: false,
  });
  let step;
  let deadline = started + 600_000;
  const child = utilityProcess.fork(join(engineRoot, 'desktop', 'main', 'engine.mjs'), [], {
    cwd: engineRoot,
    env: environment,
    stdio: 'pipe',
    serviceName: 'Mute engine',
  });
  engine = child;
  child.on('message', (message) => {
    if (engine === child && message?.type === 'mute-ready' && message.port === port) {
      engineBound = true;
      adoptAccessCookie();
      deadline = Date.now() + 120_000;
    }
    if (engine === child && message?.type === 'nod-starting') {
      const next = startupEventFacts(undefined, { step: message.step }).step;
      if (next && next !== step) {
        step = next;
        if (step !== 'loading') deadline = Date.now() + 120_000;
        void writeDiagnostic(
          `Background service step: ${step} after ${((Date.now() - started) / 1000).toFixed(1)}s.`,
        ).catch(() => {});
      }
    }
    if (engine === child && message?.type === 'nod-trash') void moveToTrash(child, message);
    if (engine === child && message?.type === 'nod-computer') void answerComputer(child, message);
    if (
      engine === child &&
      !closingEngine &&
      !quitting &&
      message?.type === 'mute-working' &&
      typeof message.working === 'boolean'
    )
      stayAwake(message.working);
  });
  // The engine's provider lines are the only evidence of which road answered and with what
  // Status. They were drained and thrown away, so a failed turn read as "every provider is
  // Busy" with nothing behind it; this keeps them in the profile's logs folder, redacted.
  const engineLog = createEngineLog({ directory: join(profileRoot, 'logs') });
  child.stdout?.on('data', (chunk) => engineLog.write(chunk));
  child.stderr?.on('data', (chunk) => engineLog.write(chunk));
  let diagnostics = '';
  let failure = '';
  child.stderr?.on('data', (chunk) => {
    if (enginePreferencesReady && engineReady) return;
    diagnostics = (diagnostics + chunk.toString()).slice(-4000);
    const lines = diagnostics.split('\n');
    diagnostics = lines.pop() || '';
    for (const line of lines)
      if (
        /^(?:Error|TypeError|SyntaxError|ReferenceError|RangeError)(?::| \[)/.test(line) &&
        !line.includes('{')
      ) {
        failure = line.replace(/^\w+(?: \[[^\]]*\])?: /, '').replace(/https?:\/\/\S+/g, '<url>');
        void writeDiagnostic(line).catch(() => {});
      }
  });
  child.on('exit', (code) => {
    if (engine !== child) return;
    const crashed = enginePreferencesReady && onboardingCompleted && !closingEngine && !quitting;
    const shown = [...engineWindows].some((window) => !window.isDestroyed() && window.isVisible());
    waiting = undefined;
    stayAwake(false);
    if (!closingEngine)
      failure =
        (status.phase === 'error' && status.error) ||
        failure ||
        `Mute’s background service stopped${enginePreferencesReady ? '' : ' before it was ready'}${Number.isInteger(code) ? ` (code ${code})` : ''}. Try again to restart it.`;
    stopNotifications?.({ clear: closingEngine || quitting });
    stopNotifications = undefined;
    if (!closingEngine)
      void writeDiagnostic(
        `Engine exited with code ${code}. ${diagnosticFields({ phase: enginePreferencesReady ? 'engine-running' : 'engine-spawn', ms: Date.now() - started })}`,
        {
          event: 'engine_exit',
          exitCode: code,
          durationMs: Date.now() - started,
        },
      ).catch(() => {});
    engine = undefined;
    enginePreferencesReady = false;
    engineOrigin = '';
    engineBound = false;
    authToken = '';
    engineReady = false;
    engineListening = false;
    update({ engineReady: false });
    if (status.phase !== 'updating') {
      void persistCurrentZoomFactor().catch(
        (error) => void writeDiagnostic(error.message).catch(() => {}),
      );
      for (const window of engineWindows) if (!window.isDestroyed()) window.destroy();
      engineWindows.clear();
    }
    if (!quitting && !closingEngine) {
      if (crashed && restartEngine(shown)) return;
      engineFailure = failure;
      update({
        phase: 'error',
        message: failure,
        error: failure,
        failure: startupErrorFacts({ exitCode: code }),
      });
      showSettings('general', true);
    }
  });
  let ready = false;
  let slow = false;
  let lastFailure = 'none';
  let lastHealthStatus;
  while (Date.now() < deadline && engine === child && !signal.aborted) {
    if (!slow && Date.now() - started > 20_000) {
      slow = true;
      update({ message: 'Starting Mute. This can take a few minutes.' });
    }
    try {
      const response = await engineRequest('/api/health');
      lastHealthStatus = response.status;
      if (response.ok && (await response.json()).ok === true) {
        ready = true;
        engineListening = true;
        break;
      }
      lastFailure = response.ok ? 'unexpected response' : `HTTP ${response.status}`;
    } catch (error) {
      lastFailure =
        [error?.cause?.code, error?.code].find((code) => typeof code === 'string') ||
        error?.name ||
        'error';
    }
    await new Promise((accept) => setTimeout(accept, 300));
  }
  if (!ready && engine === child && !signal.aborted && Date.now() >= deadline) {
    const waited = ((Date.now() - started) / 1000).toFixed(1);
    await writeDiagnostic(
      `Background service health check timed out after ${waited}s. Engine process still running: yes. Last health check: ${lastFailure}. Engine reported its port: ${engineBound ? 'yes' : 'no'}. Last startup step: ${step ?? 'none'}.`,
      {
        event: 'health_timeout',
        durationMs: Date.now() - started,
        httpStatus: lastHealthStatus,
        step,
      },
    ).catch(() => {});
  }
  if (!ready || engine !== child || signal.aborted) {
    await stopEngine();
    throw new Error(
      failure || 'Mute’s background service did not respond. Try again to restart it.',
    );
  }
  enginePreferencesReady = true;
  return finishEnginePreparation();
}

function restartEngine(shown) {
  const now = Date.now();
  engineRestarts = engineRestarts.filter((at) => now - at < 10 * 60_000);
  if (engineRestarts.length >= 3) return false;
  engineRestarts.push(now);
  update({ phase: 'starting', message: 'Mute stopped unexpectedly. Restarting…' });
  if (shown) showSettings('general', true);
  const timer = setTimeout(
    () => {
      if (quitting || engine) return;
      void prepare({ retry: true }).then(() => {
        if (status.phase === 'error' && !openWindow()) showSettings('general', true);
      });
    },
    [2_000, 15_000, 60_000][engineRestarts.length - 1],
  );
  timer.unref?.();
  return true;
}

async function prepare(options = {}) {
  if (engineFailure && options?.retry !== true) return status;
  if (preparing) {
    const retryAfterFailure = options?.retry === true && status.phase === 'error';
    await preparing;
    return retryAfterFailure ? prepare(options) : status;
  }
  if (options?.retry === true) engineFailure = undefined;
  const started = Date.now();
  preparing = (async () => {
    if (status.remote)
      update({
        phase: 'starting',
        unlockingKeys: true,
        message: 'Unlocking your saved server token…',
      });
    const connection = await settings.connection();
    if (quitting) return status;
    if (status.unlockingKeys) update({ unlockingKeys: false });
    if (connection) return startRemote(connection);
    update({
      phase: 'preparing',
      windowError: undefined,
      needsServerConnection: false,
      message: status.runtime.message,
      progress: status.runtime.progress,
      secondsLeft: status.runtime.secondsLeft,
      needsRuntimeArchive: false,
      needsStorage: false,
    });
    await lifecycle.start({
      retry: options?.retry === true,
      /*
       * The private computer is prepared behind the first screen, not in front of it. On a fresh
       * profile that work gunzips a 3 GB guest archive and hands it to `wsl --import`; started before
       * the chat window can present it competes with the window on the same machine, which is what
       * issue 1608 recorded. Bounded, so a window that never presents still gets a computer.
       */
      afterPresent: afterFirstScreen(),
    });
    return status;
  })()
    .catch((error) => {
      void writeDiagnostic(
        `Startup failed. ${diagnosticFields({ phase: status.phase, stage: status.stage, code: error.code, ms: Date.now() - started })}\n${startupErrorDetails(error)}`,
        {
          event: 'startup_failed',
          phase: status.phase,
          stage: status.stage,
          error,
          durationMs: Date.now() - started,
        },
      ).catch(() => {});
      const deferred =
        error.code === 'MUTE_RESTART_DEFERRED' &&
        engine &&
        enginePreferencesReady &&
        !closingEngine &&
        !quitting;
      update({
        phase: deferred ? 'ready' : 'error',
        message: bounded(error.message),
        error: bounded(error.message),
        failure: startupErrorFacts(error),
        details: startupErrorDetails(error),
        needsRuntimeArchive: error.code === 'RUNTIME_ARCHIVE_REQUIRED',
        needsWsl: error.code === 'MUTE_WSL_REQUIRED',
        needsKvm: error.code === 'MUTE_KVM_UNAVAILABLE',
        needsStorage: error.code === 'MUTE_COMPUTER_STORAGE_FULL',
        needsServerConnection: error.code === 'MUTE_SERVER_TOKEN_UNAVAILABLE',
      });
      return status;
    })
    .finally(() => {
      preparing = undefined;
    });
  return preparing;
}

function replayOnboarding() {
  if (quitting) return status;
  if (onboardingSetupOpen && setupWindow && !setupWindow.isDestroyed()) {
    showEngine();
    return status;
  }
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.destroy();
  onboardingSetupOpen = true;
  void showSettings('onboarding', true);
  return status;
}

async function chooseComputerDirectory(parent = setupWindow) {
  if (process.platform !== 'win32' || lifecycle.busy || quitting || !status.runtime.needsStorage)
    throw new Error('This setup action is unavailable.');
  const chosen = await dialog.showOpenDialog(parent, {
    title: 'Choose a folder for Mute’s private computer',
    buttonLabel: 'Use this folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (chosen.canceled || !chosen.filePaths[0] || quitting) return status;
  const directory = resolve(chosen.filePaths[0]);
  const profile = resolve(profileRoot).toLowerCase();
  if (
    [profile, `${profile}\\`, `${profile}/`].some((path, index) =>
      index ? directory.toLowerCase().startsWith(path) : directory.toLowerCase() === path,
    )
  )
    throw new Error('Choose a folder outside Mute’s own data.');
  await settings.save({ computerDirectory: directory });
  return prepare({ retry: true });
}

async function importRuntime(parent = setupWindow) {
  if (lifecycle.busy || quitting)
    throw new Error('Wait for Mute to finish its current setup step.');
  const chosen = await dialog.showOpenDialog(parent, {
    title: 'Choose the Mute Runtime pack',
    buttonLabel: 'Install runtime',
    properties: ['openFile'],
    filters: [{ name: 'Mute Runtime pack', extensions: ['gz', 'tgz'] }],
  });
  if (chosen.canceled || !chosen.filePaths[0] || quitting) return status;
  if (lifecycle.busy) throw new Error('Wait for Mute to finish its current setup step.');
  try {
    await lifecycle.install(async ({ signal, onStatus }) => {
      const { installRuntimeArchive } = await import(
        pathToFileURL(join(engineRoot, 'desktop', 'runtime', 'index.mjs')).href
      );
      await installRuntimeArchive({
        archivePath: chosen.filePaths[0],
        resourcesPath: engineRoot,
        signal,
        onStatus,
      });
    });
    return prepare();
  } catch (error) {
    void writeDiagnostic(error.message).catch(() => {});
    if (onboardingCompleted && !engineReady)
      update({
        phase: 'error',
        message: bounded(error.message),
        needsRuntimeArchive: status.runtime.needsRuntimeArchive,
      });
  }
  return status;
}

if (!app.requestSingleInstanceLock()) app.exit();
else if (process.argv.includes('--quit')) app.exit();
else if (await openedDuringUpdateRestart()) app.exit();
else {
  if (macInstallerBusy) void waitForMacInstaller();
  if (testInstall)
    process.on('SIGTERM', () => {
      quitReason = 'sigterm';
      app.quit();
    });
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quit')) {
      installUpdateOnQuit = false;
      // Which launch asked. The voice check's own teardown spawns mute.exe with a bare --quit
      // (scripts/first-run-voice.mjs), so the argv separates that from anything else that asks the
      // running app to quit. Electron does not pass the second process's pid on this event.
      quitReason = `second-instance-quit argv=${JSON.stringify(argv.slice(1))}`;
      return void app.quit();
    }
    if (launchedInBackground(argv)) return;
    const path = argv.map((value) => appOpenPath(value, appPages)).find(Boolean);
    if (path) pendingAppPath = path;
    showEngine();
  });
  app.on('activate', () => showEngine());
  app.on('window-all-closed', () => {});
  app.on('before-quit', (event) => {
    if (installingUpdate) return;
    event.preventDefault();
    if (quitting) return;
    void quitApp().catch((error) => void writeDiagnostic(error.message).catch(() => {}));
  });
  void app
    .whenReady()
    .then(async () => {
      app.setName(appName);
      /*
       * The main thread's own record, when a run asks for it. Three runs blocked this thread for
       * 5.7 s to 99.2 s with the composer already painted, and the marks around the ready path and
       * the computer region paired cleanly, so the work is somewhere no call site announces. The
       * profiler names the function and the milliseconds instead of the next guess.
       *
       * Off unless MUTE_MAIN_PROFILE=1: a sample every millisecond for three minutes is real
       * overhead and shipped behaviour must not carry it.
       */
      if (process.env.MUTE_MAIN_PROFILE === '1') {
        const { Session } = await import('node:inspector');
        const profileName = profileFileName();
        const profiler = createMainProfile({
          session: new Session(),
          /*
           * Written synchronously, because this runs on the quit path and the process exits under it:
           * an async write that never lands leaves no profile and says nothing about it, which is the
           * exact failure this instrument was added to stop repeating. A throw is caught by the
           * profiler, which then writes down that the raw file is the part that is missing.
           */
          writeProfile: (value) => {
            mkdirSync(join(profileRoot, 'logs'), { recursive: true, mode: 0o700 });
            writeFileSync(join(profileRoot, 'logs', profileName), JSON.stringify(value), {
              mode: 0o600,
            });
          },
          writeSummary: (lines) => {
            for (const line of lines) writeDiagnosticSync(line);
          },
        });
        flushMainProfile = () => profiler.stop();
        const started = await profiler.start();
        writeDiagnosticSync(
          started
            ? `Main thread profile started. This launch writes ${profileName}.`
            : 'Main thread profile did not start; this run has no profile.',
        );
        const windowMs = Number(process.env.MUTE_MAIN_PROFILE_MS ?? 180_000);
        setTimeout(() => void profiler.stop(), windowMs).unref?.();
      }
      await recordStart().catch(() => {});
      /*
       * Started before any window exists, and awaited, because a window with no document is the
       * failure this whole change is about. The address is written down as well, so a check that has
       * to tell the chat window from this one reads it instead of guessing from a page's shape.
       */
      setupServer = await startSetupServer({
        fork: ({ root, nonce }) =>
          utilityProcess.fork(
            join(dirname(fileURLToPath(import.meta.url)), 'setup-server-child.mjs'),
            [],
            {
              serviceName: 'Mute setup server',
              stdio: 'ignore',
              env: { ...baseEnvironment(), MUTE_SETUP_ROOT: root, MUTE_SETUP_NONCE: nonce },
            },
          ),
        root: dirname(setupPath),
        nonce: randomBytes(16).toString('hex'),
      }).catch((error) => {
        void writeDiagnostic(`The setup document has no server: ${String(error)}`, {
          event: 'setup_server_failed',
        }).catch(() => {});
        return undefined;
      });
      const setupSession = session.fromPartition('nod-settings');
      setupSession.setPermissionCheckHandler(() => false);
      setupSession.setPermissionRequestHandler((_sender, _permission, callback) => callback(false));
      /*
       * The scheme stays for one release, so a saved link still opens - but it forwards. The child
       * is the only server over the allowlist, so there is one place the list and the policy can be
       * wrong, and the answer a page gets does not depend on which of the two addresses it used.
       */
      const serveSetup = async (request) => {
        // A request for the setup document is the setup page asking, so it counts for that window.
        if (setupWindow && !setupWindow.isDestroyed())
          lastServedAt.set(setupWindow.webContents, Date.now());
        const file = setupResource(request.url);
        if (!file || !['GET', 'HEAD'].includes(request.method) || !setupServer)
          return new Response('Not found', { status: 404 });
        const response = await net.fetch(
          `${setupServer.origin}${setupPrefix(setupServer.nonce)}${file}`,
        );
        return new Response(request.method === 'HEAD' ? null : response.body, {
          status: response.status,
          headers: response.headers,
        });
      };
      setupSession.protocol.handle('mute-setup', serveSetup);
      setupSession.protocol.handle('nod-setup', serveSetup);
      appLinksReady = true;
      if (app.isPackaged && !testInstall) {
        app.setAsDefaultProtocolClient('mute');
        // The old scheme keeps working for one release, so a saved link still opens.
        app.setAsDefaultProtocolClient('nod');
      }
      if (
        app.isPackaged &&
        !testInstall &&
        process.platform === 'darwin' &&
        !app.isInApplicationsFolder()
      ) {
        const { response } = await dialog.showMessageBox({
          message: 'Move Mute to your Applications folder?',
          detail: 'Mute can update itself only from Applications.',
          buttons: ['Move to Applications', 'Not Now'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        if (response === 0) {
          try {
            if (app.moveToApplicationsFolder()) return;
          } catch (error) {
            await writeDiagnostic(error.message).catch(() => {});
          }
        }
      }
      if (app.isPackaged && !testInstall && ['darwin', 'win32'].includes(process.platform)) {
        const { muteBuild } = JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8'));
        const windows = process.platform === 'win32';
        if (windows)
          await clearInstalledWindowsUpdates(windowsUpdates, app.getVersion()).catch(() => {});
        updateSource = createUpdateSource({
          // Only an address on the host this build trusts. An installer can write this field into
          // The bundle, and upstream's installers wrote n8n's webhook into it.
          sourceUrl: trustedUpdateSource(muteBuild?.updateSourceUrl),
          fetch: chromiumFetch,
        });
        updates = createDesktopUpdater({
          source: updateSource,
          currentVersion: app.getVersion(),
          native: windows ? undefined : autoUpdater,
          prepareRuntime: async (candidate, signal, report) => {
            const { version } = candidate;
            void updateEvent('offered', {
              version,
              commit: candidate.source,
              installer_bytes: candidate.installer?.bytes,
              runtime_bytes: candidate.runtime?.bytes ?? candidate.runtime?.archive?.bytes,
            });
            const saved = await settings.get();
            const includeRuntime =
              !saved.serverUrl &&
              (saved.onboardingPreferenceStep === 'complete' || saved.welcome?.continued === true);
            if (windows) {
              const { stageWindowsUpdate } = await import(
                pathToFileURL(join(engineRoot, 'desktop/runtime/windows.mjs')).href
              );
              void updateEvent('download-started', {
                version,
                target: 'installer',
                with_runtime: includeRuntime,
              });
              const staged = await stageWindowsUpdate(candidate, {
                directory: windowsUpdates,
                resourcesPath: engineRoot,
                signal,
                fetch: chromiumFetch,
                includeRuntime,
                onProgress: (progress) => report('downloading', progress),
              });
              void updateEvent('download-finished', {
                version,
                target: 'installer',
                verified: true,
              });
              return staged;
            }
            if (!includeRuntime) return;
            void updateEvent('download-started', { version, target: 'runtime' });
            const { prepareRuntimeUpdate } = await import(
              pathToFileURL(join(engineRoot, 'desktop/runtime/assets.mjs')).href
            );
            const assets = await prepareRuntimeUpdate(candidate.runtime, {
              resourcesPath: engineRoot,
              downloadUrl: candidate.downloadUrl,
              signal,
              fetch: chromiumFetch,
              onStatus: ({ progress }) => {
                if (Number.isFinite(progress)) report('downloading', progress);
              },
            });
            void updateEvent('download-finished', { version, target: 'runtime', verified: true });
            report('preparing');
            if (!computerState?.environment || closingEngine) pendingPreload = assets;
            else await preloadUpdateImages(assets, signal);
          },
          restart: restartForUpdate,
          onStatus: reportUpdateStatus,
        });
        if (!windows) {
          for (const name of [
            'checking-for-update',
            'update-available',
            'update-not-available',
            'before-quit-for-update',
          ])
            autoUpdater.on(name, () => void updateEvent(`native-${name}`));
          autoUpdater.on(
            'update-downloaded',
            (_event, _notes, name) => void updateEvent('native-update-downloaded', { name }),
          );
          autoUpdater.on(
            'error',
            (error) =>
              void updateEvent('native-error', {
                message: updateFailureDetails(error),
              }),
          );
        }
        stopUpdateChecks = startDesktopUpdateChecks({
          check: () => checkForUpdates(false),
          powerMonitor,
          defer: macInstallerBusy,
        });
      }
      if (
        app.isPackaged &&
        !testInstall &&
        process.platform === 'linux' &&
        flatpakUpdatesEnabled()
      ) {
        updates = createFlatpakUpdater({
          connect: connectFlatpakPortal,
          source: createUpdateSource({ os: 'linux', fetch: chromiumFetch }),
          currentVersion: app.getVersion(),
          restart: restartForUpdate,
          onStatus: reportUpdateStatus,
        });
        stopUpdateChecks = startDesktopUpdateChecks({
          check: () => checkForUpdates(false),
          powerMonitor,
          interval: 30 * 60 * 1000,
        });
      }
      if (
        app.isPackaged &&
        !testInstall &&
        process.platform === 'linux' &&
        process.env.MUTE_PACKAGE === 'rpm'
      ) {
        updates = createNoticeUpdater({
          source: createUpdateSource({ os: 'linux', packaging: 'rpm', fetch: chromiumFetch }),
          currentVersion: app.getVersion(),
          command: 'sudo dnf upgrade nod',
          onStatus: reportUpdateStatus,
        });
        stopUpdateChecks = startDesktopUpdateChecks({
          check: () => checkForUpdates(false),
          powerMonitor,
        });
      }
      nativeTheme.on('updated', publishPreferences);
      for (const name of ['on-ac', 'on-battery']) powerMonitor.on(name, holdAwake);
      powerMonitor.on('resume', () => void checkWaiting());
      watchWaiting();
      try {
        refreshLoginItem();
      } catch (error) {
        void writeDiagnostic(`Open at login could not be refreshed. ${error.message}`).catch(
          () => {},
        );
      }
      stopWakeMonitor = startRuntimeWakeMonitor({
        powerMonitor,
        active: () =>
          Boolean(engine) && engineReady && !closingEngine && !quitting && !remoteConnection,
        checkHealth: async (signal) => {
          const response = await engineRequest('/api/health', {
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          });
          if (!response.ok || (await response.json()).ok !== true)
            throw new Error(`HTTP ${response.status}`);
        },
        recover: async (error) => {
          if (!(await confirmRestart())) return;
          const shown = [...engineWindows].some(
            (window) => !window.isDestroyed() && window.isVisible(),
          );
          void writeDiagnostic(
            `Local engine did not respond after sleep (${error?.message || 'health_failed'}). Restarting.`,
            { event: 'wake_recovery' },
          ).catch(() => {});
          try {
            await stopEngine();
          } catch (stopError) {
            void writeDiagnostic(
              `Local engine could not stop after sleep (${stopError?.message || 'stop_failed'}). Restart skipped.`,
              { event: 'wake_recovery', error: stopError },
            ).catch(() => {});
            return;
          }
          if (quitting || remoteConnection) return;
          await prepare({ retry: true });
          if (status.phase === 'error') {
            if (!openWindow()) showSettings('general', true);
          } else if (shown) showEngine({ focus: false });
        },
        onError: (error) => {
          void writeDiagnostic(
            `Local engine wake check failed (${error?.message || 'wake_failed'}).`,
            { event: 'wake_recovery', error },
          ).catch(() => {});
        },
      });
      configureAppSession();
      const image = nativeImage.createFromPath(join(desktopRoot, 'main', 'trayTemplate.png'));
      image.setTemplateImage(true);
      tray = new Tray(image);
      if (process.platform !== 'darwin') tray.on('click', showEngine);
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: 'Mute',
            submenu: [
              { role: 'about' },
              { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => showSettings() },
              { label: 'Report bug…', click: showFeedback },
              {
                id: 'desktop-update',
                label: 'Check for Updates…',
                enabled: Boolean(updates) && !macInstallerBusy,
                click: () => void checkForUpdates(),
              },
              {
                id: 'desktop-restart',
                label: 'Restart to update…',
                visible: false,
                enabled: Boolean(updates?.ready) && !macInstallerBusy,
                click: () => void checkForUpdates(true, true),
              },
              { label: 'Replay onboarding…', click: replayOnboarding },
              {
                id: 'remove-local-data',
                label: 'Remove all data…',
                click: () => void removeAllData(),
              },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { label: 'Turn Off Mute', click: () => void turnOff() },
              { label: 'Close Mute', accelerator: 'CmdOrCtrl+Q', click: closeApp },
            ],
          },
          { role: 'editMenu' },
          {
            label: 'View',
            submenu: [
              { role: 'reload' },
              ...(!app.isPackaged ? [{ role: 'forceReload' }, { role: 'toggleDevTools' }] : []),
              { type: 'separator' },
              { role: 'resetZoom' },
              { role: 'zoomIn' },
              { role: 'zoomOut' },
              { type: 'separator' },
              { role: 'togglefullscreen' },
            ],
          },
          { role: 'windowMenu' },
        ]),
      );
      refreshUpdateMenu();
      disposeArtifactFiles = registerArtifactFileHandlers({
        isEngine,
        origin: () => engineOrigin,
        headers: authenticationHeaders,
        window: () => engineWindow,
        icon: join(desktopRoot, 'assets/mute-macos.png'),
      });
      ipcMain.handle('mute:renderer-ready', (event) => {
        /*
         * The page asking the app for anything is the only evidence the window deadline has that the
         * app is still working, and it is now the page's own IPC calls rather than a request for the
         * document: the document is served by a child process, so a busy main thread no longer shows
         * up there. What it still shows up in is exactly this - the page's question, queued behind
         * the same block.
         */
        noteServed(event);
        const window = isSetup(event)
          ? setupWindow
          : isEngine(event)
            ? [...engineWindows].find((candidate) => candidate.webContents === event.sender)
            : undefined;
        if (!window) throw new Error('This action is unavailable.');
        const present = pendingRenderers.get(window);
        pendingRenderers.delete(window);
        present?.();
      });
      /*
       * A page that throws is otherwise invisible. React's concurrent root can swallow a render
       * error without a console entry, a `window.onerror`, or an unhandled rejection, and the page's
       * own recorder (`recordFeedbackError`) drops everything until an owner id exists - which is
       * exactly the state a first run with no backend is in. The startup log is the one record a
       * packaged run can be read from afterwards, so the page's account of what threw goes there,
       * bounded, string-only, and never able to change what the app does.
       */
      ipcMain.handle('mute:renderer-error', (event, detail) => {
        if (!isSetup(event) && !isEngine(event)) return;
        const text = (value, limit) =>
          typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
        const message = text(detail?.message, 500);
        if (!message) return;
        const component = text(detail?.component, 120);
        const stack = typeof detail?.stack === 'string' ? detail.stack.slice(0, 2000) : '';
        void recordPageError({ message, component }).catch(() => undefined);
        void writeDiagnostic(
          `Page error${component ? ` in ${component}` : ''}: ${message}${stack ? `\n${stack}` : ''}`,
          { event: 'renderer_error', ...(component ? { component } : {}) },
        ).catch(() => {});
      });
      ipcMain.handle('mute:status', (event) => {
        if (!isSetup(event) && !isEngine(event)) throw new Error('This action is unavailable.');
        // The page polls this, so it is the clock the deadline reads: a thread that cannot answer it
        // is a thread that is not running, whatever the document's own server is doing.
        noteServed(event);
        return status;
      });
      ipcMain.handle('mute:updates:status', (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return publicUpdateStatus();
      });
      ipcMain.handle('mute:updates:download', (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return openUpdateDownload();
      });
      ipcMain.handle('mute:updates:dismiss', (event, version) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (typeof version === 'number' && updateFailure?.id === version) {
          updateFailure = { ...updateFailure, dismissed: true };
          publishUpdateStatus();
          return;
        }
        if (typeof version !== 'string' || updates?.ready?.version !== version) return;
        dismissedUpdateVersion = version;
        publishUpdateStatus();
      });
      ipcMain.handle('mute:updates:retry', async (event, id) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (!updateFailure || updateFailure.id !== id || checkingUpdates || quitting)
          throw new Error('The update failure has changed. Check the update notice.');
        const restart = updateFailure.phase === 'restart';
        await checkForUpdates(true, restart, restart);
      });
      ipcMain.handle('mute:updates:restart', async (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if ((!updates?.ready && !checkingUpdates) || quitting)
          throw new Error('No desktop update is ready.');
        await checkForUpdates(true, true, true);
      });
      ipcMain.handle('mute:settings:get', (event) => {
        if (!isSetup(event) && !isEngine(event)) throw new Error('This action is unavailable.');
        return readDesktopSettings();
      });
      ipcMain.handle('mute:zoom:get', async (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        await zoomStates.get(event.sender)?.loaded;
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return event.sender.getZoomFactor();
      });
      ipcMain.handle('mute:zoom:set', async (event, factor) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (!Number.isFinite(factor) || factor < 0.5 || factor > 3)
          throw new Error('Choose a zoom level between 50% and 300%.');
        await zoomStates.get(event.sender)?.loaded;
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        event.sender.setZoomFactor(factor);
        await persistZoomFactor(event.sender);
        return event.sender.getZoomFactor();
      });
      ipcMain.handle('mute:connection:get', (event) => {
        allowSetup(event);
        return settings.get().then((value) => ({ url: value.serverUrl || '' }));
      });
      ipcMain.handle('mute:connection:save', (event, value) => {
        allowSetup(event);
        return saveConnection(value);
      });
      ipcMain.handle('mute:connection:open', (event) => {
        allowSetup(event);
        return showConnectionSettings();
      });
      ipcMain.handle('mute:connection:close', (event) => {
        allowSetup(event);
        const returnToOnboarding = connectionSettingsOpen && connectionReturnsToOnboarding;
        captureStartupPath('welcome');
        setupWindow.destroy();
        if (returnToOnboarding) replayOnboarding();
        else showEngine();
      });
      ipcMain.handle('mute:onboarding:continue', (event) => {
        allowSetup(event);
        if (!onboardingSetupOpen) throw new Error('This setup action is unavailable.');
        setupWindow.destroy();
        replayingProductOnboarding = onboardingCompleted;
        showEngine();
      });
      ipcMain.handle('mute:feedback:context', (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return feedbackContext();
      });
      ipcMain.handle('mute:startup-feedback:open', (event) => {
        allowSetup(event);
        showFeedback();
      });
      ipcMain.handle('mute:startup-feedback:close', (event) => {
        allowSetup(event);
        startupFeedbackOpen = false;
        if (enginePreferencesReady && status.phase === 'ready') showEngine();
      });
      ipcMain.handle('mute:startup-feedback:action', (event, action, input) => {
        allowSetup(event);
        if (
          !startupFeedbackOpen ||
          !['context', 'review', 'send', 'status', 'repair', 'recover'].includes(action)
        )
          throw new Error('This report action is unavailable.');
        return (async () => {
          if (action === 'review') {
            await startupFeedback.request('snapshot', {
              status: startupStatusFacts(status),
              startupLog: startupLogSnapshot(),
            });
          }
          return startupFeedback.request(action, input);
        })();
      });
      ipcMain.handle('mute:feedback:capture', (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return captureFeedbackScreenshot(event).catch(() => null);
      });
      ipcMain.handle('mute:analytics:opening', async (event, consented, distinctId) => {
        if (
          !isEngine(event) ||
          event.sender !== engineWindow?.webContents ||
          typeof consented !== 'boolean'
        )
          throw new Error('This action is unavailable.');
        if (!consented) {
          deferAppOpening();
          return null;
        }
        if (
          typeof distinctId !== 'string' ||
          !/^local:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            distinctId,
          )
        )
          throw new Error('The analytics installation ID is invalid.');
        const consentVersion = appOpeningConsentVersion;
        await freshAppOpenCapture;
        if (consentVersion !== appOpeningConsentVersion) return null;
        if (claimedAppOpens.has(distinctId)) return null;
        const native =
          !remoteConnection && !appOpeningDeferred && freshAppOpening?.distinctId === distinctId
            ? freshAppOpening
            : null;
        let opening = appUIOpenings.get(distinctId);
        if (!opening) {
          opening = {
            openedAt: native?.openedAt ?? Date.now(),
            uuid: native?.uuid ?? randomUUID(),
            entry: native ? 'native_setup' : 'app_ui',
            ...(native
              ? { serverConnectionTelemetryAvailable: true }
              : { loginItem: loginItemState(), sinceBoot: sinceBootAtLaunch() }),
          };
          appUIOpenings.set(distinctId, opening);
        }
        return opening;
      });
      ipcMain.handle('mute:preferences:get', (event) => {
        if (!isSetup(event) && !isEngine(event)) throw new Error('This action is unavailable.');
        return publicPreferences();
      });
      ipcMain.handle('mute:startup-log:show', async (event) => {
        if (!isSetup(event)) throw new Error('This action is unavailable.');
        await writeDiagnostic(
          [status.error || status.runtime.message || status.message, status.details]
            .filter(Boolean)
            .join('\n'),
        );
        if (!isSetup(event)) throw new Error('This action is unavailable.');
        shell.showItemInFolder(join(profileRoot, 'logs', 'startup.log'));
      });
      ipcMain.handle('mute:preferences:theme', async (event, theme) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (quitting) throw new Error('Mute is closing.');
        applyPreferences(await settings.save({ theme }));
        return publicPreferences();
      });
      ipcMain.handle('mute:settings:save', saveRendererSettings);
      ipcMain.handle('mute:preferences:save', async (event, value) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          Object.keys(value).some(
            (key) =>
              ![
                'theme',
                'notifications',
                'notificationSound',
                'launchAtLogin',
                'keepAwake',
              ].includes(key),
          )
        )
          throw new Error('These preferences are not supported.');
        await saveRendererSettings(event, value);
        return publicPreferences();
      });
      ipcMain.handle('mute:setup:get', async (event) => {
        if (!isEngine(event) || remoteConnection) throw new Error('Local setup is unavailable.');
        return { preferenceStep: (await settings.get()).onboardingPreferenceStep };
      });
      ipcMain.handle('mute:setup:preferences', async (event) => {
        if (!isEngine(event) || remoteConnection) throw new Error('Local setup is unavailable.');
        if ((await settings.get()).onboardingPreferenceStep === 'complete')
          return { preferenceStep: 'complete' };
        const saved = await saveRendererSettings(event, {
          launchAtLogin: true,
          onboardingPreferenceStep: 'complete',
        });
        return { preferenceStep: 'complete', launchAtLogin: saved.launchAtLogin };
      });
      ipcMain.handle('mute:setup:reconcile', async (event) => {
        if (!isEngine(event) || remoteConnection) throw new Error('Local setup is unavailable.');
        await reconcileLocalSetup(true);
        for (const window of engineWindows) deliverAppLink(window);
      });
      ipcMain.handle('mute:prepare', async (event, options) => {
        if (!isSetup(event) && !isEngine(event)) throw new Error('This action is unavailable.');
        if (isEngine(event) && remoteConnection) throw new Error('Local setup is unavailable.');
        // Get started is the person asking for the app, so the computer starts here rather than
        // waiting for a chat window that cannot exist until this press has been recorded.
        firstAskForApp?.('asked');
        if (options?.retry === true && !enginePreferencesReady) welcomeTransferError = undefined;
        if (options?.retry === true) pendingFeedback = false;
        await transferWelcome();
        if (options?.retry === true && status.windowError) {
          showEngine();
          if (enginePreferencesReady && status.runtime.phase !== 'error') return status;
        }
        if (engineReady && options?.retry === true && status.runtime.phase === 'error') {
          void lifecycle.warmup({ retry: true, afterPresent: afterFirstScreen() }).catch(() => {});
          return status;
        }
        if (engineReady || (!options?.retry && enginePreferencesReady && preparing)) return status;
        return prepare(options);
      });
      ipcMain.handle('mute:warmup', async (event) => {
        allowSetup(event);
        const saved = await settings.get();
        if (onboardingCompleted || status.remote || quitting || saved.serverUrl) return;
        if (!(await settings.hasSavedKeys())) lifecycle.allowEngine();
        void lifecycle.warmup({ afterPresent: afterFirstScreen() }).catch(() => {});
      });
      ipcMain.handle('mute:runtime:import', (event) => {
        allowLocalRuntime(event);
        return importRuntime(BrowserWindow.fromWebContents(event.sender) ?? setupWindow);
      });
      ipcMain.handle('mute:runtime:install-wsl', async (event) => {
        allowLocalRuntime(event);
        if (process.platform !== 'win32' || lifecycle.busy || quitting || !status.runtime.needsWsl)
          throw new Error('This setup action is unavailable.');
        const parent = BrowserWindow.fromWebContents(event.sender) ?? setupWindow;
        const { response } = await dialog.showMessageBox(parent, {
          type: 'question',
          message: 'Install Windows Subsystem for Linux?',
          detail:
            'Windows will ask for administrator approval. Restart your PC after installation, then open Mute again.',
          buttons: ['Install WSL', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        });
        if (response === 1) return status;
        const { installWsl } = await import(
          pathToFileURL(join(engineRoot, 'desktop/runtime/windows.mjs')).href
        );
        await lifecycle.install(installWsl, { warmup: false });
        const restart = 'Restart your PC, then open Mute again.';
        if (engineReady)
          update({
            runtime: { ...status.runtime, phase: 'error', message: restart, needsWsl: false },
          });
        else update({ phase: 'error', message: restart, error: restart, needsWsl: false });
        return status;
      });
      ipcMain.handle('mute:runtime:choose-folder', (event) => {
        allowLocalRuntime(event);
        return chooseComputerDirectory(BrowserWindow.fromWebContents(event.sender) ?? setupWindow);
      });
      ipcMain.handle('mute:chat-read:get', (event, ownerId, threadId) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (remoteConnection && ownerId !== remoteConnection.owner)
          throw new Error('This chat does not belong to your server.');
        return chatReadCursors.get(remoteConnection?.cursorOwner || ownerId, threadId);
      });
      ipcMain.handle('mute:chat-read:set', async (event, ownerId, threadId, cursor) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (quitting) throw new Error('Mute is closing.');
        if (remoteConnection && ownerId !== remoteConnection.owner)
          throw new Error('This chat does not belong to your server.');
        await chatReadCursors.set(remoteConnection?.cursorOwner || ownerId, threadId, cursor);
        void unreadBadge?.refresh().catch(() => {});
      });
      ipcMain.handle('mute:external', (event, url) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return openExternal(url);
      });
      ipcMain.handle('mute:data:remove', (event) => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        return removeAllData();
      });
      ipcMain.handle('mute:settings:open', (event, section = 'general') => {
        if (!isEngine(event)) throw new Error('This action is unavailable.');
        if (!['general', 'models', 'preferences'].includes(section))
          throw new Error('Choose a settings section.');
        showSettings(section);
      });
      try {
        const saved = await settings.get();
        await resumeState();
        const removeData = Menu.getApplicationMenu?.()?.getMenuItemById('remove-local-data');
        if (removeData) removeData.enabled = !saved.serverUrl;
        onboardingCompleted = Boolean(saved.serverUrl);
        welcomePassed = saved.onboardingPreferenceStep === 'complete';
        if (!saved.serverUrl && !welcomePassed && saved.welcome) localSetupObservation = {};
        update({ remote: Boolean(saved.serverUrl) });
        applyPreferences(saved);
        guidedStartup = !saved.serverUrl && saved.onboardingPreferenceStep !== 'complete';
        openedInBackground =
          (resumeHidden || openedAtLogin()) &&
          Boolean(saved.serverUrl || saved.onboardingPreferenceStep === 'complete');
        if (openedInBackground) app.dock?.hide();
        const presented = openedInBackground ? undefined : showSettings('general', true);
        if (saved.serverUrl || saved.onboardingPreferenceStep === 'complete' || saved.welcome)
          void prepare().then(showStartupError);
        await presented;
      } catch (error) {
        showSettings('general', true);
        update({ phase: 'error', message: bounded(error.message), error: bounded(error.message) });
      }
    })
    .catch((error) => {
      quitReason = 'startup-error';
      void writeDiagnostic(bounded(error.message)).finally(() => app.quit());
    });
}

// A process that can vanish without leaving a line cannot be debugged. On 2026-12-23 a Windows
// Run lost its engine and its window and wrote nothing after the failure that came before it, so
// The only record of why was a screenshot of a recovery screen. These write synchronously,
// Because the asynchronous log queue is the first thing an exit takes with it.
//
// Nothing here changes what happens next: `uncaughtExceptionMonitor` runs the default handler
// Afterwards, and there is deliberately no `unhandledRejection` listener. Adding one would be a
// Behaviour change in whichever direction this runtime treats rejections today, and a rejection
// That is fatal already arrives here as an uncaught exception. They sit at the end of the file so
// The source slices the desktop tests take read the same text they read before.
function lastWords(line) {
  try {
    const directory = join(profileRoot, 'logs');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    appendFileSync(join(directory, 'startup.log'), `${new Date().toISOString()} ${line}\n`, {
      mode: 0o600,
    });
  } catch {}
}
const whereNow = () =>
  `phase=${status?.phase ?? 'unknown'} stage=${status?.stage ?? 'none'} engine=${engineReady ? 'ready' : 'not-ready'} computer=${computerState?.error ? 'failed' : 'ok'}`;
// The desktop tests evaluate this module with a process stub that has no `on`, so the handlers
// Register only where a real process does.
if (typeof process.on === 'function') {
  process.on('uncaughtExceptionMonitor', (error) => {
    const detail = String(error?.stack || error?.message || error).slice(0, 2000);
    lastWords(`Uncaught exception. ${whereNow()} ${detail}`);
  });
  process.on('exit', (code) => lastWords(`Process exited. code=${code} ${whereNow()}`));
  app.on('will-quit', () => lastWords(`App quitting. ${whereNow()}`));
}
