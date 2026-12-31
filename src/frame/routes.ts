/* The route table. There is exactly one, and it is built on the label table the
   rest of the product already uses: src/shared/app-pages.json, which is what a
   chat message links with ("Settings > Models"). A route that is not in that
   file cannot be pointed at from a message, so label() throws rather than
   rendering a page with no name.

   The other list that has to agree with this one is the `pages` set in
   src/server/access.ts: it decides which GET requests the server treats as a
   page navigation, and a route missing from it loses both its deep link and its
   chat link. access.ts is authoritative, the frame is the side that is wrong
   when the two disagree, and scripts/check-routes.mjs fails the build until
   they match. The frame may never drop a route to make the check pass. */
import appPages from '../shared/app-pages.json';

export type RouteGroup = 'talk' | 'work' | 'system' | 'settings';

export type Route = {
  /** The path the browser shows and the server treats as a page navigation. */
  path: string;
  /** From app-pages.json, or a literal() when that file has no key yet. */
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

/* A label app-pages.json does not carry yet. Marked so it is countable rather
   than described: grep -c "literal(" routes.ts. Each one becomes a label() call
   the day its key lands in that file, and scripts/check-routes.mjs lists them. */
const literal = (value: string): string => value;

export const ROUTES: Route[] = [
  { path: '/', label: label('/'), group: 'talk', live: true, reads: 'state' },
  { path: '/talk', label: label('/talk'), group: 'talk', live: true, reads: 'state' },

  { path: '/tasks', label: label('/tasks'), group: 'work', live: false, reads: 'own' },
  { path: '/apps', label: label('/apps'), group: 'work', live: false, reads: 'own' },
  { path: '/channels', label: label('/channels'), group: 'work', live: false, reads: 'own' },
  // The browser page is the screen itself, with its own live view and its own Stop.
  // The live region there would be the same screen twice.
  { path: '/browser', label: literal('Browser'), group: 'work', live: false, reads: 'own' },
  { path: '/templates', label: literal('Templates'), group: 'work', live: false, reads: 'own' },

  { path: '/usage', label: label('/usage'), group: 'system', live: false, reads: 'own' },
  { path: '/vault', label: label('/vault'), group: 'system', live: false, reads: 'own' },
  { path: '/memory', label: literal('Memory'), group: 'system', live: false, reads: 'own' },
  { path: '/privacy', label: literal('Privacy'), group: 'system', live: false, reads: 'own' },
  { path: '/onboarding', label: literal('Onboarding'), group: 'system', live: false, reads: 'own' },

  {
    path: '/settings',
    label: label('/settings'),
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
    path: '/settings/free-llm',
    label: label('/settings/free-llm'),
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
    label: literal('Settings > Rules'),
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
    path: '/settings/privacy',
    label: label('/settings/privacy'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/agents',
    label: label('/settings/agents'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/skills',
    label: label('/settings/skills'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/connections',
    label: label('/settings/connections'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
  {
    path: '/settings/about',
    label: label('/settings/about'),
    group: 'settings',
    live: false,
    reads: 'own',
    guard: 'unsaved',
  },
];

/** /payments/:id is the only path with a parameter, so it is matched, not listed. */
export const PAYMENT = /^\/payments\/[A-Za-z0-9_-]+\/?$/;

/* A payment request is one page with the request's id in the path, so it cannot
   be a row in a table of exact paths. Without this the frame rendered "there is
   nothing at this address" for every /payments/<id> link Mute itself posts,
   even though src/server/access.ts already serves the path and src/web/app.tsx
   already renders the page. */
const PAYMENT_ROUTE: Route = {
  path: '/payments',
  label: literal('Payment'),
  group: 'work',
  live: false,
  reads: 'own',
};

export function routeFor(path: string): Route | undefined {
  const exact = ROUTES.find((route) => route.path === path);
  if (exact) return exact;
  if (/^\/payments\/[A-Za-z0-9_-]+\/?$/.test(path)) return PAYMENT_ROUTE;
  return undefined;
}

/** The index, in the order a person would look for things. Not alphabetical. */
export const INDEX_ORDER: RouteGroup[] = ['talk', 'work', 'system', 'settings'];
