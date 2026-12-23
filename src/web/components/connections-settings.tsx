import { Button } from './ui';
import { navigate } from '../lib/navigation';

/**
 * One door to everything Mute connects through.
 *
 * The pages themselves stay where they are: Channels holds the pairing for Telegram and WhatsApp,
 * and Apps holds the connected services. This section exists so a person looking for "how is Mute
 * reaching me, and what can it act in" finds it in Settings instead of guessing that those are
 * separate pages.
 */
export function ConnectionsSettings() {
  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Chat apps</span>
          <Button variant="secondary" size="sm" onClick={() => navigate('/channels')}>
            Open Channels
          </Button>
        </div>
        <p className="field-hint">
          Telegram and WhatsApp: where Mute reaches you when the app is closed, and where you can
          write to it from your phone.
        </p>
      </section>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Apps</span>
          <Button variant="secondary" size="sm" onClick={() => navigate('/apps')}>
            Open Apps
          </Button>
        </div>
        <p className="field-hint">
          The services Mute can act in, and the accounts it uses for them.
        </p>
      </section>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Model providers</span>
          <span className="field-hint">Models</span>
        </div>
        <p className="field-hint">
          Where your words go. Kept next to the models they serve, in this page&rsquo;s Models
          section.
        </p>
      </section>
    </>
  );
}
