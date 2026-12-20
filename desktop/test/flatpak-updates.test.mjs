import assert from 'node:assert/strict';
import test from 'node:test';

import { MUTE_FLATPAK_ID, flatpakUpdatesEnabled } from '../main/flatpak-update.mjs';

test('the flatpak update path stays off until Mute publishes its own', () => {
  // It used to run whenever the app was upstream's flatpak, io.mute.mute, and then reinstalled that
  // Id from whichever remote serves it. Mute publishes no flatpak yet, so nothing turns it on.
  assert.equal(flatpakUpdatesEnabled({}), false);
  assert.equal(flatpakUpdatesEnabled({ FLATPAK_ID: 'io.mute.mute' }), false);
  assert.equal(
    flatpakUpdatesEnabled({ FLATPAK_ID: 'io.mute.mute', MUTE_FLATPAK_UPDATES: 'on' }),
    false,
  );
  assert.equal(flatpakUpdatesEnabled({ FLATPAK_ID: MUTE_FLATPAK_ID }), false);
  assert.equal(
    flatpakUpdatesEnabled({ FLATPAK_ID: MUTE_FLATPAK_ID, MUTE_FLATPAK_UPDATES: 'on' }),
    true,
  );
});
