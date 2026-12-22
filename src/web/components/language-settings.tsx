import { useId } from 'react';

/**
 * The language rows.
 *
 * Both are statements, not controls, and that is deliberate: the interface has no right-to-left
 * layout, so English is the only interface language there is, and Mute answers in English, so
 * there is nothing to choose. The stored reply-language preference stays in the plumbing, with a
 * null meaning this default; a second value later turns the row back into a control rather than a
 * migration.
 */
export function LanguageSettings() {
  const id = useId();
  return (
    <section className="account-region">
      <div className="account-preference-row">
        <span id={`${id}-interface`}>Interface language</span>
        <span className="field-hint">English</span>
      </div>
      <p className="field-hint">
        The interface is written in English and has no right-to-left layout, so there is no other
        interface language.
      </p>
      <div className="account-preference-row">
        <span id={`${id}-replies`}>Reply language</span>
        <span className="field-hint">English</span>
      </div>
      <p className="field-hint">
        Mute answers in English whatever language a message is written in.
      </p>
    </section>
  );
}
