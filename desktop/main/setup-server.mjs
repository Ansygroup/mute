/*
 * The setup document, served by something that is not the main thread.
 *
 * The document used to be answered by a `mute-setup://` protocol handler, which Electron runs in the
 * main process. That is fine until the main process is inside a native call: then the handler cannot
 * run at all, the load of the document fails, and on 2027-01-01 a fresh install was told to quit and
 * open the app again while it was preparing. Moving the file read does not help - the read was
 * already async - because it is the invocation that is blocked. So the document moves off the
 * protocol entirely and onto a loopback HTTP server in a child process, and this module is the part
 * of that server that can be read and tested without Electron.
 *
 * What protects it, stated plainly: **loopback binding and nothing else.** The port is chosen by the
 * operating system and the path carries a random per-launch nonce, but a nonce is a discriminator,
 * not a secret: any process running as the same user can read this file, and any local process can
 * guess nothing but can still try. What it would find is a handful of files that already ship inside
 * the app, with no credential in them and no write path, which is why that is acceptable rather than
 * a hole. What it must never become is a place a token is served from.
 */
import { readFile } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';

/*
 * The same allowlist the protocol handler enforced, and the reason the server does not walk a
 * directory: an address that can name any file under the app's folder is a file-read primitive for
 * every page that can reach the port.
 */
export const setupFiles = [
  'index.html',
  'setup.js',
  'setup.css',
  'styles.css',
  'Geist-Variable.woff2',
  // The approved first screen's own artwork: the doodle ground and the creature.
  'mute/ground.png',
  'mute/plush.png',
  'mute/idle.png',
];

/*
 * The document's policy, unchanged from the protocol handler. It is served here rather than by a
 * handler, so it has to be written by this server or the page loses it silently.
 */
export const setupCsp =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};

/** A per-launch path segment. Random enough that two launches cannot collide; not a secret. */
export function setupNonce(bytes) {
  return Buffer.from(bytes).toString('hex');
}

/** The path prefix the document lives under, with both slashes. */
export function setupPrefix(nonce) {
  return `/${nonce}/`;
}

/**
 * The file a request asks for, or null.
 *
 * `nonce` is checked first, so a request that does not carry the current prefix is answered as a
 * miss rather than as a file. Everything after the prefix must be one of the allowlisted names,
 * compared after normalisation, so `..` and an encoded separator cannot reach outside the folder.
 */
export function setupFileFor({ pathname, nonce }) {
  const prefix = setupPrefix(nonce);
  if (!String(pathname).startsWith(prefix)) return null;
  const rest = String(pathname).slice(prefix.length);
  if (!setupFiles.includes(rest)) return null;
  const resolved = normalize(rest);
  if (resolved.startsWith('..') || resolved.includes(`..${sep}`)) return null;
  return rest;
}

/**
 * Whether a frame's address is the document this server is serving.
 *
 * The app gates its own IPC on this: `isSetup(event)` used to recognise the window by the
 * `mute-setup://app/` scheme alone, so the moment the window loaded from loopback every handler it
 * called answered "This action is unavailable." and the window could ask the app nothing - the load
 * succeeded and the page was dead. The address that counts is the one the app actually serves: this
 * launch's origin, and a path under this launch's prefix.
 */
export function isSetupDocumentUrl(url, server) {
  if (!server || typeof server.origin !== 'string' || typeof server.nonce !== 'string')
    return false;
  try {
    const parsed = new URL(String(url));
    return parsed.origin === server.origin && parsed.pathname.startsWith(setupPrefix(server.nonce));
  } catch {
    return false;
  }
}

/** The headers every answer carries, including the refusals. */
export function setupHeaders(file) {
  const extension = file ? file.slice(file.lastIndexOf('.')) : '';
  return {
    'Content-Security-Policy': setupCsp,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...(contentTypes[extension] ? { 'Content-Type': contentTypes[extension] } : {}),
  };
}

/**
 * One request answered: the status, the headers, and the bytes when there are any.
 *
 * Reads are bounded to the allowlist, and a read that fails is a 404 rather than a 500: from the
 * page's side a file that is not there and a file that cannot be read are the same fact, and the
 * sentence a person reads must not be about errno.
 */
export async function serveSetupRequest({ root, nonce, method, pathname }) {
  if (method !== 'GET' && method !== 'HEAD')
    return { status: 405, headers: setupHeaders(null), body: Buffer.alloc(0) };
  const file = setupFileFor({ pathname, nonce });
  if (!file) return { status: 404, headers: setupHeaders(null), body: Buffer.alloc(0) };
  const bytes = await readFile(join(root, file)).catch(() => null);
  if (!bytes) return { status: 404, headers: setupHeaders(null), body: Buffer.alloc(0) };
  return {
    status: 200,
    headers: setupHeaders(file),
    body: method === 'HEAD' ? Buffer.alloc(0) : bytes,
  };
}
