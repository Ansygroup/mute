import { randomBytes } from 'node:crypto';

/**
 * The Settings page's own session.
 *
 * The section the page is showing is what decides whether a step is refused, so the report that
 * carries it has to come from the page and from nothing else. The server mints a session when it
 * serves the app's document to a navigation, hands it over as an HttpOnly cookie, and the report
 * route accepts a report only from a request that carries a live one. A program holding the access
 * key can still post the route, but without a document session its report is refused, and a page
 * session cannot be obtained without loading the page.
 *
 * It is a cookie rather than a value the page reads, so the page's own script never holds the
 * secret and nothing the driver can see on screen contains it.
 */
export const selfSessionCookie = 'mute-self-session';

const live = new Map<string, number>();
const cap = 64;
const age = 12 * 60 * 60 * 1000;

export function mintSelfSession(now = Date.now()) {
  const session = randomBytes(18).toString('base64url');
  live.set(session, now);
  for (const [key, minted] of live) if (now - minted > age) live.delete(key);
  while (live.size > cap) live.delete(live.keys().next().value as string);
  return session;
}

export function cookieValue(header: string | undefined, name: string) {
  return header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function selfSessionLive(header: string | undefined, now = Date.now()) {
  const session = cookieValue(header, selfSessionCookie);
  const minted = session === undefined ? undefined : live.get(session);
  return minted !== undefined && now - minted <= age;
}
