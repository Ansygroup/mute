import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PAGE_ERROR_CAP_PREFIX,
  PAGE_ERROR_LOG_LIMIT,
  pageErrorAppend,
  pageErrorCapLine,
  pageErrorLine,
} from '../main/page-errors.mjs';

test('entries are written until the file reaches the cap, then the cap says so once', () => {
  assert.equal(pageErrorAppend({ existing: 0 }), 'entry');
  assert.equal(pageErrorAppend({ existing: PAGE_ERROR_LOG_LIMIT - 1 }), 'entry');
  // The limit-th entry is still an entry; the next thing written is the notice, once.
  assert.equal(pageErrorAppend({ existing: PAGE_ERROR_LOG_LIMIT }), 'cap');
  assert.equal(pageErrorAppend({ existing: PAGE_ERROR_LOG_LIMIT + 1 }), 'none');
  assert.equal(pageErrorAppend({ existing: PAGE_ERROR_LOG_LIMIT + 40 }), 'none');
  assert.match(pageErrorCapLine(), new RegExp(`^${PAGE_ERROR_CAP_PREFIX} 200 entries`));
  // A file with no readable count is treated as empty rather than as full: losing the first error
  // because a count could not be taken would be the same defect as losing the last one.
  assert.equal(pageErrorAppend({ existing: undefined }), 'entry');
});

test('a recorded line names the component and survives a message with newlines in it', () => {
  const line = pageErrorLine({
    message: "Cannot read properties of undefined\n(reading 'trim')",
    component: 'AccountSettings',
    at: new Date('2027-01-01T10:00:00.000Z'),
  });
  assert.equal(
    line,
    "2027-01-01T10:00:00.000Z Page error in AccountSettings: Cannot read properties of undefined (reading 'trim')\n",
  );
  // One entry is one line: a message that spans lines must not turn one fault into several entries
  // and must not be able to move the file's count on its own.
  assert.equal(String(line).trimEnd().split('\n').length, 1);
  assert.equal(pageErrorLine({ message: '   ' }), null);
  assert.ok(String(pageErrorLine({ message: 'x'.repeat(900) })).length <= 600);
});
