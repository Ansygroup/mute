import assert from 'node:assert/strict';
import test from 'node:test';

import { toolDefinitions } from '../src/runtime/tools.ts';
import { briefDeclaration, freeTierDeclaredTools } from '../src/shared/tool-declaration.ts';
import { isFreeTierBaseUrl } from '../src/shared/free-tier.ts';
import { cardTypeValues } from '../src/shared/presentation.ts';

/**
 * The local gateway is a free-tier endpoint. Measured 2026-12-09 on a live app turn: the
 * connection's base URL is `http://127.0.0.1:3000/v1/free-tier`, `isFreeTierBaseUrl` did not
 * recognise it, so the turn got full declarations instead of brief ones and `send_message`
 * alone was 16,262 characters of a 47,445-character request.
 */
test('the loopback free-tier gateway is recognised as a free-tier endpoint', () => {
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:3000/v1/free-tier'), true);
  assert.equal(isFreeTierBaseUrl('http://localhost:3000/v1/free-tier'), true);
  assert.equal(isFreeTierBaseUrl('http://[::1]:3000/v1/free-tier'), true);
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:3000/v1/free-tier/'), true);
  // Another path on the same host is not the gateway.
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:3000/v1/free-tier/other'), false);
  // The gateway's own origin serving /v1 is the free rail too: measured 2026-12-08, a connection pointed at the app's own address /v1 got 31,629 characters of tools against a 16,000 cap and every turn ended 503. The origin is passed in from the app's network config, so the same host on another port keeps the classification it had.
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:4310/v1', 'http://127.0.0.1:4310'), true);
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:4310/v1', 'http://localhost:4310'), false);
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:3000/v1'), false);
  // The local model endpoint that was already listed keeps working.
  assert.equal(isFreeTierBaseUrl('http://127.0.0.1:11434/v1'), true);
  // A remote host is never free just because it ends in the same path.
  assert.equal(isFreeTierBaseUrl('https://example.com/v1/free-tier'), false);
});

/**
 * The size the brief declarations are held to. Measured 2026-12-09 after the loopback gateway
 * was recognised: `send_message` 528 characters and the seven declared tools under 4,000, where
 * the full declarations put `send_message` at 16,262.
 */
test('the brief declarations of the free-tier tools stay small', () => {
  const cards = cardTypeValues();
  const brief = (name: string) => {
    const tool = toolDefinitions[name as keyof typeof toolDefinitions] as unknown as {
      description?: string;
      parameters?: unknown;
    };
    return JSON.stringify(
      briefDeclaration({ name, description: tool.description, parameters: tool.parameters }, cards),
    ).length;
  };
  assert.ok(brief('send_message') < 800, `send_message brief is ${brief('send_message')}`);
  const declared = [...freeTierDeclaredTools].filter((name) => name in toolDefinitions);
  const total = declared.reduce((sum, name) => sum + brief(name), 0);
  assert.ok(total < 4_000, `declared brief total is ${total}`);
});
