import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  settingsSections as sections,
  settingsRailGroups,
  settingsRailFoot,
  type SettingsSectionId,
} from '../../shared/settings-sections';
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  Bot,
  Brain,
  CircleHelp,
  Ellipsis,
  Globe,
  KeyRound,
  ListChecks,
  Mic,
  Monitor,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
} from './icons';
import type { AccountControls, AccountTab } from './account-menu';
import { heldViewOf } from '../lib/held-view';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
  Switch,
} from './ui';
import { DataSharing } from './data-sharing';
import { LocalFilesSettings } from './local-files-settings';
import { ComputerUseSettings } from './computer-use-settings';
import { ModelSettings } from './models';
import { FreeLlmSettings } from './free-llm-settings';
import { VoiceSettings } from './voice-settings';
import { Memory, type MemoryNavigationState } from '../pages/memory';
import { GeneralPreferences, QuietHours } from './settings-preferences';
import { RulesSettings } from './rules-settings';
import { WidenRequest } from './widen-request';
import { usePageData } from '../hooks/use-page-data';
import { widenStatusAt, type WidenRequestRecord } from '../../shared/widen-requests';
import { AgentsSettings } from './agents-settings';
import { SkillsSettings } from './skills-settings';
import { ConnectionsSettings } from './connections-settings';
import { AboutSettings } from './about-settings';
import { LanguageSettings } from './language-settings';
import { SettingsDraftContext, useSettingsDrafts } from './settings-drafts';
import { ActionMenu, ActionMenuItem } from './action-menu';
import { BrowserNotificationSettings } from './browser-notifications';
import { useDesktopSettings } from './desktop-settings';
import {
  desktopRuntimeAvailable,
  desktopSettingsAvailable,
  removeDesktopData,
} from '../lib/desktop';
import { guardNavigation } from '../lib/navigation';
import { captureAnalytics, type AnalyticsProperties } from '../lib/analytics';
import { errorMessage } from '../lib/api';

const JUMP_GIVE_UP_MS = 500;

/** How often the page asks whether Mute is inside its own window while Settings is open. */
const SELF_DRIVE_POLL_MS = 2_000;

/**
 * What the page knows about Mute driving its own window: whether it is in there now, and which of the
 * three surfaces the owner has widened for a while.
 */
type SelfDrive = {
  driving: boolean;
  widened: { rules: boolean; computer: boolean; privacy: boolean };
};

const selfDriveIdle: SelfDrive = {
  driving: false,
  widened: { rules: false, computer: false, privacy: false },
};

/**
 * The line shown while Mute is driving, naming the surfaces that are off and saying what he can do
 * about it: a control that is off with no way out reads as a product that has hung. A surface the
 * owner has widened is not named, because Mute may use that one.
 */
function selfDriveNotice(selfDrive: SelfDrive) {
  const off = [
    selfDrive.widened.rules ? null : 'Rules',
    selfDrive.widened.computer ? null : 'Computer use',
    selfDrive.widened.privacy ? null : 'Privacy & data',
  ].filter((name): name is string => Boolean(name));
  if (!off.length) return '';
  const named =
    off.length === 1 ? off[0] : `${off.slice(0, -1).join(', ')} and ${off[off.length - 1]}`;
  return `Mute is driving these settings right now, so ${named} ${off.length === 1 ? 'is' : 'are'} off until it stops. If it looks stuck, stop the task from its card in chat.`;
}

/**
 * Whether Mute is inside its own window right now.
 *
 * Polled rather than read once, because a page that was already open when the driving started would
 * otherwise never learn it. The answer comes from the server's own record of Mute's last step, so a
 * page cannot make itself look driven and a driver cannot make itself look idle.
 */
