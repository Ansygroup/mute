import { settingsSectionPath } from '../../shared/settings-sections';

/**
 * The app shows Settings when Mute asks for it.
 *
 * The server tells the open page over a stream rather than the driver clicking across the chat
 * surface to find the gear, so the driver never needs the composer or a thread control to get there.
 * This is the page's half: listen, and navigate when the ask arrives. The section the page then shows
 * is what the driver's gate reads, and the gate stays shut until it does.
 */
export function openSettingsWhenAsked(navigate: (path: string) => void) {
  const source = new EventSource('/api/computer-use/self-open');
  source.onmessage = (event) => {
    // The ask names the section, and dropping it opened every one of them at General: "open the
    // voice settings" landed on the first tab. A name that is not a section opens Settings itself.
    let section: string | undefined;
    try {
      section = (JSON.parse(event.data) as { section?: string } | null)?.section;
    } catch {
      section = undefined;
    }
    navigate(settingsSectionPath(section) ?? '/settings');
  };
  return () => source.close();
}
