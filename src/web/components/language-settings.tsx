import { useId, useState } from 'react';
import type { AccountPreferences } from '../../shared/account';
import type { ReplyLanguage } from '../../shared/language';
import { usePageData } from '../hooks/use-page-data';
import { savePreferences } from '../lib/preferences';
import { Button, Loading, Notice } from './ui';

/**
 * The reply language, and the honest state of the interface language.
 *
 * The interface has no other language yet: every string in the app is written in English and there
 * is no right-to-left layout, so the row states that instead of offering a switch that would do
 * nothing. The reply language is a stored preference; automatic is the behaviour the app already
 * has, which decides per message from the owner's own letters (`src/shared/language.ts`).
 */
export function LanguageSettings() {
  const id = useId();
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const saved: ReplyLanguage | null = data?.replyLanguage ?? null;
  const choices: Array<{ value: ReplyLanguage | null; label: string }> = [
    { value: null, label: 'Automatic' },
    { value: 'Arabic', label: 'Always Arabic' },
    { value: 'English', label: 'Always English' },
  ];

  async function choose(replyLanguage: ReplyLanguage | null) {
    if (busy || replyLanguage === saved) return;
    setBusy(true);
    setError('');
    try {
      await savePreferences({ replyLanguage });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The language could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span id={`${id}-interface`}>Interface language</span>
          <span className="field-hint">English</span>
        </div>
        <p className="field-hint">
          Arabic is not available yet: the interface is written in English and has no right-to-left
          layout. Replies can already be in Arabic, below.
        </p>
      </section>
      <section className="account-region">
        <div className="account-preference-row">
          <span id={`${id}-replies`}>Reply language</span>
          {loading ? (
            <Loading />
          ) : (
            <div className="settings-segmented" role="group" aria-labelledby={`${id}-replies`}>
              {choices.map((choice) => (
                <Button
                  key={choice.label}
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy || !data}
                  aria-pressed={saved === choice.value}
                  onClick={() => void choose(choice.value)}
                >
                  {choice.label}
                </Button>
              ))}
            </div>
          )}
        </div>
        <p className="field-hint">
          Automatic answers in the language of each message: Arabic once Arabic is a fifth of its
          letters. A pinned language answers in that language whatever you write.
        </p>
        {loadError && <Notice>{loadError}</Notice>}
        {error && <Notice>{error}</Notice>}
      </section>
      {loadError && (
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>
          Try again
        </Button>
      )}
    </>
  );
}
