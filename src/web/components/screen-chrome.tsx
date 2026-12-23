import { createContext, useContext } from 'react';

/**
 * Which layer draws the chrome around a screen.
 *
 * Each of the app's screens was the whole surface before the frame mounted them, so each
 * still draws its own header: the conversation screen's brand line is the only chrome it
 * has when it stands alone. Inside the frame it is the second header on the surface rather
 * than the first, because the shell already draws the mark. A screen asks here instead of
 * guessing, so the same screen can be mounted either way.
 *
 * The default is `true`: mounted on its own, a screen draws exactly as it always did. Only a
 * composition root that draws chrome of its own around the screen says otherwise.
 */
export const OwnChromeContext = createContext(true);

/** True when this screen is the whole surface; false when something else draws around it. */
export function useOwnChrome(): boolean {
  return useContext(OwnChromeContext);
}
