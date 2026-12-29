import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { mintSelfSession, selfSessionCookie } from './self-session.ts';
import { cspApplies, cspReportOnly, cspReportOnlyHeader } from './csp.ts';
import appPages from '../shared/app-pages.json' with { type: 'json' };

const token = /^[A-Za-z0-9_-]{43}$/;

/**
 * The pages the app serves as documents.
 *
 * The settings pages are read from the same table a chat message links with, so a settings page
 * cannot be served here and missing there, or the reverse. It used to be a hand-written list, and
 * it drifted both ways: /settings/rules and /settings/computer-use were real pages that were not
 * served, and /settings/apps was served and no longer existed.
 */
export const pagePaths: ReadonlySet<string> = new Set([
  '/',
  '/talk',
  '/tasks',
  '/memory',
  '/usage',
  '/vault',
  '/payments',
  '/trust',
  '/apps',
  '/templates',
  '/onboarding',
  '/connected.html',
  '/channels',
  '/browser',
  '/privacy',
  '/privacy/',
  ...Object.keys(appPages).filter((path) => path === '/settings' || path.startsWith('/settings/')),
]);

async function localKey(dataRoot: string, name: 'access-key' | 'trace-key') {
  const path = join(dataRoot, name);
  if (!token.test(await readFile(path, 'utf8').catch(() => ''))) {
    await mkdir(dataRoot, { recursive: true, mode: 0o700 });
    const draft = `${path}.${randomUUID()}`;
    await writeFile(draft, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
    await link(draft, path)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      })
      .finally(() => rm(draft, { force: true }));
  }
  const info = await lstat(path);
  const key = info.isFile() ? await readFile(path, 'utf8') : '';
  if (!token.test(key)) throw new Error(`Delete ${path} and restart Mute.`);
  if (info.mode & 0o077) await chmod(path, 0o600);
  return key;
}

export const accessKey = (dataRoot: string) => localKey(dataRoot, 'access-key');
export const traceKey = (dataRoot: string) => localKey(dataRoot, 'trace-key');

export const accessCookie = (port: number) => `mute-access-${port}`;
/** Pre-detach cookie name: still read so existing sessions survive, never written. */
export const legacyAccessCookie = (port: number) => `nod-access-${port}`;

