import { useEffect } from 'react';
import {
  CalendarClock,
  KeyRound,
  ListChecks,
  MessageSquare,
  Monitor,
  Settings,
  type IconComponent,
} from '../components/icons';
import { MuteBack, MuteMenu } from './mute-icons';

/* The menu page, from his approved screens: a separate full page with his six
   rows in his order, each a card with a glyph, a name and a line under it, and
   Settings carrying the filled navy card. The marks over the ground are his -
   the chat surface is plain, the menu and the pages behind it carry them.
   Destinations are the app's own routes; where his name and the app's name
   differ the app's route is what opens. */

type Row = {
  label: string;
  note: string;
  href: string;
  icon: IconComponent;
  current?: boolean;
};

const ROWS: Row[] = [
  /* The four places are the four cards on the first screen he approved, in his order and
     his words. This sheet is that screen's structure, not a menu of the app's own nouns. */
  { label: 'Chat', note: 'Hand over work', href: '/', icon: MessageSquare },
  { label: 'Tasks', note: 'Own workspace', href: '/tasks', icon: ListChecks },
  { label: 'Schedules', note: 'Runs while away', href: '/tasks', icon: CalendarClock },
  { label: 'Vault', note: 'Keys and logins', href: '/vault', icon: KeyRound },
  { label: 'Settings', note: 'How Mute runs', href: '/settings', icon: Settings },
];
export function MenuPage({
  open,
  onClose,
  onOpenBrowser,
  onOpenSettings,
  onOpenWorkspace,
}: {
  open: boolean;
  onClose: () => void;
  onOpenBrowser: () => void;
  onOpenSettings: () => void;
  onOpenWorkspace: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="mute-menu" role="dialog" aria-modal="true" aria-label="Menu">
      <div className="mute-menu-head">
        <button
          type="button"
          className="mute-head-control"
          aria-label="Close menu"
          onClick={onClose}
        >
          <MuteBack size={20} />
        </button>
        <h2 className="mute-menu-title">Mute</h2>
        <span className="mute-head-control mute-head-control-static" aria-hidden="true">
          <MuteMenu size={20} />
        </span>
      </div>
      <nav className="mute-menu-rows" aria-label="Menu">
        {ROWS.map((row) => {
          const Icon = row.icon;
          /* Settings opens in his shell over the chat rather than the old page: same
             window, same frame, same foot as the browser screen. */
          if (row.label === 'Settings')
            return (
              <button
                key={row.label}
                type="button"
                className="mute-menu-row"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
              >
                <span className="mute-menu-glyph" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <span className="mute-menu-text">
                  <span className="mute-menu-label">{row.label}</span>
                  <span className="mute-menu-note">{row.note}</span>
                </span>
              </button>
            );
          return (
            <a
              key={row.label}
              className={`mute-menu-row${row.current ? ' mute-menu-row-current' : ''}`}
              href={row.href}
              onClick={() => onClose()}
            >
              <span className="mute-menu-glyph" aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="mute-menu-text">
                <span className="mute-menu-label">{row.label}</span>
                <span className="mute-menu-note">{row.note}</span>
              </span>
            </a>
          );
        })}
        {/* Not one of his six. The browser is the surface he asked to watch - the
            page Mute is working on - and his set places it nowhere, so it opens
            from the menu as a panel over the chat. If he gives it a place of its
            own, this row moves there. */}
        {/* The workspace, as he approved it: every task at once, each a window on
            his ground. It opens from here because this machine cannot ask for it
            yet; the chat also opens it with a mute:open-workspace event. */}
        <button
          type="button"
          className="mute-menu-row mute-menu-row-browser"
          onClick={() => {
            onClose();
            onOpenWorkspace();
          }}
        >
          <span className="mute-menu-glyph" aria-hidden="true">
            <ListChecks size={20} />
          </span>
          <span className="mute-menu-text">
            <span className="mute-menu-label">Workspace</span>
            <span className="mute-menu-note">Every task at once</span>
          </span>
        </button>
        <button
          type="button"
          className="mute-menu-row mute-menu-row-browser"
          onClick={() => {
            onClose();
            onOpenBrowser();
          }}
        >
          <span className="mute-menu-glyph" aria-hidden="true">
            <Monitor size={20} />
          </span>
          <span className="mute-menu-text">
            <span className="mute-menu-label">Browser</span>
            <span className="mute-menu-note">The page Mute is on</span>
          </span>
        </button>
      </nav>
    </div>
  );
}
