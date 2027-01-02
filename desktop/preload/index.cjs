const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...values) =>
  ipcRenderer.invoke(channel, ...values).catch((error) => {
    throw new Error(
      String(error?.message).replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''),
    );
  });

function subscribe(channel, listener) {
  const receive = (_event, value) => listener(value);
  ipcRenderer.on(channel, receive);
  return () => ipcRenderer.removeListener(channel, receive);
}

contextBridge.exposeInMainWorld('muteDesktop', {
  ready: () => invoke('mute:renderer-ready'),
  reportError: (detail) => invoke('mute:renderer-error', detail),
  status: () => invoke('mute:status'),
  getSettings: () => invoke('mute:settings:get'),
  getConnection: () => invoke('mute:connection:get'),
  saveConnection: (input) => invoke('mute:connection:save', input),
  openConnectionSettings: () => invoke('mute:connection:open'),
  closeConnectionSettings: () => invoke('mute:connection:close'),
  continueOnboarding: () => invoke('mute:onboarding:continue'),
  saveSettings: (input) => invoke('mute:settings:save', input),
  getPreferences: () => invoke('mute:preferences:get'),
  prepare: (options) => invoke('mute:prepare', options),
  warmup: () => invoke('mute:warmup'),
  importRuntime: () => invoke('mute:runtime:import'),
  installWsl: () => invoke('mute:runtime:install-wsl'),
  chooseComputerDirectory: () => invoke('mute:runtime:choose-folder'),
  showStartupLog: () => invoke('mute:startup-log:show'),
  openStartupFeedback: () => invoke('mute:startup-feedback:open'),
  closeStartupFeedback: () => invoke('mute:startup-feedback:close'),
  startupFeedback: (action, input) => invoke('mute:startup-feedback:action', action, input),
  onStartupFeedback: (listener) => subscribe('mute:startup-feedback:open', listener),
  onStatus: (listener) => subscribe('mute:status', listener),
  onPreferences: (listener) => subscribe('mute:preferences', listener),
});
