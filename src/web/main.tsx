import { App } from './app';
import { AppRoot } from './components/app-boundary';
import { createPageErrorReporter, describeThrown } from './lib/page-error-reporting';
import { OwnChromeContext } from './components/screen-chrome';
import { initializeTheme } from './lib/theme';
import { initializeFocusVisibility } from './lib/focus';
import { claimAccess, sessionStore } from './lib/session';
import { subscribeAppEvents } from './lib/app-events';
import { recordFeedbackError } from './lib/feedback-errors';
import './components/dialog.css';
import './components/workspace-command.css';
import './styles.css';
import './components/tabs.css';
import './components/message-actions.css';
import './components/action-card.css';
import './components/schedule-run.css';
import './components/model-failure.css';
import './components/telegram-chat-link.css';
import './components/private-entry.css';
import './components/app-discovery-dialog.css';
import './components/composer.css';
import './pages/chat.css';
import './components/request-panel.css';
import './components/parts-board.css';
import './components/work-panel.css';
import './theme.css';
import './design/mute-chat.css';
import './design/settings-panel.css';
import './design/room.css';
import './design/workspace-desktop.css';
import './design/vault-page.css';
import './design/onboarding.css';
import './pages/secondary-pages.css';

// The approved surface: the room, the one glass system and the Orbit.
document.documentElement.dataset.surface = 'room';
import './pages/apps.css';
import './components/integration-card.css';
import './components/app-connection-dialog.css';
import './pages/channels.css';
import './pages/tasks.css';
import './pages/templates.css';
import './pages/memory.css';
import './pages/usage.css';
import './pages/plan-controls.css';
import './components/emoji-picker.css';
import './components/attachment-images.css';
import './components/attachment-card.css';
import './components/artifact-drawer.css';
import './components/trace-drawer.css';
import './components/mute-canvas.css';
import './components/vault-details.css';
import './pages/browser.css';
import './pages/privacy.css';
import './pages/onboarding/onboarding.css';
import './pages/onboarding/steps/welcome.css';
import './pages/onboarding/steps/brain.css';
import './pages/onboarding/steps/task.css';
import './pages/onboarding/steps/notifications.css';
import './components/app-account-manager.css';
import './components/whatsapp-setup.css';
import './components/account-settings.css';
import './components/data-sharing.css';
import './components/time-picker.css';
import './components/voice-settings.css';
import './components/feedback.css';
import './components/desktop-update-toast.css';
import './components/survey-card.css';
import './components/editor-formatting.css';
import './components/feedback-attachments.css';
import './components/feedback-diagnostics.css';
import './components/telegram-setup.css';
import './components/models.css';
import './components/connect-row.css';
import './components/search-picker.css';
import './components/sidebar-unread.css';
import './components/action-menu.css';
import './components/tooltip.css';

initializeTheme();
initializeFocusVisibility();
/*
 * The app's own recorder, and the shell's log. `recordFeedbackError` keeps the entry for the feedback
 * dialog and returns early until an owner id exists, so on a first run with no session it keeps
 * nothing - these two routes were silent in every build for that reason. The reporter is the same
 * one the error boundary uses, deduplicated and capped, so a rejection loop cannot fill the log.
 */
const reportPageError = createPageErrorReporter();
window.addEventListener('error', (event) => {
  const thrown = event.error ?? event.message;
  recordFeedbackError('error', thrown);
  reportPageError(describeThrown(thrown));
});
window.addEventListener('unhandledrejection', (event) => {
  recordFeedbackError('rejection', event.reason);
  reportPageError(describeThrown(event.reason));
});
let analyticsClient: Promise<typeof import('./lib/analytics-client')> | undefined;
sessionStore.subscribe(() => {
  const { session } = sessionStore.getSnapshot();
  const configuration = session?.user ? session.analytics : undefined;
  if (!analyticsClient && !configuration?.enabled) return;
  analyticsClient ??= import('./lib/analytics-client');
  void analyticsClient.then(({ configureAnalytics }) => configureAnalytics(configuration));
});

if (window.location.pathname === '/trust')
  window.history.replaceState(
    null,
    '',
    `${window.location.search.startsWith('?add=') ? `/vault${window.location.search}` : '/usage'}${window.location.hash}`,
  );
window.addEventListener('hashchange', async () => {
  if (await claimAccess()) await sessionStore.refresh();
});
/* The app's event stream, for a composition root that needs one stream rather than a second
   socket beside this one. Structural on purpose: nothing here knows who is listening. */
export function subscribeAppEventsForHost(handlers: {
  open(): void;
  error(): void;
  message(event: MessageEvent<string>): void;
}) {
  return subscribeAppEvents(undefined, handlers);
}

/* `ownChrome` says whether the caller draws chrome around this app. The default keeps the
   app's own headers, which is what it drew as the whole surface. A composition root that
   draws its own says so, and the screens inside stop drawing the second copy. */
export function WebApp({ ownChrome = true }: { ownChrome?: boolean } = {}) {
  return (
    <AppRoot>
      {(sessionState) => (
        <OwnChromeContext.Provider value={ownChrome}>
          <App sessionState={sessionState} />
        </OwnChromeContext.Provider>
      )}
    </AppRoot>
  );
}

/* What the layer starts, and the one thing a caller may wait for: the access claim. It is a
   promise because the app used to draw nothing until the claim had answered, and a composition
   root that mounts this has to keep that order or its first requests race the session cookie. */
export function startWeb(): Promise<void> {
  return claimAccess().then(
    () => undefined,
    () => undefined,
  );
}
