import { useState, type ReactElement } from 'react';
import { ComputerUseSettings } from '../components/computer-use-settings';
import { LanguageSettings } from '../components/language-settings';
import { VoiceSettings } from '../components/voice-settings';
import { MuteBack } from './mute-icons';
import './settings-panel.css';

/* Settings, in the shell he approved tonight: the creature's disc on the left with the
   section list under it, one window inside the green smoky frame, and the controls bar
   along its foot. The window holds one section at a time in two columns of rows.

   The rows themselves are the app's own - the same components the old settings page
   renders - reused in place, not rewritten. A section whose rows have not been moved
   into this window yet says so instead of drawing a control that does nothing. */

type Section = {
  id: string;
  label: string;
  title: string;
  note: string;
  governs: string;
  rows: () => ReactElement;
};

const SECTIONS: Section[] = [
  {
    id: 'general',
    label: 'General',
    title: 'General',
    note: 'How Mute behaves before it starts working, and what it waits for.',
    governs:
      'These decide how Mute talks and when it works. Everything here is saved the moment you change it.',
    rows: () => <LanguageSettings />,
  },
  {
    id: 'voice',
    label: 'Voice',
    title: 'Voice',
    note: 'How it hears me, and how it talks back.',
    governs:
      'Voice runs on this computer. The microphone and the speaker it uses are the ones your system gives it.',
    rows: () => <VoiceSettings onBusyChange={() => {}} />,
  },
  {
    id: 'browser',
    label: 'Browser',
    title: 'Browser',
    note: 'What Mute may do in the browser, and when it asks first.',
    governs:
      'Mute opens the browser in its own private computer. Nothing here reaches your own browser or its tabs.',
    rows: () => <ComputerUseSettings />,
  },
];

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [at, setAt] = useState('general');
  if (!open) return null;
  const section = SECTIONS.find((item) => item.id === at) ?? SECTIONS[0];

  return (
    <div className="mute-settings" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="mute-menu-head">
        <button
          type="button"
          className="mute-head-control"
          aria-label="Close settings"
          onClick={onClose}
        >
          <MuteBack size={20} />
        </button>
        <h2 className="mute-menu-title">Settings</h2>
        <span className="mute-head-spacer" aria-hidden="true" />
      </div>
      <div className="mute-settings-body">
        <div className="mute-settings-rail">
          <div className="mute-settings-plate">
            <img src="/mute/plush.png" alt="" />
          </div>
          <nav className="mute-settings-list" aria-label="Settings sections">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="mute-settings-item"
                data-current={item.id === section.id ? 'true' : 'false'}
                aria-current={item.id === section.id ? 'page' : undefined}
                onClick={() => setAt(item.id)}
              >
                <span className="mute-settings-dot" aria-hidden="true" />
                {item.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="mute-settings-window">
          <div className="mute-settings-frame">
            <div className="mute-browser-chrome">
              <button type="button" className="mute-browser-chat" onClick={onClose}>
                <MuteBack size={14} />
                Chat
              </button>
              <span className="mute-browser-address">Settings</span>
              <span className="mute-settings-saved">Saved as you go</span>
            </div>
            <div className="mute-settings-page">
              <h1 className="mute-settings-title">{section.title}</h1>
              <p className="mute-settings-note">{section.note}</p>
              <div className="mute-settings-columns">{section.rows()}</div>
              <p className="mute-settings-governs">{section.governs}</p>
            </div>
            <div className="mute-browser-controls">
              <span className="mute-browser-controls-dot" aria-hidden="true" />
              You have the controls
              <button type="button" className="mute-browser-handback" onClick={onClose}>
                Hand back to Mute
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
