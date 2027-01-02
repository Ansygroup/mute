// The child half of the setup server: an HTTP server on loopback, serving the setup document.
//
// It exists for one reason: the main process must not be the thing that answers the document's
// request, because while the main thread is inside a native call it answers nothing, and a window
// that cannot be served is reported to a person as a window that failed to load. A child process
// keeps serving through the block.
//
// It holds no state beyond its own address and serves nothing outside `setupFiles`.
import { createServer } from 'node:http';

import { serveSetupRequest } from './setup-server.mjs';

const parent = process.parentPort;

const root = process.env.MUTE_SETUP_ROOT;
const nonce = process.env.MUTE_SETUP_NONCE;

if (typeof root !== 'string' || !root || typeof nonce !== 'string' || !nonce) {
  parent.postMessage({ type: 'failed', message: 'The setup server was started without a root.' });
} else {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const answer = await serveSetupRequest({
      root,
      nonce,
      method: request.method,
      pathname,
    }).catch(() => ({ status: 500, headers: {}, body: Buffer.alloc(0) }));
    response.writeHead(answer.status, answer.headers);
    response.end(answer.body);
  });
  server.on('error', (error) => {
    parent.postMessage({ type: 'failed', message: String(error?.message ?? error) });
  });
  // Port zero: the operating system picks one, so two launches cannot collide and nothing has to be
  // chosen in advance. Loopback only - this server is never reachable from another machine.
  server.listen(0, '127.0.0.1', () => {
    parent.postMessage({ type: 'listening', port: server.address().port });
  });
}
