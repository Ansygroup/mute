/**
 * The Settings sections: the one list of what exists, where it lives and what it is called.
 *
 * It lives here rather than beside the component because three things read it: the page (which adds
 * an icon to each), the router that maps a path to a tab, and the table chat messages link with
 * (`src/shared/app-pages.json`). A section that exists in the page but not in that table is a page
 * the app cannot link to, and it is not served as a document either; a test checks the two against
 * each other so the next section cannot land on one side only.
 */
export const settingsSections = [
  { id: 'general', label: 'General', path: '/settings' },
  { id: 'agents', label: 'Agents', path: '/settings/agents' },
  { id: 'skills', label: 'Skills', path: '/settings/skills' },
  { id: 'notifications', label: 'Notifications', path: '/settings/notifications' },
  { id: 'models', label: 'Models', path: '/settings/models' },
  { id: 'free-llm', label: 'Free LLM API', path: '/settings/free-llm' },
  { id: 'voice', label: 'Voice & audio', path: '/settings/voice' },
  { id: 'memory', label: 'Memory', path: '/settings/memory' },
  { id: 'rules', label: 'Rules', path: '/settings/rules' },
  { id: 'computer', label: 'Computer use', path: '/settings/computer-use' },
  { id: 'connections', label: 'Connections', path: '/settings/connections' },
  { id: 'privacy', label: 'Privacy & data', path: '/settings/privacy' },
  { id: 'about', label: 'About', path: '/settings/about' },
] as const;

export type SettingsSectionId = (typeof settingsSections)[number]['id'];
/** Whether a path is one of the settings sections, which the app answers with the panel. */
export function isSettingsPage(path: string) {
  return settingsSections.some((section) => section.path === path);
}

/**
 * The rail's structure: five groups in the order a person looks for a thing, not the order the app
 * happens to have grown them. The flat list above stays the source of truth for paths, the router
 * and the link table; this only says how the rail is read. About is a foot line, not a group.
 */
export const settingsRailGroups = [
  { id: 'machine', label: 'This computer', items: ['general', 'notifications', 'voice'] },
  { id: 'answers', label: 'How Mute answers', items: ['models', 'rules'] },
  { id: 'remembers', label: 'What it remembers', items: ['memory'] },
  { id: 'reaches', label: 'What it can reach', items: ['connections'] },
] as const;

export const settingsRailFoot: readonly SettingsSectionId[] = ['about'];

/**
 * The path a section's id stands for. The server sends the id when Mute opens its own settings
 * ("open the voice settings" arrives as `voice`), so the page needs the same mapping the table
 * already carries; a name that is not a section opens Settings at the top rather than nowhere.
 */
export function settingsSectionPath(id: string | null | undefined) {
  if (!id) return undefined;
  return settingsSections.find((section) => section.id === id)?.path;
}
