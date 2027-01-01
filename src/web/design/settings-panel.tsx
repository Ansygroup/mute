import { useEffect, useState, type ReactElement } from 'react';
import { AboutSettings } from '../components/about-settings';
import { AgentsSettings } from '../components/agents-settings';
import { BrowserNotificationSettings } from '../components/browser-notifications';
import { ComputerUseSettings } from '../components/computer-use-settings';
import { ConnectionsSettings } from '../components/connections-settings';
import { DataSharing } from '../components/data-sharing';
import { useDesktopSettings } from '../components/desktop-settings';
import { FreeLlmSettings } from '../components/free-llm-settings';
import { LanguageSettings } from '../components/language-settings';
import { LocalFilesSettings } from '../components/local-files-settings';
import { ModelSettings } from '../components/models';
import { RulesSettings } from '../components/rules-settings';
import { GeneralPreferences, QuietHours } from '../components/settings-preferences';
import { SkillsSettings } from '../components/skills-settings';
import { Switch } from '../components/ui';
import { VoiceSettings } from '../components/voice-settings';
import type { AccountControls } from '../components/account-menu';
import { Memory, type MemoryNavigationState } from '../pages/memory';
import { desktopSettingsAvailable } from '../lib/desktop';
import { settingsSections } from '../../shared/settings-sections';
import { MuteBack } from './mute-icons';

/* Settings, in the shell he approved tonight: the creature's disc on the left with the
   section list under it, one window inside the green smoky frame, and the controls bar
   along its foot. The window holds one section at a time in two columns of rows.

   All thirteen sections are here, in the order a person looks for a thing rather than the
   order the app grew them. The rows are the app's own components - the same ones the old
   settings page renders - reused in place, not rewritten. When the old page goes, these
   are what is left of it. */

type Section = {
  id: string;
  label: string;
  group: string;
  title: string;
  note: string;
  governs: string;
  rows: () => ReactElement;
};

const GROUPS = [
  'This computer',
  'How Mute answers',
  'What it does',
  'What it remembers',
  'What it can reach',
  'What leaves the computer',
] as const;

/** The desktop's own notification switches, which the old page also renders. */
function DesktopNotifications({ native }: { native: ReturnType<typeof useDesktopSettings> }) {
  if (!native.settings) return null;
  return (
    <section className="account-region">
      <div className="account-preference-row">
        <span>Notifications</span>
        <Switch
          checked={native.settings.notifications ?? false}
          disabled={native.busy || !native.settings}
          aria-label="Notifications"
          onCheckedChange={(notifications) => void native.save({ notifications }).catch(() => {})}
        />
      </div>
      <div className="account-preference-row">
        <span>Play a sound</span>
        <Switch
          checked={native.settings.notificationSound ?? false}
          disabled={native.busy || !native.settings || !native.settings.notifications}
          aria-label="Play a sound"
          onCheckedChange={(notificationSound) =>
            void native.save({ notificationSound }).catch(() => {})
          }
        />
      </div>
      <p className="field-hint">
        If they don’t appear, check your computer’s notification and Focus settings.
      </p>
    </section>
  );
}

const sectionId = (label: string | undefined) =>
  settingsSections.find((section) => section.label === label)?.id ?? 'general';