function useSelfDrive(open: boolean) {
  const [state, setState] = useState<SelfDrive>(selfDriveIdle);
  useEffect(() => {
    if (!open) {
      setState(selfDriveIdle);
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = () => {
      void fetch('/api/computer-use', { headers: { accept: 'application/json' } })
        .then((response) => (response.ok ? response.json() : null))
        .then((status: Partial<SelfDrive> | null) => {
          if (active && status)
            setState({
              driving: status.driving === true,
              widened: { ...selfDriveIdle.widened, ...status.widened },
            });
        })
        .catch(() => {})
        .finally(() => {
          if (active) timer = setTimeout(poll, SELF_DRIVE_POLL_MS);
        });
    };
    poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [open]);
  return state;
}

const sectionIcons: Record<SettingsSectionId, typeof Settings> = {
  agents: Bot,
  skills: Sparkles,
  general: Settings,
  notifications: Bell,
  models: KeyRound,
  'free-llm': Server,
  voice: Mic,
  memory: Brain,
  rules: ListChecks,
  computer: Monitor,
  connections: Globe,
  privacy: ShieldCheck,
  about: CircleHelp,
};

export const settingsSections = sections.map((section) => ({
  ...section,
  icon: sectionIcons[section.id],
}));

export function isSettingsPage(path: string) {
  return settingsSections.some((section) => section.path === path);
}

export function AccountSettings({
  account,
  open,
  initialTab,
  openRequest,
  onOpenChange,
  onReplayOnboarding,
  onTabChange,
  onOpenSource,
}: {
  account: AccountControls;
  open: boolean;
  initialTab: AccountTab;
  openRequest: number;
  onOpenChange(open: boolean): void;
  onReplayOnboarding?(): void;
  onTabChange?(tab: AccountTab, replace?: boolean): void;
  onOpenSource?(messageId: string): void;
}) {
  const id = useId();
  const desktop = desktopSettingsAvailable();
  const native = useDesktopSettings(desktop && open);
  const { drafts, register } = useSettingsDrafts();
  const selected =
    settingsSections.find((section) => section.label === initialTab) ??
    settingsSections.find((section) => section.id === 'general') ??
    settingsSections[0];
  const [section, setSection] = useState<string>(selected.id);
  /*
   * Says which settings section is on screen, so computer use can refuse the three surfaces Mute
   * never changes while it drives this page. The page is the only thing that knows, and a driver
   * working the mouse and the keyboard cannot change what it reports.
   */
  useEffect(() => {
    const report = (shown: string | null) =>
      fetch('/api/computer-use/self-surface', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ section: shown }),
      }).catch(() => {});
    void report(open ? section : null);
    return () => {
      void report(null);
    };
  }, [open, section]);
  /*
   * A surface Mute has asked to widen. The marker in the sidebar is how the owner finds the request
   * without being told where to look; the card itself sits inside the refused section, where the
   * driver may not act.
   */
  const { data: widen } = usePageData<{ requests: WidenRequestRecord[] }>('/api/widen-requests');
  const asked = new Set<string>(
    (widen?.requests ?? [])
      .filter((request) => widenStatusAt(request) === 'pending')
      .map((request) => request.section),
  );
  const selfDrive = useSelfDrive(open);
  const driving = selfDrive.driving;
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const [privacyError, setPrivacyError] = useState('');
  const [removing, setRemoving] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const jumped = useRef<{ target: string; top: number } | null>(null);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const exitAction = useRef<(() => void) | null>(null);
  /*
   * The Memory view belongs to the page, not to the panel: the search, the stage and the selection
   * outlive a close, and the panel is handed them again when it mounts. It is stored per section,
   * with the owner it belongs to, so the one comparison in `heldView` is the whole rule for a
   * different account.
   */
  type MemoryViewSection = 'memory' | 'skills';
  const [memoryViews, setMemoryViews] = useState<{
    memory?: { ownerId: string; view: MemoryNavigationState };
    skills?: { ownerId: string; view: MemoryNavigationState };
  }>({});
  const allowExit = useRef(false);
  const active = useRef(true);
  const current = useRef({ drafts, busy: false });
  const busy =
    saving ||
    voiceBusy ||
    native.busy ||
    account.saving ||
    removing ||
    drafts.some((draft) => draft.busy);
  current.current = { drafts, busy };
  const changed = drafts.filter((draft) => draft.changes.length);
  const changes = changed.flatMap((draft) => draft.changes);
  const recorded = useRef('');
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
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  /*
   * A setting can change without this page changing it: Mute sets one from the chat, or the owner
   * changes it in another window. The page reads each section once when it mounts, so without this
   * the confirmation for a spoken change was a value the page never went back to look at. It re-reads
   * when Mute asks for a section and when the window comes back to the front, and it never does so
   * over unsaved work: a remount would throw away a draft the exit guard exists to protect.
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
      requestExit(() => onOpenChange(false));
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open, onOpenChange, requestExit]);
  function jump(target: string, smooth = false, focus = true) {
    // The section is chosen before anything is scrolled: in the packaged app the content shows one
    // Section at a time, so a section that is not on screen has no heading to scroll to, and a
    // Person pressing "Models" was left on General with nothing happening (measured on the
    // Installed 0.10.20 build, 2026-12-21).
    setSection(target);
    const scroller = content.current;
    const heading = document.getElementById(`${id}-${target}`);
    if (!scroller || !heading) return;
    const top = Math.max(
      0,
      Math.min(
        heading.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop -
          32,
        scroller.scrollHeight - scroller.clientHeight,
      ),
    );
    jumped.current = { target, top };
    if (jumpTimer.current) clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      jumpTimer.current = null;
      jumped.current = null;
    }, JUMP_GIVE_UP_MS);
    // Not every surface has scrollTo: a bare webview can lack it, and a DOM without layout has no
    // use for it. It used to be called unguarded, so the throw came out of a requestAnimationFrame
    // callback and took the settings page down mid-interaction instead of moving it. Where scrollTo
    // is missing the jump still happens, by setting scrollTop.
    if (typeof scroller.scrollTo === 'function')
      scroller.scrollTo({
        top,
        behavior:
          smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'smooth'
            : 'instant',
      });
    else scroller.scrollTop = top;
    setSection(target);
    if (focus) heading.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) {
      setReview(false);
      exitAction.current = null;
      return;
    }
    setError('');
    const frame = requestAnimationFrame(() => jump(selected.id));
    return () => cancelAnimationFrame(frame);
  }, [open, selected.id, openRequest]);
  useEffect(() => {
    const scroller = content.current;
    if (!open || !scroller) return;
    const release = () => {
      if (jumpTimer.current) clearTimeout(jumpTimer.current);
      jumpTimer.current = null;
      jumped.current = null;
    };
    const resized =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (jumped.current) jump(jumped.current.target, false, false);
          });
    for (const child of scroller.children) resized?.observe(child);
    const settings = scroller.closest('.account-settings') ?? scroller;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const name of events)
      settings.addEventListener(name, release, { passive: true, capture: true });
    return () => {
      if (jumpTimer.current) clearTimeout(jumpTimer.current);
      jumpTimer.current = null;
      resized?.disconnect();
      for (const name of events) settings.removeEventListener(name, release, { capture: true });
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = `${openRequest}:${section}`;
    if (recorded.current === key) return;
    recorded.current = key;
    captureAnalytics('settings_viewed', {
      tab: section as AnalyticsProperties<'settings_viewed'>['tab'],
    });
  }, [open, openRequest, section]);
  function trackScroll() {
    const scroller = content.current;
    if (!scroller) return;
    if (jumped.current && Math.abs(scroller.scrollTop - jumped.current.top) < 2)
      return setSection(jumped.current.target);
    const top = scroller.getBoundingClientRect().top;
    const reached = settingsSections.filter((candidate) => {
      const heading = document.getElementById(`${id}-${candidate.id}`);
      return heading && heading.getBoundingClientRect().top <= top + 108;
    });
    const atEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 4;
    setSection(atEnd ? 'privacy' : (reached.at(-1)?.id ?? 'general'));
  }
  async function saveAll(leave: boolean) {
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
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
  }
  function discardAll(leave: boolean) {
    if (current.current.busy) return;
    for (const draft of current.current.drafts) draft.discard();
    setError('');
    setReview(false);
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      runExit(action);
    }
  }
  /*
   * Two panels are on this page, Skills and Memory, and each keeps a view of its own. They search
   * different lists and show different stages, so one shared slot would let the panel that reports
   * last overwrite the other: the Skills panel would lose its search every time the Memory panel
   * published, and a source opened from one would leave its view where the other would read it.
   */
  const heldView = (section: MemoryViewSection) => heldViewOf(memoryViews[section], account);
  const keepView = (section: MemoryViewSection, view: MemoryNavigationState) =>
    setMemoryViews((held) => ({
      ...held,
      [section]: { ownerId: account.user?.id ?? '', view },
    }));
  const source = (section: MemoryViewSection) => (messageId: string, view: MemoryNavigationState) =>
    requestExit(() => {
      keepView(section, view);
      if (onOpenSource) onOpenSource(messageId);
      else window.dispatchEvent(new CustomEvent('mute:focus-message', { detail: { messageId } }));
    });
  const railById = new Map(settingsSections.map((item) => [item.id, item]));
  const railRow = (sectionId: SettingsSectionId) => {
    const item = railById.get(sectionId);
    if (!item) return null;
    const { id: key, label, icon: Icon } = item;
    return (
      <button
        key={key}
        type="button"
        className="settings-nav-item"
        aria-current={section === key ? 'location' : undefined}
        onClick={() => {
          jump(key, true);
          onTabChange?.(label);
        }}
      >
        <Icon size={20} aria-hidden="true" />
        <span>{label}</span>
        {changed.some((draft) => draft.id.toLowerCase().startsWith(key)) && (
          <span className="settings-dirty-dot" aria-label="Unsaved changes" />
        )}
        {asked.has(key) && (
          <span
            className="settings-ask-dot"
            role="img"
            aria-label="Mute asked to change this"
            title="Mute asked to change this"
          />
        )}
      </button>
    );
  };
  const railGroups = settingsRailGroups.map((group) => ({
    label: group.label,
    items: group.items as readonly SettingsSectionId[],
  }));
  const railFoot = settingsRailFoot;

  return (
    <SettingsDraftContext.Provider value={register}>
      <section
        className="account-settings settings-page"
        hidden={!open}
        aria-labelledby={`${id}-heading`}
      >
        {open && (
          <>
            <aside className="settings-sidebar">
              <header>
                <h1 id={`${id}-heading`} ref={title} tabIndex={-1}>
                  Settings
                </h1>
                {onReplayOnboarding && (
                  <ActionMenu
                    label="Settings options"
                    trigger={
                      <Button variant="ghost" size="icon" title="Settings options">
                        <Ellipsis size={18} />
                      </Button>
                    }
                    contentClassName="action-menu-compact"
                  >
                    {(close) => (
                      <ActionMenuItem
                        onClick={() => {
                          close();
                          requestExit(onReplayOnboarding);
                        }}
                      >
                        Replay onboarding
                      </ActionMenuItem>
                    )}
                  </ActionMenu>
                )}
              </header>
              <nav aria-label="Settings categories">
                {railGroups.map((group) => (
                  <div className="settings-group" key={group.label}>
                    <p className="settings-group-label">{group.label}</p>
                    {group.items.map((item) => railRow(item))}
                  </div>
                ))}
                <div className="settings-group settings-group-foot">
                  {railFoot.map((item) => railRow(item))}
                </div>
              </nav>
              <Button
                className="settings-back"
                variant="ghost"
                onClick={() => requestExit(() => onOpenChange(false))}
                title="Back"
                shortcut="Esc"
              >
                <ArrowLeft size={18} aria-hidden="true" />
                Back
              </Button>
            </aside>
            <div className="settings-main">
              <div className="settings-scroll" key={reload} ref={content} onScroll={trackScroll}>
                <div className="account-settings-body">
                  {driving && selfDriveNotice(selfDrive) && (
                    <p className="field-hint" role="status">
                      {selfDriveNotice(selfDrive)}
                    </p>
                  )}
                  {native.error && (
                    <Notice>
                      {native.error}
                      {!native.settings && (
                        <Button variant="ghost" size="sm" onClick={() => void native.refresh()}>
                          Try again
                        </Button>
                      )}
                    </Notice>
                  )}
                  <section className="settings-category" aria-labelledby={`${id}-general`}>
                    <h2 id={`${id}-general`} tabIndex={-1}>
                      General
                    </h2>
                    <GeneralPreferences account={account} native={native} desktop={desktop} />
                    <LanguageSettings />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-agents`}>
                    <h2 id={`${id}-agents`} tabIndex={-1}>
                      Agents
                    </h2>
                    <AgentsSettings />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-skills`}>
                    <h2 id={`${id}-skills`} tabIndex={-1}>
                      Skills
                    </h2>
                    <SkillsSettings
                      onDone={() => requestExit(() => onOpenChange(false))}
                      onOpenSource={source('skills')}
                      onViewChange={(view) => keepView('skills', view)}
                      initialView={heldView('skills')}
                    />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-notifications`}>
                    <h2 id={`${id}-notifications`} tabIndex={-1}>
                      Notifications
                    </h2>
                    {desktop ? (
                      <section className="account-region">
                        <div className="account-preference-row">
                          <span>Notifications</span>
                          <Switch
                            checked={native.settings?.notifications ?? false}
                            disabled={native.busy || !native.settings}
                            aria-label="Notifications"
                            onCheckedChange={(notifications) =>
                              void native.save({ notifications }).catch(() => {})
                            }
                          />
                        </div>
                        <div className="account-preference-row">
                          <span>Play a sound</span>
                          <Switch
                            checked={native.settings?.notificationSound ?? false}
                            disabled={
                              native.busy || !native.settings || !native.settings.notifications
                            }
                            aria-label="Play a sound"
                            onCheckedChange={(notificationSound) =>
                              void native.save({ notificationSound }).catch(() => {})
                            }
                          />
                        </div>
                        <p className="field-hint">
                          If they don’t appear, check your computer’s notification and Focus
                          settings.
                        </p>
                      </section>
                    ) : account.user ? (
                      /* The dialog outlives the session that opened it: a reload unmounts nothing, so
                         this tab can render in the window where the account has not arrived yet.
                         `account.user` is a non-null assertion over a value that is undefined there,
                         so reading `.id` on the render path is the same crash the held view had. */
                      <BrowserNotificationSettings ownerId={account.user.id} />
                    ) : null}
                    <QuietHours />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-models`}>
                    <h2 id={`${id}-models`} tabIndex={-1}>
                      Models
                    </h2>
                    <ModelSettings />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-free-llm`}>
                    <h2 id={`${id}-free-llm`} tabIndex={-1}>
                      Free LLM API
                    </h2>
                    <FreeLlmSettings />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-voice`}>
                    <h2 id={`${id}-voice`} tabIndex={-1}>
                      Voice & audio
                    </h2>
                    <VoiceSettings onBusyChange={setVoiceBusy} />
                  </section>
                  <section
                    className="settings-category settings-memory"
                    aria-labelledby={`${id}-memory`}
                  >
                    <h2 id={`${id}-memory`} tabIndex={-1}>
                      Memory
                    </h2>
                    <Memory
                      onDone={() => requestExit(() => onOpenChange(false))}
                      onOpenSource={source('memory')}
                      onViewChange={(view) => keepView('memory', view)}
                      stages={['tentative', 'observed', 'stated', 'archive']}
                      initialView={heldView('memory')}
                    />
                  </section>
                  <section
                    className="settings-category"
                    aria-labelledby={`${id}-rules`}
                    inert={(driving && !selfDrive.widened.rules) || undefined}
                  >
                    <h2 id={`${id}-rules`} tabIndex={-1}>
                      Rules
                    </h2>
                    <RulesSettings />
                    <WidenRequest section="rules" />
                  </section>
                  <section
                    className="settings-category"
                    aria-labelledby={`${id}-computer`}
                    inert={(driving && !selfDrive.widened.computer) || undefined}
                  >
                    <h2 id={`${id}-computer`} tabIndex={-1}>
                      Computer use
                    </h2>
                    <ComputerUseSettings />
                    <WidenRequest section="computer" />
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-connections`}>
                    <h2 id={`${id}-connections`} tabIndex={-1}>
                      Connections
                    </h2>
                    <ConnectionsSettings />
                  </section>
                  <section
                    className="settings-category settings-privacy"
                    aria-labelledby={`${id}-privacy`}
                    inert={(driving && !selfDrive.widened.privacy) || undefined}
                  >
                    <h2 id={`${id}-privacy`} tabIndex={-1}>
                      Privacy & data
                    </h2>
                    <WidenRequest section="privacy" />
                    <DataSharing
                      className="settings-data-sharing"
                      usage={account.usageData}
                      traces={account.traces}
                    />
                    <section className="account-region">
                      <div className="account-preference-row">
                        <span>Share usage data</span>
                        <Switch
                          checked={account.usageData}
                          disabled={account.saving}
                          aria-label="Share usage data"
                          onCheckedChange={(usageData) => {
                            setPrivacyError('');
                            void account.onUsageData(usageData).catch((cause) => {
                              if (active.current) setPrivacyError(errorMessage(cause));
                            });
                          }}
                        />
                      </div>
                      <p className="field-hint">
                        Share how you use Mute, including your onboarding answers and your email if
                        you gave it, without your messages or screen recordings.
                      </p>
                    </section>
                    {account.traces !== undefined && (
                      <section className="account-region">
                        <div className="account-preference-row">
                          <span>Share conversation traces</span>
                          <Switch
                            checked={account.traces}
                            disabled={account.saving}
                            aria-label="Share conversation traces"
                            onCheckedChange={(traces) => {
                              setPrivacyError('');
                              void account.onTraces(traces).catch((cause) => {
                                if (active.current) setPrivacyError(errorMessage(cause));
                              });
                            }}
                          />
                        </div>
                        <p className="field-hint">Help improve replies.</p>
                        <p className="field-hint">
                          Kept for 14 days. Never used to train AI models.
                        </p>
                      </section>
                    )}
                    <LocalFilesSettings />
                    {desktopRuntimeAvailable() && (
                      <section className="account-region">
                        <div className="account-preference-row">
                          <span>Remove all data</span>
                          <Button
                            variant="destructive"
                            disabled={busy}
                            onClick={() =>
                              requestExit(() => {
                                setRemoving(true);
                                setPrivacyError('');
                                void removeDesktopData()
                                  .catch((cause) => {
                                    if (active.current) setPrivacyError(errorMessage(cause));
                                  })
                                  .finally(() => {
                                    if (active.current) setRemoving(false);
                                  });
                              })
                            }
                          >
                            Remove all data
                          </Button>
                        </div>
                        <p className="field-hint">
                          Erase the data on this computer and start setup again.
                        </p>
                      </section>
                    )}
                    {privacyError && <Notice>{privacyError}</Notice>}
                  </section>
                  <section className="settings-category" aria-labelledby={`${id}-about`}>
                    <h2 id={`${id}-about`} tabIndex={-1}>
                      About
                    </h2>
                    <AboutSettings />
                  </section>
                </div>
              </div>
              {(changes.length > 0 || error) && (
                <footer className="settings-save-bar">
                  <div>
                    {error ? (
                      <p className="settings-save-error" role="alert">
                        {error}
                      </p>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          exitAction.current = null;
                          setReview(true);
                        }}
                      >
                        {changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}
                      </Button>
                    )}
                  </div>
                  {changes.length > 0 && (
                    <div className="settings-save-actions">
                      <Button variant="ghost" disabled={busy} onClick={() => discardAll(false)}>
                        Discard
                      </Button>
                      <Button disabled={busy} onClick={() => void saveAll(false)}>
                        {saving ? 'Saving…' : 'Save changes'}
                      </Button>
                    </div>
                  )}
                </footer>
              )}
            </div>
          </>
        )}
      </section>
      <Dialog
        open={open && review}
        onOpenChange={(next) => {
          if (!saving) {
            setReview(next);
            if (!next) exitAction.current = null;
          }
        }}
      >
        <DialogContent
          className="settings-review-dialog"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            reviewTitle.current?.focus();
          }}
        >
          <DialogTitle ref={reviewTitle} tabIndex={-1}>
            {exitAction.current ? 'Save your changes?' : 'Unsaved changes'}
          </DialogTitle>
          <DialogDescription>
            {exitAction.current
              ? 'Review your edits before leaving Settings.'
              : 'These changes haven’t been saved.'}
          </DialogDescription>
          <dl className="settings-change-list">
            {changes.map((change, index) => (
              <div key={`${change.label}-${index}`}>
                <dt>{change.label}</dt>
                <dd>
                  <span>{change.before || 'Not set'}</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                  <strong>{change.after || 'Not set'}</strong>
                </dd>
              </div>
            ))}
          </dl>
          {error && <Notice>{error}</Notice>}
          <div className="dialog-actions">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setReview(false);
                exitAction.current = null;
              }}
            >
              Keep editing
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => discardAll(Boolean(exitAction.current))}
            >
              Discard
            </Button>
            <Button disabled={busy} onClick={() => void saveAll(Boolean(exitAction.current))}>
              {saving ? 'Saving…' : exitAction.current ? 'Save and continue' : 'Save changes'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsDraftContext.Provider>
  );
}
