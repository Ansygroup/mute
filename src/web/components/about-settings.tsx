import { useEffect, useState } from 'react';
import { communityLinks } from '../../shared/onboarding';
import {
  checkDesktopUpdate,
  desktopFeedbackContext,
  installOfflineDesktopUpdate,
  rollbackDesktopUpdate,
} from '../lib/desktop';
import { shortcutLabel, sidebarItems } from '../lib/navigation';

/**
 * Version, shortcuts and where to talk to other people using Mute.
 *
 * No licence or upstream line here on purpose: the LICENSE and NOTICE files stay in the
 * repository, which is where the licence obligation lives, and the interface carries neither.
 */
export function AboutSettings() {
  const [version, setVersion] = useState<string>();
  const [updateState, setUpdateState] = useState<string>();
  const [checking, setChecking] = useState(false);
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
          Updates come only from Mute's own release channel. A new version asks before it
          restarts, and you can return to the previous version if needed.
        </p>
        <div className="account-preference-row">
          <span>Updates</span>
          <button
            type="button"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              setUpdateState(undefined);
              void checkDesktopUpdate()
                .then((status) =>
                  setUpdateState(
                    status.readyVersion
                      ? `Mute ${status.readyVersion} is ready.`
                      : status.failure
                        ? status.failure.message
                        : 'Mute is up to date.',
                  ),
                )
                .catch((error: Error) => setUpdateState(error.message))
                .finally(() => setChecking(false));
            }}
          >
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
        </div>
        <div className="account-preference-row">
          <span>Offline update</span>
          <button
            type="button"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              setUpdateState(undefined);
              void installOfflineDesktopUpdate()
                .then((result) =>
                  setUpdateState(
                    result.cancelled
                      ? 'Offline update cancelled.'
                      : result.installed
                        ? `Mute ${result.version} installed from this computer.`
                        : `Mute ${result.failedVersion} did not pass its health check; Mute ${result.version} was restored.`,
                  ),
                )
                .catch((error: Error) => setUpdateState(error.message))
                .finally(() => setChecking(false));
            }}
          >
            Install from file…
          </button>
        </div>
        <div className="account-preference-row">
          <span>Previous version</span>
          <button
            type="button"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              setUpdateState(undefined);
              void rollbackDesktopUpdate()
                .then((result) =>
                  setUpdateState(
                    result.cancelled
                      ? 'Rollback cancelled.'
                      : result.rolledBack
                        ? `Returned to Mute ${result.version}.`
                        : `Rollback did not pass its health check; Mute ${result.version} is still installed.`,
                  ),
                )
                .catch((error: Error) => setUpdateState(error.message))
                .finally(() => setChecking(false));
            }}
          >
            Roll back
          </button>
        </div>
        {updateState ? (
          <p className="field-hint" role="status">
            {updateState}
          </p>
        ) : null}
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