export function registerLocalAccess(
  app: FastifyInstance,
  port: number,
  access: {
    key: string;
    desktop?: boolean;
    origin?: string;
    bearer?: boolean;
    /** Off in development, where the bundler's own inline refresh preamble is not the app. */
    csp?: boolean;
  },
) {
  const desktop = access.desktop === true;
  const origin = access.origin ? new URL(access.origin) : undefined;
  const hosts = new Set(
    desktop
      ? [`127.0.0.1:${port}`]
      : origin
        ? [origin.host]
        : ['localhost', '127.0.0.1', '[::1]'].map((name) => new URL(`http://${name}:${port}`).host),
  );
  const expected = Buffer.from(access.key);
  const cookie = accessCookie(port);
  const matches = (value: unknown) => {
    const actual = typeof value === 'string' ? Buffer.from(value) : undefined;
    return !!actual && actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const legacyCookie = legacyAccessCookie(port);
  const fromCookie = (request: FastifyRequest) => {
    const parts = request.headers.cookie?.split(';').map((part) => part.trim()) ?? [];
    const value = (name: string) =>
      parts.find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
    return value(cookie) ?? value(legacyCookie);
  };
  const presented = (request: FastifyRequest) =>
    desktop
      ? (request.headers['x-mute-desktop-token'] ?? fromCookie(request))
      : access.bearer && request.headers.authorization !== undefined
        ? /^Bearer ([^\s]+)$/i.exec(request.headers.authorization)?.[1]
        : fromCookie(request);
  const pages = pagePaths;
  app.addHook('onRequest', async (request, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', "frame-ancestors 'none'");
    /*
     * Measured, not enforced: the browser reports what this policy would block and the page keeps
     * working, so a directive that is one source short cannot break the interface. Enforcement is a
     * second change once a real session reports no violations.
     */
    if (access.csp !== false && cspApplies(request.method, request.headers))
      reply.header(cspReportOnlyHeader, cspReportOnly);
    const path = request.url.split('?')[0];
    if (!hosts.has(request.headers.host || ''))
      return reply.code(403).send({ error: 'This host is not permitted.' });
    if (
      !desktop &&
      request.method === 'POST' &&
      ['/api/webhooks/composio', '/api/webhooks/telegram', '/api/webhooks/whatsapp'].includes(path)
    )
      return;
    if (!desktop && request.method === 'GET' && path === '/api/webhooks/whatsapp') return;
    if (request.headers.origin) {
      let requested: URL;
      try {
        requested = new URL(request.headers.origin);
      } catch {
        return reply.code(403).send({ error: 'Invalid origin.' });
      }
      if (
        (origin
          ? request.headers.origin !== origin.origin
          : requested.protocol !== 'http:' ||
            request.headers.origin !== requested.origin ||
            !hosts.has(requested.host)) ||
        (desktop && request.headers.origin !== `http://127.0.0.1:${port}`)
      )
        return reply.code(403).send({ error: 'This origin is not permitted.' });
    }
    const pageNavigation =
      request.method === 'GET' &&
      (pages.has(path) || /^\/payments\/[A-Za-z0-9_-]+\/?$/.test(path)) &&
      request.headers['sec-fetch-mode'] === 'navigate' &&
      request.headers['sec-fetch-dest'] === 'document';
    /*
     * The page's own session starts here, when the app's document is served to a navigation. The
     * Settings report is accepted only from a request carrying it, so the answer to "which section
     * is showing" comes from the page and from nothing else.
     */
    if (pageNavigation)
      reply.header(
        'set-cookie',
        `${selfSessionCookie}=${mintSelfSession()}; Path=/; HttpOnly; SameSite=Strict`,
      );
    const state = new URLSearchParams(request.url.split('?')[1]).getAll('state');
    const appCallback =
      request.method === 'GET' &&
      ['/api/apps/callback', '/api/models/oauth/callback'].includes(path) &&
      state.length === 1 &&
      token.test(state[0]);
    const connectionBridge =
      !desktop &&
      ['GET', 'POST'].includes(request.method) &&
      /^\/api\/apps\/connect\/[A-Za-z0-9_-]{43}$/.test(request.url);
    const open =
      appCallback ||
      connectionBridge ||
      (!desktop &&
        ((request.method === 'POST' && path === '/api/access') ||
          (request.method === 'GET' && path === '/api/privacy')));
    if (
      !open &&
      (path === '/api' ||
        path.startsWith('/api/') ||
        request.routeOptions.url?.startsWith('/api/')) &&
      !matches(presented(request))
    )
      return reply.code(401).send({
        error: desktop
          ? 'Open Mute in the desktop app.'
          : access.bearer
            ? 'Enter your server authentication token.'
            : 'Open Mute from the link in your terminal.',
      });
    if (
      request.headers['sec-fetch-site'] === 'cross-site' &&
      !appCallback &&
      !pageNavigation &&
      !(
        connectionBridge &&
        request.method === 'GET' &&
        request.headers['sec-fetch-mode'] === 'navigate' &&
        request.headers['sec-fetch-dest'] === 'document'
      )
    )
      return reply.code(403).send({ error: 'Cross-site requests are not permitted.' });
  });
  // Registered in desktop mode too, because an EventSource cannot set the header the desktop
  // normally sends. The hook above has already proven the desktop token by header before this
  // handler runs, so reaching it at all means the credential was presented; a browser has to
  // present the key in the body as it always has.
  app.post('/api/access', { bodyLimit: 4096 }, async (request, reply) => {
    if (!desktop && !matches((request.body as { key?: unknown } | undefined)?.key))
      return reply.code(401).send({ error: 'This link is no longer valid.' });
    return reply
      .header('Set-Cookie', [
        `${cookie}=${access.key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000${origin?.protocol === 'https:' ? '; Secure' : ''}`,
        `${legacyCookie}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
      ])
      .code(204)
      .send();
  });
}
