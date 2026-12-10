/**
 * The paths the app answers itself, which the dev bundler must never see.
 *
 * The bundler is mounted as middleware in front of every route. A request it takes never
 * reaches the app. A path matches on a whole segment, so `/v1` covers the gateway's own
 * routes and `/api/v1/...` still goes to the app, which serves it.
 */
const APP_PREFIXES = ['/api', '/v1'] as const;

export function reachesApp(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split('?')[0] ?? '';
  return APP_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
