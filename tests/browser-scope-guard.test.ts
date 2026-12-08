import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

// Every browser call is keyed by the id Mute stores on the turn.
// That id is the session id, not the thread id.
// The two only match sometimes, so a raw thread id reaches a different profile:
// A second browser for the same conversation, with none of its logins in it.
// This guards the call sites so nobody adds one later.
const roots = ['src/server', 'src/runtime'];

function sourceFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(root, name));
}

const rawThreadId = /\.(act|download|upload|control)\(\s*(?:[\w.?]*\.)?threadId\b/;

describe('browser call sites', () => {
  test('no browser call passes a raw thread id where a browser id belongs', () => {
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of sourceFiles(root)) {
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            const code = line.replace(/\/\/.*$/, '');
            if (rawThreadId.test(code)) offenders.push(`${file}:${index + 1} ${code.trim()}`);
          });
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `Pass the stored browser id, not a thread id:\n${offenders.join('\n')}`,
    );
  });
});
