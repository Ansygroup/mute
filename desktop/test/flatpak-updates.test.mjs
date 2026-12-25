import assert from 'node:assert/strict';
import test from 'node:test';

import { MUTE_FLATPAK_ID, flatpakUpdatesEnabled } from '../main/flatpak-update.mjs';

test("the flatpak update path needs both Mute's own id and the switch", () => {
  // The id is the one every artifact here carries. It used to hold a differently-cased one, so the
  // comparison could never match and the path could never turn on, whatever the switch said.
  assert.equal(flatpakUpdatesEnabled({}), false);
  assert.equal(flatpakUpdatesEnabled({ FLATPAK_ID: MUTE_FLATPAK_ID }), false);
  assert.equal(flatpakUpdatesEnabled({ MUTE_FLATPAK_UPDATES: 'on' }), false);
  assert.equal(
    flatpakUpdatesEnabled({ FLATPAK_ID: 'org.example.Other', MUTE_FLATPAK_UPDATES: 'on' }),
    false,
  );
  assert.equal(
    flatpakUpdatesEnabled({ FLATPAK_ID: MUTE_FLATPAK_ID, MUTE_FLATPAK_UPDATES: 'on' }),
    true,
  );
});
