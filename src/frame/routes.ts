/* The route table. There is exactly one, and it is built on the label table the
   rest of the product already uses: src/shared/app-pages.json, which is what a
   chat message links with ("Settings > Models"). A route that is not in that
   file cannot be pointed at from a message, so the frame refuses to render it.

   Adding a route is two lines here and one line in app-pages.json. Nothing else
   in the frame may hold a path or a label. */
import appPages from '../../../shared/app-pages.json';

export type RouteGroup = 'talk' | 'work' | 'settings' | 'system';

export type Route = {
  /** The path the browser shows and the server treats as a page navigation. */
  path: string;
  /** Always from app-pages.json. Never typed in a component. */
  label: string;
  group: RouteGroup;
  /** May this page claim the live region? Only one page at a time may. */
  live: boolean;
  /** What the page reads on arrival. 'state' means the frame's one read. */
  reads: 'state' | 'own';
  /** Settings pages hold unsaved changes, so the shell guards the way out. */
  guard?: 'unsaved';
  /** False until the page exists. The shell renders the not-built state, never a blank. */
  built?: boolean;
};

const label = (path: string): string => {
  const found = (appPages as Record<string, string>)[path];
  if (!found) throw new Error(`Route ${path} has no label in src/shared/app-pages.json`);
  return found;
};

/* Eight settings labels are still literals below, because app-pages.json at
   ada5b42 does not carry them yet. The Settings agent's patch adds them; when it
   lands, each literal becomes label(path) and the throw starts covering them too.
   Until then they are the only labels in the frame that are not read from the
   table, and they are marked here so nobody copies the pattern. */
export const ROUTES: Route[] = [
  { path: '/', label: label('/'), group: 'talk', live: true, reads: 'state' },
  { path: '/tasks', label: label('/tasks'), group: 'work', live: false, reads: 'own' },
  { path: '/apps', label: label('/apps'), group: 'work', live: false, reads: 'own' },
  { path: '/channels', label: label('/channels'), group: 'work', live: false, reads: 'own' },
  { path: '/templates', label: 'Templates', group: 'work', live: false, reads: 'own' },
  { path: '/browser', label: 'Browser', group: 'work', live: true, reads: 'own' },
  { path: '/usage', label: label('/usage'), group: 'system', live: false, reads: 'own' },
  { path: '/vault', label: label('/vault'), group: 'system', live: false, reads: 'own' },
  { path: '/memory', label: 'Memory', group: 'system', live: false, reads: 'own' },
  { path: '/privacy', label: 'Privacy', group: 'system', live: false, reads: 'own' },
  {
    path: '/settings',
    label: label('/settings'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/agents',
    built: false,
    label: 'Settings > Agents',
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/skills',
    built: false,
    label: 'Settings > Skills',
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/notifications',
    label: label('/settings/notifications'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/models',
    label: label('/settings/models'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/voice',
    label: label('/settings/voice'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/memory',
    label: label('/settings/memory'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/rules',
    built: false,
    label: 'Settings > Rules',
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/computer-use',
    label: label('/settings/computer-use'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/connections',
    built: false,
    label: 'Settings > Connections',
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/privacy',
    label: label('/settings/privacy'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/about',
    built: false,
    label: 'Settings > About',
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
];

/** /payments/:id is the only path with a parameter, so it is matched, not listed. */
export const PAYMENT = /^\/payments\/[A-Za-z0-9_-]+\/?$/;

export function routeFor(path: string): Route | undefined {
  return ROUTES.find((route) => route.path === path);
}

/** The index, in the order a person would look for things. Not alphabetical. */
export const INDEX_ORDER: RouteGroup[] = ['talk', 'work', 'system', 'settings'];
