import type { ReactNode } from 'react';
import { BrandMark, BrandWord } from './brand';

// The conversation screen's own chrome, and the only chrome it has: one small brand line at the
// Top, the conversation itself, and one Settings line at the bottom. No rail, no search, no report
// Button, no panel toggle and no gear, because the owner removed all of them from this screen.
export function ConversationFrame({
  children,
  onSettings,
}: {
  children: ReactNode;
  onSettings?: (anchor: HTMLElement) => void;
}) {
  return (
    <div className="conversation-frame">
      <header className="conversation-brand">
        <span className="conversation-brand-glyph" aria-hidden="true">
          <BrandMark />
        </span>
        <span className="conversation-brand-word">
          <BrandWord />
        </span>
      </header>
      <div className="conversation-body">{children}</div>
      <footer className="conversation-settings">
        {onSettings && (
          <button type="button" onClick={(event) => onSettings(event.currentTarget)}>
            Settings
          </button>
        )}
      </footer>
    </div>
  );
}
