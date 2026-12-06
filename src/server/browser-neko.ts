import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

// Neko streams the browser over WebRTC.
// Mute cannot mask or pause that stream the way it masks the frame stream in browser-live.ts.
// So the gate sits on Mute's side of the boundary.
// A viewer is handed the room only while no credential entry is open.
// Driving needs a control lease, and a single viewer holds it at a time.

export const nekoViewerUrl = (env: NodeJS.ProcessEnv = process.env) =>
  env.MUTE_NEKO_URL?.trim().replace(/\/+$/, '') || undefined;

export const nekoControlTtlMs = 30_000;

const off = 'The neko viewer is not configured.';
const paused = 'Browser observations are paused during credential entry.';
const taken = 'Another viewer is in control of the browser.';

export interface BrowserControl {
  viewer: string;
  expiresAt: number;
}

export function createBrowserControl(now: () => number = Date.now, ttlMs = nekoControlTtlMs) {
  let control: BrowserControl | undefined;
  const live = () => {
    if (control && control.expiresAt <= now()) control = undefined;
    return control;
  };
  return {
    current: live,
    take(viewer: string) {
      const held = live();
      if (held && held.viewer !== viewer) return false;
      control = { viewer, expiresAt: now() + ttlMs };
      return true;
    },
    release(viewer: string) {
      const released = control?.viewer === viewer;
      if (released) control = undefined;
      return released;
    },
    revoke() {
      control = undefined;
    },
  };
}

export function registerBrowserNeko(
  app: FastifyInstance,
  options: {
    current(): Promise<{ threadId: string; browserId: string }>;
    blocked(threadId: string, browserId: string): Promise<boolean>;
    env?: NodeJS.ProcessEnv;
    now?: () => number;
    sweepMs?: number;
  },
) {
  const control = createBrowserControl(options.now);
  const viewer = z.object({ viewer: z.string().min(1).max(120) });
  const room = (browserId: string) => `mute-${browserId}`.replace(/[^A-Za-z0-9_-]/g, '-');
  const url = () => nekoViewerUrl(options.env ?? process.env);

  // The sweep only runs while a viewer holds the lease.
  // A fill has to take control away from a viewer who is driving.
  // A server with nobody in control must not query the database at all.
  let sweep: NodeJS.Timeout | undefined;
  const stopSweep = () => {
    if (sweep) clearInterval(sweep);
    sweep = undefined;
  };
  const startSweep = () => {
    if (sweep) return;
    sweep = setInterval(
      () =>
        void options
          .current()
          .then(({ threadId, browserId }) => options.blocked(threadId, browserId))
          .then((blocked) => {
            if (!blocked) return;
            control.revoke();
            stopSweep();
          })
          .catch(() => {
            control.revoke();
            stopSweep();
          }),
      options.sweepMs ?? 1000,
    );
  };
  app.addHook('onClose', async () => stopSweep());

  const state = async () => {
    const { threadId, browserId } = await options.current();
    return { threadId, browserId, blocked: await options.blocked(threadId, browserId) };
  };

  app.get('/api/browser/neko', async (_request, reply) => {
    const base = url();
    if (!base) return reply.code(404).send({ error: off });
    const { browserId, blocked } = await state();
    if (blocked) {
      control.revoke();
      return reply.code(423).send({ error: paused });
    }
    const held = control.current();
    return reply.send({
      url: base,
      room: room(browserId),
      control: held?.viewer ?? null,
      expiresAt: held?.expiresAt ?? null,
    });
  });

  app.post('/api/browser/neko/control', async (request, reply) => {
    const base = url();
    if (!base) return reply.code(404).send({ error: off });
    const { viewer: who } = viewer.parse(request.body);
    const { browserId, blocked } = await state();
    if (blocked) {
      control.revoke();
      return reply.code(423).send({ error: paused });
    }
    if (!control.take(who)) return reply.code(409).send({ error: taken });
    startSweep();
    return reply.send({
      url: base,
      room: room(browserId),
      control: who,
      expiresAt: control.current()?.expiresAt,
    });
  });

  app.delete('/api/browser/neko/control', async (request, reply) => {
    const base = url();
    if (!base) return reply.code(404).send({ error: off });
    const { viewer: who } = viewer.parse(request.body);
    control.release(who);
    stopSweep();
    return reply.code(204).send();
  });
}
