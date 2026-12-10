import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { bundledApps } from '../src/server/app-catalog.ts';

// GitHub reaches the conversation through one bundled app.
// These pin what a wrong edit would break quietly.
// The endpoint, the credential the owner is asked for, and the read contract.
// That contract is the one scripts/check-apps.ts exercises against a fake transport.

const app = bundledApps.get('github');

test('the github app points at the hosted MCP server and asks for a token', () => {
  assert.ok(app, 'the github app is missing from the catalog');
  assert.equal(app.kind, 'mcp');
  assert.match(app.endpoint ?? '', /^https:\/\/api\.githubcopilot\.com\/mcp\/?$/);
  assert.equal(app.auth, 'bearer');
  assert.match(app.hints?.token ?? '', /personal access token/);
});

test('the github contract is a single read tool and the bundle carries no credential', () => {
  assert.ok(app && app.kind === 'mcp', 'the github app is missing or is not an MCP app');
  assert.equal(app.contract.tool.name, 'get_file_contents');
  assert.equal(app.contract.tool.annotations.readOnlyHint, true);
  assert.deepEqual(app.contract.tool.inputSchema.required, ['owner', 'repo', 'path']);
  for (const file of [
    'plugin.json',
    'mcp.json',
    'io.mute.mute/app.json',
    'io.mute.mute/contract.json',
  ]) {
    const body = readFileSync(new URL(`../src/apps/github/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(
      body,
      /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
      `${file} carries what looks like a token`,
    );
  }
});
