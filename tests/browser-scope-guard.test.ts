import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

// Every browser call is keyed by the id Mute stores on the turn.
// That id is the session id, not the thread id.
// The two only match sometimes, so a raw thread id reaches a different profile:
// A second browser for the same conversation, with none of its logins in it.
// This guards the call sites so nobody adds one later. The method names come
// From the Computer interface, so a new method is covered without an edit here.
const roots = ['src/server', 'src/runtime'];

function sourceFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(root, name));
}

function firstParameter(text: string): string {
  let depth = 0;
  let seen = '';
  for (const character of text) {
    if (character === '(') {
      depth += 1;
      continue;
    }
    if (character === ')') {
      depth -= 1;
      if (depth === 0) break;
      continue;
    }
    if (depth === 1 && character === ',') break;
    if (depth >= 1) seen += character;
  }
  return seen.trim();
}

// The browser id is the first parameter of these methods on Computer.
function browserMethods(): string[] {
  const source = readFileSync('src/ports/computer.ts', 'utf8');
  const marker = 'export interface Computer {';
  const open = source.indexOf(marker);
  assert.ok(open >= 0, 'The Computer interface moved; update this guard.');
  let depth = 0;
  let body = '';
  for (let at = open + marker.length - 1; at < source.length; at += 1) {
    if (source[at] === '{') depth += 1;
    if (source[at] !== '}') continue;
    depth -= 1;
    if (depth === 0) {
      body = source.slice(open + marker.length, at);
      break;
    }
  }
  assert.ok(body.length > 0, 'The Computer interface is not closed; update this guard.');
  const names: string[] = [];
  for (const match of body.matchAll(/^ {2}(\w+)\??\(/gm)) {
    const parameters = body.slice(match.index + match[0].length - 1);
    if (/^(?:[\w.?]*\.)?threadId\b/.test(firstParameter(parameters))) names.push(match[1]!);
  }
  assert.ok(names.includes('act') && names.includes('control'), 'No browser methods found.');
  return names;
}

function aliasesOf(source: string): string[] {
  return [
    ...new Set(
      [
        ...source.matchAll(
          /(?:const|let|var)\s+(\w+)(?:\s*:\s*string)?\s*=\s*(?:[\w.?]*\.)?threadId\b/g,
        ),
      ].map((match) => match[1]!),
    ),
  ];
}

describe('browser call sites', () => {
  test('no browser call passes a raw thread id, or a name copied from one', () => {
    const methods = browserMethods();
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of sourceFiles(root)) {
        const source = readFileSync(file, 'utf8');
        const names = ['threadId', ...aliasesOf(source)].join('|');
        const call = new RegExp(
          `\\.(?:${methods.join('|')})\\(\\s*(?:[\\w.?]*\\.)?(?:${names})\\b`,
        );
        source.split('\n').forEach((line, index) => {
          const code = line.replace(/\/\/.*$/, '');
          if (call.test(code)) offenders.push(`${file}:${index + 1} ${code.trim()}`);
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
