import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

/**
 * The page's half of the door: when the server says Mute asked for Settings, the app shows Settings.
 *
 * The browser's EventSource is played by a fake here, because the thing under test is what the page
 * does with the event, not how the browser delivers it. The last case reads `app.tsx` so that
 * deleting the wiring - leaving the listener perfect and unused - is a failure rather than a pass.
 */

class FakeSource {
  static instances: FakeSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

async function browser(t: test.TestContext) {
  FakeSource.instances = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource');
  Object.defineProperty(globalThis, 'EventSource', {
    configurable: true,
    writable: true,
    value: FakeSource,
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'EventSource', original);
    else Reflect.deleteProperty(globalThis, 'EventSource');
  });
  const { openSettingsWhenAsked } = await import('../src/web/lib/self-settings-open.ts');
  return { openSettingsWhenAsked };
}

test('the page opens Settings when the server says Mute asked for it', async (t) => {
  const { openSettingsWhenAsked } = await browser(t);
  const navigated: string[] = [];
  openSettingsWhenAsked((path) => navigated.push(path));
  const source = FakeSource.instances.at(-1);
  assert.equal(source?.url, '/api/computer-use/self-open', 'the page has to listen on the door');
  assert.deepEqual(navigated, [], 'nothing happens until the ask arrives');
  source!.onmessage?.({ data: '{"section":"general"}' });
  assert.deepEqual(navigated, ['/settings']);
});

test('closing the page stops listening', async (t) => {
  const { openSettingsWhenAsked } = await browser(t);
  const stop = openSettingsWhenAsked(() => {});
  const source = FakeSource.instances.at(-1)!;
  stop();
  assert.equal(source.closed, true);
});

test('the shell is wired to the listener, not just in possession of it', async () => {
  const shell = await readFile(join(import.meta.dirname, '../src/web/app.tsx'), 'utf8');
  assert.match(
    shell,
    /openSettingsWhenAsked\(/,
    'app.tsx has to call the listener, or the page never opens',
  );
  assert.match(
    shell,
    /setPath\(path\)/,
    'the listener has to move the shell, not only the address bar',
  );
});
