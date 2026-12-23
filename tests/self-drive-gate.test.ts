import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createComputerUse } from '../src/server/computer-use.ts';
import { mintSelfSession, selfSessionCookie, selfSessionLive } from '../src/server/self-session.ts';

/**
 * The gate, run against the real `createComputerUse` with a fake desktop port. The page's part is
 * played by posting the section it would post, from a session the server minted for a document, the
 * way the page does; everything else is the server's own code.
 */
function harness() {
  const routes = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
  const desktop = {
    request: async (input: Record<string, unknown>) => {
      if (input.op === 'apps')
        return { apps: [{ bundle: 'dev.mute.desktop', name: 'Mute', pid: 41, windows: [] }] };
      if (input.op === 'locate') return { bundle: 'dev.mute.desktop', name: 'Mute' };
      return {};
    },
  };
  const pool = {
    query: async (sql: unknown) =>
      String(sql).includes('computer_use')
        ? { rows: [{ computer_use: true, computer_keep_out: [] }] }
        : {
            rows: [
              {
                id: 't1',
                parent_turn_id: null,
                source: 'user',
                message_id: 'm1',
                proactive: false,
              },
            ],
          },
  };
  const use = createComputerUse(pool as never, 'owner', {
    desktop: desktop as never,
    platform: 'darwin',
  });
  use.registerRoutes({
    get: (path: string, handler: never) => routes.set(path, handler),
    patch: (path: string, handler: never) => routes.set(path, handler),
    post: (path: string, handler: never) => routes.set(path, handler),
    delete: (path: string, handler: never) => routes.set(path, handler),
  } as never);
  const turn = { turnId: 't1', threadId: 'th1' } as never;
  const open = () => use.prepare(turn, 'COMPUTER_OPEN', { bundle: 'dev.mute.desktop' });
  const session = mintSelfSession();
  const report = async (value: string | null, cookie: string | undefined) => {
    const handler = routes.get('/api/computer-use/self-surface')!;
    const reply = {
      code: (status: number) => ({
        send: (body: { error?: string }) => {
          const refused = new Error(body?.error ?? 'refused');
          (refused as Error & { statusCode?: number }).statusCode = status;
          throw refused;
        },
      }),
    };
    return handler({ body: { section: value }, headers: cookie ? { cookie } : {} }, reply);
  };
  const section = (value: string | null) => report(value, `${selfSessionCookie}=${session}`);
  const openSettings = async (value: string) => {
    const handler = routes.get('/api/computer-use/self-open')!;
    const reply = {
      code: (status: number) => ({
        send: (body: { error?: string }) => {
          const refused = new Error(body?.error ?? 'refused');
          (refused as Error & { statusCode?: number }).statusCode = status;
          throw refused;
        },
      }),
    };
    return handler({ body: { section: value }, headers: {} }, reply);
  };
  return { open, section, report, openSettings };
}

test('Mute cannot drive its own window until the page says Settings is open', async () => {
  const { open } = harness();
  await assert.rejects(open, /only while Settings is open/);
});

test('a permission surface is refused with the reason, not silently skipped', async () => {
  const { open, section } = harness();
  await section('rules');
  await assert.rejects(open, /Rules is one of the three surfaces Mute never changes/);
  await assert.rejects(open, /did not run/);
  await section('privacy');
  await assert.rejects(open, /Privacy & data is one of the three/);
  await section('computer');
  await assert.rejects(open, /Computer use is one of the three/);
});

test('an ordinary settings section is driven', async () => {
  const { open, section } = harness();
  await section('models');
  const prepared = (await open()) as { app?: { bundle?: string } };
  assert.equal(prepared.app?.bundle, 'dev.mute.desktop');
});

test('closing Settings closes the door again', async () => {
  const { open, section } = harness();
  await section('memory');
  await open();
  await section(null);
  await assert.rejects(open, /only while Settings is open/);
});

test('a section nobody named is refused by the gate, not allowed by default', async () => {
  const { open, section } = harness();
  await section('a-section-added-later');
  await assert.rejects(open, /not a settings section Mute drives/);
});

test('a report that does not come from the page session is refused', async () => {
  const { open, report } = harness();
  await assert.rejects(report('general', undefined), /did not come from the Settings page/);
  await assert.rejects(
    report('general', 'mute-self-session=not-a-session'),
    /did not come from the Settings page/,
  );
  await assert.rejects(report('rules', undefined), /did not come from the Settings page/);
  await assert.rejects(open, /only while Settings is open/);
});

test('a report from the page session is believed', async () => {
  const { open, section } = harness();
  await section('general');
  const prepared = (await open()) as { app?: { bundle?: string } };
  assert.equal(prepared.app?.bundle, 'dev.mute.desktop');
});

test('a session lives only for one the server minted', () => {
  const session = mintSelfSession();
  assert.equal(selfSessionLive(`nod-access-1=x; ${selfSessionCookie}=${session}`), true);
  assert.equal(selfSessionLive(`${selfSessionCookie}=guessed`), false);
  assert.equal(selfSessionLive(undefined), false);
});

test('Mute asks for Settings and gets it without clicking across its own chat', async () => {
  const { openSettings } = harness();
  const answer = (await openSettings('general')) as { opening?: string };
  assert.equal(answer.opening, 'general');
});

test('Mute cannot ask the app to open a surface it may not change', async () => {
  const { openSettings } = harness();
  await assert.rejects(openSettings('rules'), /Rules is one of the three surfaces/);
  await assert.rejects(openSettings('computer'), /Computer use is one of the three/);
  await assert.rejects(openSettings('a-section-added-later'), /not a settings section/);
});
