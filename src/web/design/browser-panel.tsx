import { useBrowserState } from '../hooks/use-browser-state';
import { BrowserScreen } from '../components/browser-screen';
import { MuteBack } from './mute-icons';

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
        <button type="button" className="mute-head-control" aria-label="Close browser" onClick={onClose}>
          <MuteBack size={20} />
        </button>
        <h2 className="mute-menu-title">Browser</h2>
        <span className="mute-head-spacer" aria-hidden="true" />
      </div>
      <div className="mute-browser-body">
        {error && <p className="mute-browser-note">{error}</p>}
        <BrowserScreen data={data} onStopped={browserStopped} />
      </div>
    </div>
  );
}
