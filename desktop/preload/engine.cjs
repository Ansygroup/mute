const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...values) =>
  ipcRenderer.invoke(channel, ...values).catch((error) => {
    throw new Error(
      String(error?.message).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''),
    );
  });

const focusListeners = new Set();
const settingsListeners = new Set();
const navigationListeners = new Set();
let pendingNavigation;
const feedbackListeners = new Set();
let pendingSettings;
let pendingFeedback = false;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let pendingFocus;
ipcRenderer.on('mute:focus-message', (_event, value) => {
  if (value !== null && (!value || !uuid.test(value.threadId) || !uuid.test(value.messageId)))
    return;
  const target = value === null ? null : { threadId: value.threadId, messageId: value.messageId };
  if (focusListeners.size === 0) pendingFocus = target;
  else for (const listener of focusListeners) listener(target);
});

ipcRenderer.on('mute:settings:focus', (_event, section) => {
  if (!['general', 'models', 'preferences'].includes(section)) return;
  if (!settingsListeners.size) pendingSettings = section;
  else for (const listener of settingsListeners) listener(section);
});

ipcRenderer.on('mute:navigate', (_event, path) => {
  if (typeof path !== 'string') return;
  if (!navigationListeners.size) pendingNavigation = path;
  else for (const listener of navigationListeners) listener(path);
});

ipcRenderer.on('mute:feedback:open', () => {
  if (!feedbackListeners.size) pendingFeedback = true;
  else for (const listener of feedbackListeners) listener();
});

const remote = process.argv.includes('--nod-remote');
const localRuntime = remote
  ? undefined
  : {
      status: () => invoke('mute:status'),
      subscribeStatus: (listener) => {
        const receive = (_event, value) => listener(value);
        ipcRenderer.on('mute:status', receive);
        return () => ipcRenderer.removeListener('mute:status', receive);
      },
      prepare: (options) => invoke('mute:prepare', options),
      installWsl: () => invoke('mute:runtime:install-wsl'),
      importRuntime: () => invoke('mute:runtime:import'),
      chooseComputerDirectory: () => invoke('mute:runtime:choose-folder'),
      setup: () => invoke('mute:setup:get'),
      completePreferences: () => invoke('mute:setup:preferences'),
      reconcileSetup: () => invoke('mute:setup:reconcile'),
    };

contextBridge.exposeInMainWorld('muteDesktop', {
  protocolVersion: 1,
  mode: remote ? 'remote' : 'local',
  ...(localRuntime
    ? {
        localRuntime,
        status: localRuntime.status,
        prepare: localRuntime.prepare,
        onStatus: localRuntime.subscribeStatus,
      }
    : {}),
  remote,
  fileAction: (id, action) => invoke('mute:file:action', id, action),
  fileMenu: (id, image) => invoke('mute:file:menu', id, image),
  ready: () => invoke('mute:renderer-ready'),
  updateStatus: () => invoke('mute:updates:status'),
  checkUpdate: () => invoke('mute:updates:check'),
  installOfflineUpdate: () => invoke('mute:updates:offline'),
  rollbackUpdate: () => invoke('mute:updates:rollback'),
  dismissUpdate: (version) => invoke('mute:updates:dismiss', version),
  retryUpdate: (id) => invoke('mute:updates:retry', id),
  downloadUpdate: () => invoke('mute:updates:download'),
  restartUpdate: () => invoke('mute:updates:restart'),
  onUpdateStatus: (listener) => {
    const receive = (_event, value) => listener(value);
    ipcRenderer.on('mute:updates:status', receive);
    return () => ipcRenderer.removeListener('mute:updates:status', receive);
  },
  openSettings: (section = 'general') => invoke('mute:settings:open', section),
  onNavigate: (listener) => {
    if (typeof listener !== 'function') throw new TypeError('A navigation listener is required.');
    navigationListeners.add(listener);
    if (pendingNavigation !== undefined) {
      const path = pendingNavigation;
      pendingNavigation = undefined;
      listener(path);
    }
    return () => navigationListeners.delete(listener);
  },
  openExternal: (url) => invoke('mute:external', url),
  getSettings: () => invoke('mute:settings:get'),
  saveSettings: (input) => invoke('mute:settings:save', input),
  savePreferences: (input) => invoke('mute:preferences:save', input),
  getZoomFactor: () => invoke('mute:zoom:get'),
  setZoomFactor: (factor) => invoke('mute:zoom:set', factor),
  removeAllData: () => invoke('mute:data:remove'),
  onOpenSettings: (listener) => {
    if (typeof listener !== 'function') throw new TypeError('A settings listener is required.');
    settingsListeners.add(listener);
    if (pendingSettings !== undefined) {
      const section = pendingSettings;
      pendingSettings = undefined;
      listener(section);
    }
    return () => settingsListeners.delete(listener);
  },
  getPreferences: () => invoke('mute:preferences:get'),
  takeAppOpening: (consented, distinctId) =>
    invoke('mute:analytics:opening', consented, distinctId),
  getFeedbackContext: () => invoke('mute:feedback:context'),
  captureFeedbackScreenshot: () => invoke('mute:feedback:capture'),
  onFeedbackRequested: (listener) => {
    if (typeof listener !== 'function') throw new TypeError('A feedback listener is required.');
    feedbackListeners.add(listener);
    if (pendingFeedback) {
      pendingFeedback = false;
      listener();
    }
    return () => feedbackListeners.delete(listener);
  },
  setTheme: (theme) => invoke('mute:preferences:theme', theme),
  getChatReadCursor: (ownerId, threadId) => invoke('mute:chat-read:get', ownerId, threadId),
  setChatReadCursor: (ownerId, threadId, cursor) =>
    invoke('mute:chat-read:set', ownerId, threadId, cursor),
  onFocusMessage: (listener) => {
    if (typeof listener !== 'function') throw new TypeError('A message listener is required.');
    focusListeners.add(listener);
    if (pendingFocus !== undefined) {
      const target = pendingFocus;
      pendingFocus = undefined;
      listener(target);
    }
    return () => focusListeners.delete(listener);
  },
  onPreferences: (listener) => {
    const receive = (_event, value) => listener(value);
    ipcRenderer.on('mute:preferences', receive);
    return () => ipcRenderer.removeListener('mute:preferences', receive);
  },
});
