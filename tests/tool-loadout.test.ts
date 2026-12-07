import assert from 'node:assert/strict';
import test from 'node:test';
import { LOADED_LINE_CHARS, compactLoadedTools } from '../src/shared/tool-loadout.ts';

const result = {
  type: 'text',
  text: [
    'Loaded 2 tools. They are available from your next call:',
    '- skills: Read a guide or learned procedure: read {name,file?} (built-in guides automatically include any owner overlays). list returns guide names.',
    '- share_file: Attach a workspace file to your next reply, or deliver it on its own.',
  ].join('\n'),
};

test('each loaded tool keeps one line', () => {
  const [part] = compactLoadedTools([result]);
  const lines = String(part.text).split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^- skills: Read a guide or learned procedure:/);
  assert.match(lines[2], /^- share_file: Attach a workspace file to your next reply/);
});

test('no line runs past the cap', () => {
  const [part] = compactLoadedTools([result]);
  for (const line of String(part.text).split('\n').slice(1))
    assert.ok(line.length <= LOADED_LINE_CHARS + 30, line);
});

test('a realistic eight-tool result gets much smaller', () => {
  // The shape of the real 4,964-character result: eight tools with long
  // Descriptions written for choosing, not for calling.
  const long = {
    type: 'text',
    text: [
      'Loaded 8 tools. They are available from your next call:',
      ...Array.from(
        { length: 8 },
        (_, index) =>
          `- tool_${index}: ${'A description written so the model can choose this tool. '.repeat(8)}`,
      ),
    ].join('\n'),
  };
  const before = long.text.length;
  const after = String(compactLoadedTools([long])[0].text).length;
  assert.ok(after < before / 2, `${before} -> ${after}`);
});

test('anything that is not a loaded-tool list is untouched', () => {
  const guide = { type: 'text', text: 'A guide with\ntwo lines and no list.' };
  assert.deepEqual(compactLoadedTools([guide]), [guide]);
  const error = { type: 'text', text: 'The tool call failed: missing args.' };
  assert.deepEqual(compactLoadedTools([error]), [error]);
});
