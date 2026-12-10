// A transcript is only worth producing if the request carries it to the model.

import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceAttachments } from '../src/runtime/prompt.ts';

test('a transcript is what the request carries for that attachment', () => {
  const attachments = workspaceAttachments(
    [
      {
        id: 'a',
        path: '/workspace/thread/note.m4a',
        mimeType: 'audio/mp4',
        workspaceFile: '/workspace/thread/note.m4a',
        transcript: 'شغل العميل اتأخر أسبوع.',
      },
      { id: 'b', path: '/workspace/thread/quiet.m4a', mimeType: 'audio/mp4' },
    ],
    new Set(),
  );
  assert.equal(attachments[0]?.transcript, 'شغل العميل اتأخر أسبوع.');
  assert.equal(attachments[1]?.transcript, undefined);
  assert.equal(attachments[0]?.name, 'note.m4a');
});
