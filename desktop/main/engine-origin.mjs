/*
 * Where the engine is, written down once.
 *
 * The engine answers on a loopback port chosen at launch, and until now the only record of it was a
 * variable in this process: the startup log redacts every URL (`writeDiagnostic` replaces them with
 * `<url>`, deliberately - a log that carries addresses is a log that leaks them), so nothing outside
 * the app could say which page was the chat.
 *
 * That was survivable while the setup document had an address of its own: a check could tell the two
 * windows apart by scheme, because one was `mute-setup://` and the other was loopback. The moment
 * the setup document is served from loopback as well, "not the setup scheme" stops being a
 * discriminator, and a check that picks the wrong window reports the app broken. So the app writes
 * the address down where a check can read it, and one reader owns what the file means.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The file's name in the profile directory, beside the logs folder. */
export const engineOriginFile = 'engine-origin';

/*
 * The only shape a written origin may have. Anything else is a file that has been edited, or a
 * record from a build that wrote something different, and a check that trusted it would drive a page
 * that is not the app's. Loopback only: this address is never a remote connection, because the
 * engine is started by this process on this machine.
 */
const originPattern = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/;

/**
 * Write the engine's address, synchronously.
 *
 * Synchronous on purpose: the line that needs it is written the moment the port is chosen, which is
 * before the engine has answered anything, and a check that read a half-written file would have to
 * guess. It is small enough that the cost is a single syscall.
 */
export function writeEngineOrigin(profileRoot, origin) {
  if (!originPattern.test(String(origin)))
    throw new Error(`Not a loopback engine address: ${origin}`);
  writeFileSync(join(profileRoot, engineOriginFile), `${origin}\n`, { mode: 0o600 });
  return origin;
}

/**
 * The engine's address as it was written, or null when there is no readable one.
 *
 * Null is not an error here: a profile from a build that did not write the file has none, and the
 * caller decides what to say about that. What it must never do is answer with a guess.
 */
export function readEngineOrigin(profileRoot) {
  try {
    const text = readFileSync(join(profileRoot, engineOriginFile), 'utf8').trim();
    return originPattern.test(text) ? text : null;
  } catch {
    return null;
  }
}