export function SettingsPanel({
  open,
  onClose,
  account,
  ownerId,
  initialTab,
  onOpenSource,
  onTabChange,
}: {
  open: boolean;
  onClose: () => void;
  account: AccountControls;
  ownerId: string;
  /** The section the URL asked for, by the name the link table uses. */
  initialTab?: string;
  onOpenSource?(messageId: string): void;
  onTabChange?(label: string, replace?: boolean): void;
}) {
  /* The URL owns which section is on screen. A rail click navigates, and the navigation comes
     back as `initialTab`, so there is one answer to what is open rather than two that can drift. */
  const at = sectionId(initialTab);
  const [memoryView, setMemoryView] = useState<MemoryNavigationState>();
  const [skillsView, setSkillsView] = useState<MemoryNavigationState>();
  const desktop = desktopSettingsAvailable();
  const native = useDesktopSettings(desktop && open);

  /*
   * Says which settings section is on screen, so computer use can refuse the three surfaces Mute
   * never changes while it drives this page. The panel is the only thing that knows, and a driver
   * working the mouse and the keyboard cannot change what it reports.
   */
  useEffect(() => {
    const report = (shown: string | null) =>
      fetch('/api/computer-use/self-surface', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ section: shown }),
      }).catch(() => {});
    void report(open ? at : null);
    return () => {
      void report(null);
    };
  }, [open, at]);

  function choose(item: Section) {
    onTabChange?.(item.label);
  }

  if (!open) return null;

  const SECTIONS: Section[] = [
    {
      id: 'general',
      label: 'General',
      group: 'This computer',
      title: 'General',
      note: 'How Mute behaves before it starts working, and what it waits for.',
      governs:
        'These decide how Mute talks and when it works. Everything here is saved the moment you change it.',
      rows: () => (
        <>
          <GeneralPreferences account={account} native={native} desktop={desktop} />
          <LanguageSettings />
        </>
      ),
    },
    {
      id: 'notifications',
      label: 'Notifications',
      group: 'This computer',
      title: 'Notifications',
      note: 'When it is allowed to get your attention, and when it stays quiet.',
      governs: 'A notification that never arrives leaves Mute waiting on you for nothing.',
      rows: () => (
        <>
          {desktop ? <DesktopNotifications native={native} /> : null}
          <BrowserNotificationSettings ownerId={ownerId} />
          <QuietHours />
        </>
      ),
    },
    {
      id: 'voice',
      label: 'Voice & audio',
      group: 'This computer',
      title: 'Voice & audio',
      note: 'How it hears me, and how it talks back.',
      governs:
        'Voice runs on this computer. The microphone and the speaker it uses are the ones your system gives it.',
      rows: () => <VoiceSettings onBusyChange={() => {}} />,
    },
    {
      id: 'models',
      label: 'Models',
      group: 'How Mute answers',
      title: 'Models',
      note: 'Which mind answers, and what happens when one of them fails.',
      governs: 'A model that is not reachable is named here rather than failing mid-sentence.',
      rows: () => <ModelSettings />,
    },
    {
      id: 'free-llm',
      label: 'Free LLM API',
      group: 'How Mute answers',
      title: 'Free LLM API',
      note: 'The free keys Mute can fall back on when a paid one is not set.',
      governs:
        'Keys are checked before they are saved, so a dead one cannot sit here looking alive.',
      rows: () => <FreeLlmSettings />,
    },
    {
      id: 'rules',
      label: 'Rules',
      group: 'How Mute answers',
      title: 'Rules',
      note: 'What it may do without asking, and what it must ask about first.',
      governs: 'A rule is a permission with an edge. Anything not covered by one waits for you.',
      rows: () => <RulesSettings />,
    },
    {
      id: 'agents',
      label: 'Agents',
      group: 'What it does',
      title: 'Agents',
      note: 'How much it runs at once, and what it is doing right now.',
      governs: 'This computer runs one core, so the cap is the machine, not a preference.',
      rows: () => <AgentsSettings />,
    },
    {
      id: 'skills',
      label: 'Skills',
      group: 'What it does',
      title: 'Skills',
      note: 'The procedures it has learned, and where each one came from.',
      governs: 'A skill is read from its source, so what you see here is what it will follow.',
      rows: () => (
        <SkillsSettings
          onDone={onClose}
          onOpenSource={onOpenSource}
          onViewChange={setSkillsView}
          initialView={skillsView}
        />
      ),
    },
    {
      id: 'computer',
      label: 'Computer use',
      group: 'What it does',
      title: 'Computer use',
      note: 'What Mute may do in the browser, and when it asks first.',
      governs:
        'Mute opens the browser in its own private computer. Nothing here reaches your own browser or its tabs.',
      rows: () => <ComputerUseSettings />,
    },
    {
      id: 'memory',
      label: 'Memory',
      group: 'What it remembers',
      title: 'Memory',
      note: 'What it has kept, what it is only guessing, and what it has forgotten.',
      governs: 'Nothing leaves this machine to be remembered. A guess is marked as a guess.',
      rows: () => (
        <Memory
          onDone={onClose}
          onOpenSource={onOpenSource}
          onViewChange={setMemoryView}
          stages={['tentative', 'observed', 'stated', 'archive']}
          initialView={memoryView}
        />
      ),
    },
    {
      id: 'connections',
      label: 'Connections',
      group: 'What it can reach',
      title: 'Connections',
      note: 'The apps and accounts it is allowed to reach, and the road it uses to reach them.',
      governs: 'A connection you remove stops working everywhere at once, not only here.',
      rows: () => <ConnectionsSettings />,
    },
    {
      id: 'privacy',
      label: 'Privacy & data',
      group: 'What leaves the computer',
      title: 'Privacy & data',
      note: 'What is allowed off this machine, and what it keeps to itself.',
      governs: 'Anything switched off here stays on this computer, including the traces of a turn.',
      rows: () => (
        <>
          <DataSharing usage={account.usageData} traces={account.traces} />
          <LocalFilesSettings />
        </>
      ),
    },
    {
      id: 'about',
      label: 'About',
      group: 'What leaves the computer',
      title: 'About',
      note: 'Which build this is, and how to tell me something is wrong with it.',
      governs: 'The version here is the one running, not the one that was downloaded.',
      rows: () => <AboutSettings />,
    },
  ];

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
            {GROUPS.map((group) => (
              <div key={group} className="mute-settings-group">
                <span className="mute-settings-group-label">{group}</span>
                {SECTIONS.filter((item) => item.group === group).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="mute-settings-item"
                    data-current={item.id === section.id ? 'true' : 'false'}
                    aria-current={item.id === section.id ? 'page' : undefined}
                    onClick={() => choose(item)}
                  >
                    <span className="mute-settings-dot" aria-hidden="true" />
                    {item.label}
                  </button>
                ))}
              </div>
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
