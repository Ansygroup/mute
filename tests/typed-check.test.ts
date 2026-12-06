import assert from 'node:assert/strict';
import test from 'node:test';
import { typedNotice } from '../src/runtime/typed-check.ts';

// The shape the browser snapshot gives: a field with a value ends in `: value`.
const page = (name: string) =>
  `- heading "Contact form"\n- textbox "Name" [ref=e3]: ${name}\n- textbox "Email" [ref=e4]: a@example.com\n- button "Submit" [ref=e5]`;
const blind = '- heading "Contact form"\n- textbox "Name" [ref=e3]\n- button "Submit" [ref=e5]';

test('fill is verified when the page read back shows the text', () => {
  assert.equal(typedNotice('fill', 'Synthetic name', page('Synthetic Name')), '');
});

test('fill that the field rejected is reported as NOT VERIFIED, not as a failure', () => {
  const notice = typedNotice('fill', 'Synthetic name', page(''));
  assert.match(notice, /^NOT VERIFIED: /);
  assert.match(notice, /rejected it/);
  assert.doesNotMatch(notice, /fail|error/i);
});

test('type that the field dropped is reported as NOT VERIFIED', () => {
  assert.match(typedNotice('type', 'abc123', page('')), /^NOT VERIFIED: .*after the type/);
});

test('a long entry is checked on its first 60 characters', () => {
  const long = 'x'.repeat(200);
  assert.equal(typedNotice('fill', long, page('x'.repeat(60))), '');
  assert.match(typedNotice('fill', long, page('y')), /^NOT VERIFIED/);
});

test('a snapshot that shows no field values gives no verdict and no notice', () => {
  assert.equal(typedNotice('fill', 'Synthetic name', blind), '');
  assert.equal(typedNotice('type', 'abc123', blind), '');
  assert.equal(typedNotice('fill', 'Synthetic name', 'Contact form\nName\nSubmit'), '');
});

test('actions that type nothing are never flagged', () => {
  assert.equal(typedNotice('click', 'text', page('')), '');
  assert.equal(typedNotice('fill', '', page('')), '');
  assert.equal(typedNotice('fill', undefined, page('')), '');
});
