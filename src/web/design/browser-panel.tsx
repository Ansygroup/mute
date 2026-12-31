import { Suspense, lazy } from 'react';
import { useBrowserState } from '../hooks/use-browser-state';
import { MuteBack } from './mute-icons';

/* The screen is loaded when the panel opens, not when the chat page mounts. It
   carries the live frame and its own stylesheet, and the chat page has no use for
   either until the owner asks for the browser: importing it eagerly put the whole
   browser surface in the chat page's module graph, which is weight the first
   screen does not need and one more thing that has to load before typing works. */
const BrowserScreen = lazy(async () => {
  const module = await import('../components/browser-screen');
  return { default: module.BrowserScreen };
});

/* The browser, as a panel over the chat, showing the tab Mute is driving. This is
   the app's own live browser surface - the same /api/browser session and the same
   frames the agent's tab produces - not a second browser and not a picture of one.
   If no session is open it says so, because that is the truth; it never draws a
   page nobody is on. */

export function BrowserPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, error, browserStopped } = useBrowserState();

  if (!open) return null;

  return (
    <div className="mute-browser" role="dialog" aria-modal="true" aria-label="Browser">
      <div className="mute-menu-head">
        <button
          type="button"
          className="mute-head-control"
          aria-label="Close browser"
          onClick={onClose}
        >
          <MuteBack size={20} />
        </button>
        <h2 className="mute-menu-title">Browser</h2>
        <span className="mute-head-spacer" aria-hidden="true" />
      </div>
      <div className="mute-browser-body">
        {error && <p className="mute-browser-note">{error}</p>}
        <Suspense fallback={null}>
          <BrowserScreen data={data} onStopped={browserStopped} />
        </Suspense>
      </div>
    </div>
  );
}
