import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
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
import { ZeroModelSettings } from '../components/zero-model';
import { RulesSettings } from '../components/rules-settings';
import { GeneralPreferences, QuietHours } from '../components/settings-preferences';
import { SkillsSettings } from '../components/skills-settings';
import { SettingsDraftContext, useSettingsDrafts } from '../components/settings-drafts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Switch,
} from '../components/ui';
import { WidenRequest } from '../components/widen-request';
import { selfDriveNotice, useSelfDrive } from '../components/self-drive';
import { usePageData } from '../hooks/use-page-data';
import { widenStatusAt, type WidenRequestRecord } from '../../shared/widen-requests';
import { captureAnalytics, type AnalyticsProperties } from '../lib/analytics';
import { errorMessage } from '../lib/api';
import { guardNavigation } from '../lib/navigation';
import { VoiceSettings } from '../components/voice-settings';
import type { AccountControls } from '../components/account-menu';
import { Memory, type MemoryNavigationState } from '../pages/memory';
import { desktopSettingsAvailable } from '../lib/desktop';
import { isSettingsPage, settingsSections } from '../../shared/settings-sections';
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
  /*
   * The Memory and Skills view belongs to the shell, not to the panel: the search, the stage and the
   * selection outlive a close, and the panel is handed them again when it opens. It is stored with
   * the owner it belongs to, so a different account never opens onto someone else's search.
   */
  /* Thirteen sections in a column is too long to scan, so the rail shows six groups and only the
     one you are in is open. Opening another closes the first; nothing is ever unreachable. */
  const [openedGroup, setOpenedGroup] = useState<string | null>(null);
  const [memoryView, setMemoryView] = useState<{ ownerId: string; view: MemoryNavigationState }>();
  const [skillsView, setSkillsView] = useState<{ ownerId: string; view: MemoryNavigationState }>();
  const memoryHere = memoryView?.ownerId === ownerId ? memoryView.view : undefined;
  const skillsHere = skillsView?.ownerId === ownerId ? skillsView.view : undefined;
  const desktop = desktopSettingsAvailable();
  const native = useDesktopSettings(desktop && open);
  /*
   * While Mute is driving its own window, the three surfaces it never changes are off, and a
   * surface the owner has asked to widen carries a marker in the rail so the request is found
   * without being told where to look.
   */
  const selfDrive = useSelfDrive(open);
  const driving = selfDrive.driving;
  const { data: widen } = usePageData<{ requests: WidenRequestRecord[] }>('/api/widen-requests');
  const asked = new Set<string>(
    (widen?.requests ?? [])
      .filter((request) => widenStatusAt(request) === 'pending')
      .map((request) => request.section),
  );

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

  /*
   * Which section is on screen, for the same reason the old page recorded it: the product needs to
   * know what people open, and deleting the page must not delete the fact it reported. Recorded once
   * per open and section, so a re-render is not a second view.
   */
  const opens = useRef(0);
  useEffect(() => {
    if (open) opens.current += 1;
  }, [open]);
  const recordedSection = useRef<string | null>(null);
  useEffect(() => {
    if (!open) return;
    // Once per opening and section: opening the panel again on the same section is a second view,
    // and a re-render is not.
    const key = `${opens.current}:${at}`;
    if (recordedSection.current === key) return;
    recordedSection.current = key;
    captureAnalytics('settings_viewed', {
      tab: at as AnalyticsProperties<'settings_viewed'>['tab'],
    });
  }, [open, at]);

  function choose(item: Section) {
    onTabChange?.(item.label);
  }

  /*
   * A change is held until the person says so. Every row registers its unsaved edit here, so
   * leaving - by the close button, by Chat, by Hand back, by Escape, by the browser going back -
   * opens the review instead of throwing the edit away. This is the old page's guard, moved with
   * the rows it protects rather than left behind with the page's stylesheet.
   */
  const { drafts, register } = useSettingsDrafts();
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const exitAction = useRef<(() => void) | null>(null);
  const allowExit = useRef(false);
  const active = useRef(true);
  const busy = saving || native.busy || account.saving || drafts.some((draft) => draft.busy);
  const current = useRef({ drafts, busy });
  current.current = { drafts, busy };
  const changed = drafts.filter((draft) => draft.changes.length);
  const changes = changed.flatMap((draft) => draft.changes);
  const runExit = useCallback((action: () => void) => {
    allowExit.current = true;
    action();
    queueMicrotask(() => {
      allowExit.current = false;
    });
  }, []);
  const requestExit = useCallback(
    (action: () => void) => {
      if (current.current.busy) {
        setError('Wait for the current change to finish.');
        return false;
      }
      if (current.current.drafts.some((draft) => draft.changes.length)) {
        exitAction.current = action;
        setReview(true);
        return false;
      }
      runExit(action);
      return true;
    },
    [runExit],
  );
  const leave = () => requestExit(onClose);
  /* Opening the message a memory or a skill came from leaves the panel, so it takes the same guard:
     an unsaved change is reviewed before the panel closes under it. */
  const openSource = (messageId: string) => requestExit(() => onOpenSource?.(messageId));

  /*
   * A setting can change without this panel changing it: Mute sets one from the chat, or the owner
   * changes it in another window. Each section reads its data once when it mounts, so without this
   * a spoken change would leave the panel showing a value it never went back to look at. It never
   * re-reads over unsaved work, because a remount would throw away the draft the guard protects.
   */
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const refresh = () => {
      if (current.current.busy || current.current.drafts.some((draft) => draft.changes.length))
        return;
      setReload((value) => value + 1);
    };
    window.addEventListener('mute:settings-refresh', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('mute:settings-refresh', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    return guardNavigation((path, proceed) => {
      if (allowExit.current || isSettingsPage(path.split(/[?#]/, 1)[0])) return true;
      if (!current.current.busy && !current.current.drafts.some((draft) => draft.changes.length))
        return true;
      requestExit(proceed);
      return false;
    });
  }, [open, requestExit]);
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (
        open &&
        (current.current.busy || current.current.drafts.some((draft) => draft.changes.length))
      )
        event.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const overlays = document.querySelectorAll<HTMLElement>(
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"][aria-expanded="true"], dialog[open]',
      );
      if (
        [...overlays].some(
          (overlay) =>
            !overlay.closest('[hidden], [inert]') &&
            overlay.dataset.state !== 'closed' &&
            overlay.getClientRects().length &&
            getComputedStyle(overlay).visibility !== 'hidden',
        )
      )
        return;
      event.preventDefault();
      leave();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open, requestExit]);

  async function saveAll(leaveAfter: boolean) {
    if (current.current.busy) return;
    const pending = current.current.drafts.filter((draft) => draft.changes.length);
    setSaving(true);
    setError('');
    let success = true;
    for (const draft of pending) {
      const latest = current.current.drafts.find((entry) => entry.id === draft.id);
      if (!latest || latest.revision !== draft.revision) {
        if (latest?.changes.length) success = false;
        continue;
      }
      try {
        if (!(await draft.save())) success = false;
      } catch (cause) {
        success = false;
        if (active.current) setError(errorMessage(cause));
      }
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!active.current) return;
    setSaving(false);
    if (!success || current.current.drafts.some((draft) => draft.changes.length)) {
      setError('Some changes still need attention. Your edits are kept.');
      return;
    }
    setReview(false);
    if (leaveAfter && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
  }
  function discardAll(leaveAfter: boolean) {
    if (current.current.busy) return;
    for (const draft of current.current.drafts) draft.discard();
    setError('');
    setReview(false);
    if (leaveAfter && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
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
        'These decide how Mute talks and when it works. Each one saves the moment you change it.',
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
      title: 'Zero',
      note: 'The model behind Mute: which one is running, and whether it is answering.',
      governs:
        'There is nothing to install and nothing to choose. If Zero is not answering, this says what it is waiting for.',
      rows: () => <ZeroModelSettings />,
    },
    {
      id: 'free-llm',
      label: 'Free LLM API',
      group: 'How Mute answers',
      title: 'Free LLM API',
      note: 'The free models Zero learns from when the one on this computer cannot answer.',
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
          onOpenSource={openSource}
          onViewChange={(view) => setSkillsView({ ownerId, view })}
          initialView={skillsHere}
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
          onOpenSource={openSource}
          onViewChange={(view) => setMemoryView({ ownerId, view })}
          stages={['tentative', 'observed', 'stated', 'archive']}
          initialView={memoryHere}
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
          onClick={leave}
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
            {GROUPS.map((group) => {
              const expanded = (openedGroup ?? section.group) === group;
              return (
                <div
                  key={group}
                  className="mute-settings-group"
                  data-open={expanded ? 'true' : 'false'}
                >
                  <button
                    type="button"
                    className="mute-settings-group-label"
                    aria-expanded={expanded}
                    onClick={() => setOpenedGroup(expanded ? '' : group)}
                  >
                    {group}
                  </button>
                  {expanded &&
                    SECTIONS.filter((item) => item.group === group).map((item) => (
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
                        {changed.some((draft) => draft.id.toLowerCase().startsWith(item.id)) ? (
                          <span className="mute-settings-dirty" aria-label="Unsaved changes" />
                        ) : null}
                        {asked.has(item.id) ? (
                          <span
                            className="mute-settings-ask"
                            role="img"
                            aria-label="Mute asked to change this"
                            title="Mute asked to change this"
                          />
                        ) : null}
                      </button>
                    ))}
                </div>
              );
            })}
          </nav>
        </div>
        <div className="mute-settings-window">
          <div className="mute-settings-frame">
            <div className="mute-browser-chrome">
              <button type="button" className="mute-browser-chat" onClick={leave}>
                <MuteBack size={14} />
                Chat
              </button>
              <span className="mute-browser-address">Settings</span>
              {changes.length ? (
                <span className="mute-settings-saved" data-state="unsaved" role="status">
                  {changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}
                </span>
              ) : null}
            </div>
            <div className="mute-settings-page">
              <h1 className="mute-settings-title">{section.title}</h1>
              <p className="mute-settings-note">{section.note}</p>
              <SettingsDraftContext.Provider value={register}>
                <div
                  key={reload}
                  className="mute-settings-columns"
                  /* Off only while Mute is driving AND the owner has not widened this surface. A
                     widened surface is one the owner has just agreed Mute may change, so locking it
                     against them as well made the agreement one-way. */
                  inert={
                    driving &&
                    !selfDrive.widened[section.id as 'rules' | 'computer' | 'privacy'] &&
                    ['rules', 'computer', 'privacy'].includes(section.id)
                      ? true
                      : undefined
                  }
                >
                  {section.rows()}
                  {section.id === 'rules' ||
                  section.id === 'computer' ||
                  section.id === 'privacy' ? (
                    <WidenRequest section={section.id} />
                  ) : null}
                </div>
              </SettingsDraftContext.Provider>
              {driving && selfDriveNotice(selfDrive) ? (
                <p className="mute-settings-driven" role="status">
                  {selfDriveNotice(selfDrive)}
                </p>
              ) : null}
              <p className="mute-settings-governs">{section.governs}</p>
            </div>
            <div className="mute-browser-controls">
              {changes.length ? (
                <>
                  <span className="mute-settings-unsaved">
                    {changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}
                  </span>
                  <span className="mute-settings-save-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => discardAll(false)}
                    >
                      Discard
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => void saveAll(false)}>
                      {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                  </span>
                </>
              ) : (
                <button type="button" className="mute-browser-handback" onClick={leave}>
                  Hand back to Mute
                </button>
              )}
            </div>
            {error ? (
              <p className="mute-settings-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      <Dialog
        open={review}
        onOpenChange={(next) => {
          if (saving) return;
          setReview(next);
          if (!next) exitAction.current = null;
        }}
      >
        <DialogContent className="mute-settings-review">
          <DialogTitle>{exitAction.current ? 'Save your changes?' : 'Unsaved changes'}</DialogTitle>
          <DialogDescription>
            {exitAction.current
              ? 'Review your edits before leaving Settings.'
              : 'These changes haven’t been saved.'}
          </DialogDescription>
          <ul className="mute-settings-change-list">
            {changes.map((change, index) => (
              <li key={`${change.label}-${index}`}>
                <span className="mute-settings-change-label">{change.label}</span>
                <span className="mute-settings-change-before">{change.before || 'Not set'}</span>
                <span aria-hidden="true">→</span>
                <strong>{change.after || 'Not set'}</strong>
              </li>
            ))}
          </ul>
          <div className="mute-settings-review-actions">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => discardAll(Boolean(exitAction.current))}
            >
              Discard
            </Button>
            <Button disabled={busy} onClick={() => void saveAll(Boolean(exitAction.current))}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
            {exitAction.current ? null : (
              <Button variant="ghost" onClick={() => setReview(false)}>
                Keep editing
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
