import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertHead,
  assertLandedSubject,
  mergeSubject,
  MergeSubjectError,
} from '../scripts/merge-pr.ts';

test('the merge subject is the pull request title, unchanged', () => {
  const title = 'feat(initiative): the loop runs observe-only, with a lock that is not a flag';
  assert.equal(mergeSubject({ title }), title);
  assert.equal(mergeSubject({ title: `  ${title}  ` }), title);
});

test('a head marker is refused, which is what reached main twice', () => {
  // The two subjects that landed on main: #843 verbatim, and #838 with the marker doubled.
  for (const title of [
    'Head: 7f2c637eb90e08392fbaa6668d15c1cb8c869414',
    'Head: Head: 7ec820f4c0a0a5a4f7f0d3d0e2c0a7b3c9e1d2f3',
    'head: 50ea1a5ad593425136e666e0e92812ab3edb5b74',
  ])
    assert.throws(() => mergeSubject({ title }), MergeSubjectError, title);
});

test('a bare sha, an empty title and a missing title are refused', () => {
  for (const title of ['50ea1a5ad593425136e666e0e92812ab3edb5b74', '', '   ', undefined, null])
    assert.throws(() => mergeSubject({ title }), MergeSubjectError, String(title));
});

test('a title that merely contains the word head is still a subject', () => {
  const title = 'fix(headers): send the head marker once';
  assert.equal(mergeSubject({ title }), title);
});

test('the sha asked for must be the head, so a stale sha cannot merge', () => {
  const head = 'be7e3badba2affe6d36cfa56299165e033658707';
  assert.equal(assertHead(undefined, head), head);
  assert.equal(assertHead(head, head), head);
  assert.throws(
    () => assertHead('50ea1a5ad593425136e666e0e92812ab3edb5b74', head),
    MergeSubjectError,
  );
});

test('the landed subject is read back and must match, so a wrong subject fails here', () => {
  const title = 'feat(initiative): initiative work runs on its own queue';
  assert.equal(assertLandedSubject(title, title), title);
  assert.throws(
    () => assertLandedSubject('Head: be7e3badba2affe6d36cfa56299165e033658707', title),
    MergeSubjectError,
  );
});
