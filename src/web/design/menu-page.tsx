import { useEffect } from 'react';
import {
  Blocks,
  Folder,
  Gauge,
  Lightbulb,
  Monitor,
  Plus,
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
  /* The name and the line under it are his. The destination is a stand-in: the app
     has no Ideas surface, so this row opens Templates, the closest real one. When
     Ideas exists, this row moves and the stand-in goes. */
  { label: 'Ideas', note: 'Things to try', href: '/templates', icon: Lightbulb },
  /* Same again: his name, no Library surface in the app yet, so Vault stands in. */
  { label: 'Library', note: 'Files and media', href: '/vault', icon: Folder },
  { label: 'Connectors', note: 'Apps and services', href: '/apps', icon: Blocks },
  { label: 'Activity', note: 'Tasks and history', href: '/tasks', icon: Gauge },
  { label: 'New Space', note: 'Start a space', href: '/', icon: Plus },
  {
    label: 'Settings',
    note: 'Voice, wake, battery',
    href: '/settings',
    icon: Settings,
    current: true,
  },
];

export function MenuPage({
  open,
  onClose,
  onOpenBrowser,
}: {
  open: boolean;
  onClose: () => void;
  onOpenBrowser: () => void;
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
        <h2 className="mute-menu-title">Menu</h2>
        <span className="mute-head-control mute-head-control-static" aria-hidden="true">
          <MuteMenu size={20} />
        </span>
      </div>
      <nav className="mute-menu-rows" aria-label="Menu">
        {ROWS.map((row) => {
          const Icon = row.icon;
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
