import assert from 'node:assert/strict';
import test from 'node:test';
import {
  indexLine,
  parseIndex,
  projectSlug,
  renderIndex,
  searchIndex,
} from '../src/runtime/project-registry.ts';

/*
 * The index is the one thing read before a task, so its shape is a cost: one line per project.
 * These tests hold the format, the round trip, and the promise that a search never needs a
 * project's own file.
 */
const lines = [
  {
    name: 'Mute',
    url: 'https://github.com/Ansygroup/mute',
    purpose: 'the assistant server',
    synced: '59715423',
  },
  {
    name: 'Veyera',
    url: 'https://github.com/Ansygroup/veyera',
    purpose: 'dealer templates',
    synced: 'a01d6ef3',
  },
];

test('a project link becomes a slug', () => {
  assert.equal(projectSlug('https://github.com/Ansygroup/mute.git'), 'mute');
  assert.equal(projectSlug('https://github.com/Ansygroup/veyera/'), 'veyera');
});

test('the index round trips', () => {
  const text = renderIndex(lines);
  const back = parseIndex(text);
  assert.equal(back.length, 2);
  assert.deepEqual(
    back.find((line) => line.name === 'Mute'),
    lines[0],
  );
});

test('one line stays one line even when a purpose has a pipe or a newline', () => {
  const line = indexLine({ name: 'A', url: 'u', purpose: 'one | two\nthree', synced: 's' });
  assert.equal(line.split('\n').length, 1);
  assert.ok(!line.slice(1, -1).includes('| two'));
});

test('a search reads the index only and matches words across fields', () => {
  assert.equal(searchIndex(lines, 'dealer').length, 1);
  assert.equal(searchIndex(lines, 'ansygroup mute').length, 1);
  assert.equal(searchIndex(lines, 'nothing here').length, 0);
  assert.equal(searchIndex(lines, '').length, 2);
});

test('the index costs one line per project, not a file per project', () => {
  const many = Array.from({ length: 40 }, (_, index) => ({
    name: `Project ${index}`,
    url: `https://github.com/Ansygroup/project-${index}`,
    purpose: 'a project with a purpose that takes a line',
    synced: '00000000',
  }));
  const indexCharacters = renderIndex(many).length;
  const oneProjectFile = 4_000;
  assert.ok(
    indexCharacters < oneProjectFile * 4,
    `the index for 40 projects must stay cheaper than four project files: ${indexCharacters}`,
  );
});
