import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { integrationNotice } from '../src/server/integration-browser-hosted.ts';

const userCopy = [
  'src/server/thread.ts',
  'src/server/action-presentation.ts',
  'src/server/onboarding-profile.ts',
  'src/shared/presentation.ts',
  'src/runtime/tools.ts',
  'src/web/components/bug-report-card.tsx',
  'src/web/components/data-sharing.tsx',
  'src/web/components/survey-card.tsx',
  'src/web/pages/onboarding/steps/about.tsx',
  'src/web/pages/onboarding/steps/privacy.tsx',
];

test('no copy the owner reads names the n8n team or its privacy address', async () => {
  for (const file of userCopy) {
    const text = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /n8n team/i, file);
    assert.doesNotMatch(text, /privacy@n8n\.io/i, file);
  }
});

test('the connection notice names the operator host and claims no default service', () => {
  const notice = JSON.stringify(integrationNotice('https://broker.example.test', 'Gmail'));
  assert.match(notice, /broker\.example\.test/);
  // The docs link still points at the project's documentation. What must not come back is a
  // Claim that a service is there by default.
  assert.doesNotMatch(notice, /automation|n8n&apos;s|n8n's/i);
});

test('the free endpoint is named where the owner reads what leaves the machine', async () => {
  const sharing = await readFile(
    new URL('../src/web/components/data-sharing.tsx', import.meta.url),
    'utf8',
  );
  assert.match(sharing, /text\.pollinations\.ai/);
  assert.match(sharing, /Nothing leaves this computer/);
  const privacy = await readFile(
    new URL('../src/web/pages/onboarding/steps/privacy.tsx', import.meta.url),
    'utf8',
  );
  assert.match(privacy, /text\.pollinations\.ai/);
});
