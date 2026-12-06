const gatePath =
  /(^|[/_-])(log-?in|sign-?in|sign-?up|auth|oauth|consent|captcha|verify|challenge)([/_.-]|$)/i;

function parts(value: string): { host: string; path: string } | undefined {
  try {
    const url = new URL(value);
    return {
      host: url.hostname.toLowerCase().replace(/^www\./, ''),
      path: url.pathname.replace(/\/+$/, '').toLowerCase(),
    };
  } catch {
    return undefined;
  }
}

// An open can end on another page than the one asked for. Say so before anyone reads a number off
// It. Same site with a different scheme, www, query or hash is the same page and stays silent.
export function landedNotice(action: string, asked: string | undefined, landed: string): string {
  if (action !== 'open' || !asked) return '';
  const from = parts(asked);
  const to = parts(landed);
  if (!from || !to) return '';
  const hostMoved = from.host !== to.host;
  const sentHome = Boolean(from.path) && !to.path;
  const sentToGate = gatePath.test(to.path) && !gatePath.test(from.path);
  if (!hostMoved && !sentHome && !sentToGate) return '';
  return `REDIRECTED: asked for ${asked}, the browser is on ${landed}. Confirm this is the page you meant before reading anything from it.\n`;
}
