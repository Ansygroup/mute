import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actionSpellings,
  actionSpellingsSql,
  bareAction,
  canonicalAction,
  currentActionPrefix,
  previousActionPrefix,
  sameAction,
  sameActionSql,
} from '../src/shared/action-spelling.ts';

const previous = `${previousActionPrefix}schedule_create`;
const current = `${currentActionPrefix}schedule_create`;

test('the previous prefix becomes the current one, and nothing else moves', () => {
  assert.equal(canonicalAction(previous), current);
  assert.equal(canonicalAction(current), current);
  assert.equal(canonicalAction('LOCAL_FILES_READ'), 'LOCAL_FILES_READ');
  assert.equal(canonicalAction('any'), 'any');
  // Only the front of the name is a prefix. A name that carries the letters inside is another name.
  assert.equal(
    canonicalAction(`SEND_${previousActionPrefix}_THING`),
    `SEND_${previousActionPrefix}_THING`,
  );
});

test('both spellings of an action are offered to a comparison, the asked-for one first', () => {
  assert.deepEqual(actionSpellings(previous), [previous, current]);
  assert.deepEqual(actionSpellings(current), [current, previous]);
  assert.deepEqual(actionSpellings('LOCAL_FILES_READ'), ['LOCAL_FILES_READ']);
});

test('two spellings of one action are the same action; two actions are not', () => {
  assert.equal(sameAction(previous, current), true);
  assert.equal(sameAction(current, previous), true);
  assert.equal(sameAction(current, current), true);
  assert.equal(sameAction(previous, `${currentActionPrefix}browser`), false);
  assert.equal(sameAction('any', current), false);
  assert.equal(sameAction('LOCAL_FILES_READ', 'LOCAL_FILES_IMPORT'), false);
});

test('the SQL comparison folds both columns, so a stored row meets a stored row', () => {
  const sql = sameActionSql('a.action', 'original.action');
  assert.equal(
    sql,
    `replace(a.action,'${previousActionPrefix}','${currentActionPrefix}') = replace(original.action,'${previousActionPrefix}','${currentActionPrefix}')`,
  );
});

test('a query that names the action itself gets both spellings as an IN list', () => {
  assert.equal(actionSpellingsSql(previous), `'${previous}','${current}'`);
  assert.equal(actionSpellingsSql('LOCAL_FILES_READ'), "'LOCAL_FILES_READ'");
});

/*
 * The dispatcher strips a prefix before it hands the name to the settings code. It used to slice by
 * the length of one spelling's prefix, which is right for that spelling and cuts a name in the other
 * one into something plausible: the current prefix is a character longer, so the previous spelling
 * loses a letter and the wrong verb runs. This is the function that cannot be wrong for either.
 */
test('the verb survives either prefix, and a name with none is left alone', () => {
  assert.equal(bareAction(previous), 'schedule_create');
  assert.equal(bareAction(current), 'schedule_create');
  assert.equal(bareAction('LOCAL_FILES_READ'), 'LOCAL_FILES_READ');
  // A prefix on its own is not an action name; nothing is stripped from it.
  assert.equal(bareAction(currentActionPrefix), currentActionPrefix);
  // What the old expression would have produced, so the difference is on the record.
  assert.equal(current.slice(previousActionPrefix.length), '_schedule_create');
});
