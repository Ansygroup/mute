import { useEffect, useState } from 'react';
import { communityLinks } from '../../shared/onboarding';
import { desktopFeedbackContext } from '../lib/desktop';
import { shortcutLabel, sidebarItems } from '../lib/navigation';

/**
 * Version, shortcuts and where to talk to other people using Mute.
 *
 * No licence or upstream line here on purpose: the LICENSE and NOTICE files stay in the
 * repository, which is where the licence obligation lives, and the interface carries neither.
 */
export function AboutSettings() {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    let active = true;
    void desktopFeedbackContext()?.then((context) => {
      if (active) setVersion(context.appVersion);
    });
    return () => {
      active = false;
    };
  }, []);
  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Version</span>
          <span className="field-hint">{version ?? 'Web'}</span>
        </div>
        <p className="field-hint">
          Updates arrive with the app. A new version asks before it restarts.
        </p>
      </section>
      <section className="account-region">
        <h3>Keyboard</h3>
        <ul className="about-shortcuts">
          {sidebarItems.map((item) => (
            <li key={item.path}>
              <span>{item.label}</span>
              <kbd>{shortcutLabel(item.key)}</kbd>
            </li>
          ))}
          <li>
            <span>Show or hide the sidebar</span>
            <kbd>{shortcutLabel('b')}</kbd>
          </li>
          <li>
            <span>Leave a page or close a dialog</span>
            <kbd>Esc</kbd>
          </li>
        </ul>
      </section>
      {(communityLinks.discord || communityLinks.forum) && (
        <section className="account-region account-links">
          <h3>Community</h3>
          <p className="field-hint">
            {communityLinks.discord ? (
              <>
                Talk with other Mute users on{' '}
                <a href={communityLinks.discord} target="_blank" rel="noreferrer">
                  Discord
                </a>
                {communityLinks.forum ? ' or share ideas in the ' : '.'}
              </>
            ) : null}
            {communityLinks.forum ? (
              <a href={communityLinks.forum} target="_blank" rel="noreferrer">
                the forum
              </a>
            ) : null}
            {communityLinks.discord && communityLinks.forum ? '.' : null}
          </p>
        </section>
      )}
    </>
  );
}
