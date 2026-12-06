import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decode,
  encode,
  readVocabulary,
  WORD_MARKER,
} from '../src/providers/local-translate/tokenizer.ts';

const vocabularyFile = async (vocab: [string, number][], unk = 0) => {
  const directory = await mkdtemp(join(tmpdir(), 'translate-vocab-'));
  const path = join(directory, 'tokenizer.json');
  await writeFile(path, JSON.stringify({ model: { type: 'Unigram', vocab, unk_id: unk } }));
  return { path, directory };
};

describe('the model vocabulary', () => {
  test('encodes the highest scoring split and ends with the end token', async () => {
    const { path, directory } = await vocabularyFile([
      ['<unk>', -20],
      [WORD_MARKER, -1],
      ['the', -1],
      ['meet', -1],
      ['ing', -1],
      ['moving', -1],
      ['</s>', 0],
    ]);
    try {
      const vocabulary = readVocabulary(path);
      const split = encode(vocabulary, 'the meeting');
      assert.deepEqual(split, [1, 2, 1, 3, 4, 6]);
      const whole = encode(vocabulary, 'moving');
      assert.deepEqual(whole, [1, 5, 6]);
      assert.equal(decode(vocabulary, split), 'the meeting');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('a word the vocabulary does not hold becomes unknown instead of failing', async () => {
    const { path, directory } = await vocabularyFile([
      ['<unk>', -20],
      [WORD_MARKER, -1],
      ['the', -1],
      ['</s>', 0],
    ]);
    try {
      const vocabulary = readVocabulary(path);
      const ids = encode(vocabulary, 'the zzz');
      assert.equal(ids[0], 1);
      assert.ok(ids.includes(0), 'the unknown piece appears');
      assert.equal(ids.at(-1), 3);
      assert.equal(decode(vocabulary, ids), 'the');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
