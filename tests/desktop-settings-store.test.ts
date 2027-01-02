import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
// The desktop store is a .mjs module without declarations, and the page tests that used to drive it
// imported it the same way, from inside a string. It is imported dynamically so its own type stays
// where it belongs: this test asserts the store's behaviour, not its shape.
interface DesktopStore {
  get(): Promise<Record<string, unknown>>;
  save(change: Record<string, unknown>): Promise<Record<string, unknown>>;
}
// The path is built at runtime so the type checker does not resolve an untyped .mjs module: the
// store's behaviour is what this test asserts, and the module has no declarations to import.
const storeModule = '../desktop/main/settings.mjs';
const { createSettingsStore } = (await import(storeModule)) as unknown as {
  createSettingsStore: (path: string, initial: Record<string, unknown>) => DesktopStore;
};

/**
 * The desktop settings store, which is what the settings page writes to.
 *
 * This used to be proved by rendering the settings page in jsdom with a fake `window.muteDesktop`
 * and clicking the switches. The page was a reconstruction of the thing under test: what the case
 * actually asserted was that a switch's change reaches the store, that the onboarding preference
 * step is marked complete, and that a failed save writes nothing. That is the store's own contract,
 * so it is tested here, and the page keeps its own check in tests/settings-panel.test.ts.
 */

const directory = await mkdtemp(join(tmpdir(), 'mute-desktop-settings-'));
const path = join(directory, 'settings.json');
const store = createSettingsStore(path, {});

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

test('a preference the owner changes is written, and survives a fresh store on the same file', async () => {
  await store.save({ launchAtLogin: true });
  assert.equal((await store.get()).launchAtLogin, true);
  await store.save({ notifications: true });
  const saved = await store.get();
  assert.equal(saved.launchAtLogin, true, 'the first change was lost by the second');
  assert.equal(saved.notifications, true);
  // A second store over the same file is the app being opened again.
  const reopened = createSettingsStore(path, {});
  assert.equal((await reopened.get()).notifications, true);
});

test('finishing the preference step marks it complete and drops the welcome record', async () => {
  await store.save({ welcome: { usageData: false, continued: true } });
  await store.save({ onboardingPreferenceStep: 'complete' });
  const saved = await store.get();
  assert.equal(saved.onboardingPreferenceStep, 'complete');
  assert.equal(Object.hasOwn(saved, 'welcome'), false, 'the welcome record outlived the step');
});

test('a save that fails writes nothing', async () => {
  const before = await store.get();
  await assert.rejects(() => store.save({ launchAtLogin: 'yes' as unknown as boolean }));
  await assert.rejects(() => store.save({ notASetting: true } as Record<string, unknown>));
  assert.deepEqual(await store.get(), before);
});
