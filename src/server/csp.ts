/**
 * The policy the app's own pages are measured against.
 *
 * It is delivered as Content-Security-Policy-Report-Only, so it changes nothing a person sees: the
 * browser reports what the policy would have blocked and the page keeps working. Enforcement is a
 * separate change, once a real session reports no violations.
 *
 * Every source here is one the web app actually loads, and `tests/csp-report-only.test.ts` reads
 * src/web and index.html to keep it that way:
 * - script-src 'self': index.html loads /theme-init.js and the module bundle by src, and nothing in
 *   src/web needs an inline script. This is the directive that closes the hole the policy exists
 *   for, because the Vault's reveal routes answer to any script running on this origin.
 * - style-src 'unsafe-inline': the components set inline style attributes.
 * - img-src/media-src blob: data: https:: previews, voice, and the live browser view are object URLs.
 * - connect-src 'self': the chat stream is an EventSource on /api/events.
 * - frame-src 'self' blob: https://www.openstreetmap.org: document and slide previews are srcdoc
 *   iframes (which carry their own stricter policy), and two map embeds load from openstreetmap.org.
 */
export const cspDirectives = Object.freeze({
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:', 'https:'],
  'media-src': ["'self'", 'data:', 'blob:'],
  'connect-src': ["'self'"],
  'frame-src': ["'self'", 'blob:', 'https://www.openstreetmap.org'],
  'font-src': ["'self'", 'data:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
});

export const cspReportOnlyHeader = 'Content-Security-Policy-Report-Only';

export function cspHeader(directives: Record<string, readonly string[]>): string {
  return Object.entries(directives)
    .map(([name, sources]) => (sources.length ? `${name} ${sources.join(' ')}` : name))
    .join('; ');
}

export const cspReportOnly = cspHeader(cspDirectives);

/**
 * Whether this request is answered with a page. The policy is only meaningful on a document, and
 * reporting it on JSON would only produce noise.
 */
export function cspApplies(method: string, headers: Record<string, unknown>): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (headers['sec-fetch-dest'] === 'document') return true;
  const accept = headers.accept;
  return typeof accept === 'string' && accept.includes('text/html');
}
