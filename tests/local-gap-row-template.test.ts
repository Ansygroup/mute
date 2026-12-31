import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { localModel } from '../src/providers/local-model/registry.ts';
import { historyWithGapNote } from '../src/shared/history-cap.ts';

/*
 * The gap row is a system message in the middle of the history. OpenAI's API takes that shape; the
 * road this matters on does not take the message array at all - llama.cpp renders it through the
 * model's chat template, and a template is free to drop, merge or refuse a system row that is not
 * first. So the row is proved against the template Mute actually ships, not against the API shape.
 *
 * The rendered fixture was produced with python3 + jinja2 from the template beside it:
 *   jinja2.Environment().from_string(template).render(
 *     messages=[system preamble, user ANCHOR-ROW-ONE, system <the note>, user TAIL-ROW-LAST],
 *     tools=None, add_generation_prompt=True)
 * The test reads both, so it fails if the template stops carrying the branch, and fails if the
 * render stops placing the note between the rows it describes.
 */

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);

/** The model these fixtures were rendered for. If the registry names another one, re-render them. */
const renderedFor = {
  id: 'mute-local-4b',
  repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF',
};

/*
 * A fixture is a claim about a template, and the claim goes stale the moment the registry names a
 * different model. This test exists so that day is red for the right reason instead of green for
 * the wrong one: it says what to re-render, not just that something changed.
 */
test('the fixtures still describe the model the registry installs', () => {
  assert.equal(
    localModel.id,
    renderedFor.id,
    `The local model is now ${localModel.id}. Re-render the gap-row fixtures against its chat template and update renderedFor.`,
  );
  assert.equal(
    localModel.repo,
    renderedFor.repo,
    `The local model is now ${localModel.repo}. Its chat template may not render a system row that is not first: re-render the fixtures against ${localModel.repo} and check that branch, then update renderedFor.`,
  );
});

test('the shipped template renders a system row that is not first, in its place', async () => {
  const template = await readFile(fixture('qwen3-4b-instruct-2507.chat-template.jinja'), 'utf8');
  // The branch itself: Qwen3's template treats a system message as renderable when it is not the
  // first message, which is the whole reason the gap row can be a system row.
  assert.match(template, /message\.role == "system" and not loop\.first/);
});

test('the note survives the render, between the rows it describes', async () => {
  const rendered = await readFile(fixture('qwen3-4b-instruct-2507.gap-row.rendered.txt'), 'utf8');
  const note = rendered.indexOf('37 messages between the message above');
  const anchor = rendered.indexOf('ANCHOR-ROW-ONE');
  const tail = rendered.indexOf('TAIL-ROW-LAST');
  assert.ok(anchor >= 0 && tail >= 0 && note >= 0, 'a row went missing from the render');
  assert.ok(anchor < note && note < tail, 'the note was moved out of its place');
  // It is a system turn of its own, not merged into the row before it.
  assert.match(rendered.slice(note - 20, note), /<\|im_start\|>system\n/);
  assert.match(rendered.slice(note, note + 60), /^37 messages between the message above/);
});

test('the assembled history puts the note exactly where that render expects it', () => {
  const rows = [
    { role: 'user', text: 'ANCHOR-ROW-ONE' },
    { role: 'assistant', text: 'a reply in the anchor' },
    { role: 'user', text: 'TAIL-ROW-LAST' },
  ];
  const withNote = historyWithGapNote(rows, 37, 2);
  assert.equal(withNote.length, 4);
  assert.equal(withNote[2]?.role, 'system');
  assert.match(withNote[2]?.text ?? '', /^37 messages/);
  assert.equal(withNote[3]?.text, 'TAIL-ROW-LAST', 'the tail row follows the note');
});
