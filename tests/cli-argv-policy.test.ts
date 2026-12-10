import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import {
  buildApiAnythingReadSet,
  apiAnythingReadHost,
  apiAnythingReadSet,
  validateApiAnythingReadSet,
} from '../src/shared/api-anything-read-set.ts';
import { connectedCliArgv } from '../src/server/cli-argv-policy.ts';

const run = (argv: string[], command = 'api-anything') => connectedCliArgv(command, argv);

const site = (name: string, operations: Record<string, unknown>[]) => ({
  name,
  operations,
});
const read = (name: string, method = 'GET', url = 'https://example.test/page') => ({
  name,
  readOnly: true,
  request: { method, url },
});

test('api-anything calls are forced to plain HTTP', () => {
  assert.deepEqual(run(['call', 'hacker-news', 'search', 'query=sqlite', '--fields', 'title']), {
    allowed: true,
    argv: ['call', 'hacker-news', 'search', 'query=sqlite', '--fields', 'title', '--max-tier', '1'],
  });
  assert.deepEqual(run(['call', 'wikipedia', 'getSummary', 'title=Rosetta', '--max-tier', '1']), {
    allowed: true,
    argv: ['call', 'wikipedia', 'getSummary', 'title=Rosetta', '--max-tier', '1'],
  });
  for (const tier of ['2', '3'])
    assert.equal(run(['call', 'wikipedia', 'getSummary', '--max-tier', tier]).allowed, false);
  assert.equal(run(['call', 'wikipedia', 'getSummary', '--max-tier=3']).allowed, false);
});

test('api-anything writes, sign-in and catalog commands are refused', () => {
  for (const argv of [
    ['call', 'wikipedia', 'getSummary', '--allow-writes'],
    ['call', 'wikipedia', 'getSummary', '--force'],
    ['call', 'wikipedia', 'getSummary', '--again'],
    ['call', 'wikipedia', 'getSummary', '--json', '-'],
    ['call', 'wikipedia', 'getSummary', '--max-tier'],
    ['call', 'wikipedia', 'getSummary', '-x'],
    ['call', 'https://example.com', 'getSummary'],
    ['call', 'Wikipedia', 'getSummary'],
    ['call', 'wikipedia'],
    ['sites', '--json'],
    ['ops', 'wikipedia', 'getSummary', '--write'],
    ['login', 'wikipedia'],
    ['logout', 'wikipedia'],
    ['learn', 'https://example.com/{q}'],
    ['setup', '--yes'],
    ['search', 'weather'],
    ['pull', 'wikipedia'],
    ['publish', 'wikipedia', '--yes'],
    ['heal', 'wikipedia', 'getSummary'],
    ['verify'],
    ['mcp'],
    ['serve'],
    ['batch'],
    ['add', 'wikipedia', 'x', '--write'],
    ['capture', 'https://example.com'],
  ]) {
    const decision = run(argv);
    assert.equal(decision.allowed, false, argv.join(' '));
    if (!decision.allowed) assert.match(decision.reason, /Nothing was run\.$/);
  }
  assert.equal(run(['login', 'amazon'], 'API-Anything').allowed, false);
});

test('api-anything high-risk sites are blocked before anything runs', () => {
  for (const site of [
    'amazon',
    'linkedin',
    'instagram',
    'x',
    'google-flights',
    'google-maps',
    'youtube',
  ]) {
    const decision = run(['call', site, 'search', 'query=anything']);
    assert.equal(decision.allowed, false, site);
    if (!decision.allowed) assert.match(decision.reason, /blocked in Mute/);
  }
});

test('api-anything reads outside the pinned package are refused', () => {
  for (const argv of [
    ['call', 'wikipedia', 'summary'],
    ['call', 'wikipedia', 'edit'],
    ['call', 'hacker-news', 'deleteStory'],
    ['call', 'example', 'search', 'query=anything'],
  ]) {
    const decision = run(argv);
    assert.equal(decision.allowed, false, argv.join(' '));
    if (!decision.allowed) assert.match(decision.reason, /has no read called/);
  }
  assert.equal(
    apiAnythingReadHost(apiAnythingReadSet, 'hacker-news', 'search'),
    'uj5wyc0l7x-dsn.algolia.net',
  );
  assert.equal(
    apiAnythingReadHost(apiAnythingReadSet, 'hacker-news', 'frontPage'),
    'news.ycombinator.com',
  );
});

test('api-anything local reads stay available', () => {
  for (const argv of [['sites'], ['ops', 'ecb'], ['ops', 'ecb', 'getRates', '--schema']])
    assert.deepEqual(run(argv), { allowed: true, argv });
  assert.deepEqual(run(['call', 'ecb', 'getRates']), {
    allowed: true,
    argv: ['call', 'ecb', 'getRates', '--max-tier', '1'],
  });
});

test('the read set keeps a POST read the package declares read-only', () => {
  const set = buildApiAnythingReadSet({
    package: 'api-anything',
    version: '0.5.0',
    sites: [site('example', [read('search', 'POST'), read('getPage')])],
  });
  assert.deepEqual(set.sites.example['example.test'], { get: ['getPage'], post: ['search'] });
  assert.equal(apiAnythingReadHost(set, 'example', 'search'), 'example.test');
});

test('the read set refuses a host that is not public', () => {
  for (const url of [
    'http://127.0.0.1:8080/page',
    'https://localhost/page',
    'http://example.test/',
  ]) {
    assert.throws(
      () =>
        buildApiAnythingReadSet({
          package: 'api-anything',
          version: '0.5.0',
          sites: [site('example', [read('getPage', 'GET', url)])],
        }),
      /not a public|does not use HTTPS/,
      url,
    );
  }
  assert.throws(
    () =>
      validateApiAnythingReadSet({
        package: 'api-anything',
        version: '0.5.0',
        sites: { example: { '127.0.0.1': { get: ['getPage'], post: [] } } },
      }),
    /not a public address/,
  );
});

test('the read set refuses an operation the package does not mark read-only', () => {
  assert.throws(
    () =>
      buildApiAnythingReadSet({
        package: 'api-anything',
        version: '0.5.0',
        sites: [
          site('example', [
            {
              name: 'send',
              readOnly: false,
              request: { method: 'POST', url: 'https://example.test/' },
            },
          ]),
        ],
      }),
    /not marked read-only/,
  );
});

test('other CLI apps keep their arguments', () => {
  const argv = ['account', 'view', '--json'];
  assert.deepEqual(run(argv, 'providercli'), { allowed: true, argv });
});

test('the read set was generated from the package version the app pins', () => {
  // Found by the CLI command the app runs, so renaming the app or its folder does not break this.
  const apps = new URL('../src/apps/', import.meta.url);
  const pins = readdirSync(apps)
    .map((name) => {
      const manifest = JSON.parse(
        readFileSync(new URL(`${name}/io.mute.mute/app.json`, apps), 'utf8'),
      ) as { connection?: { command?: string; source?: { npm?: string } } };
      const connection = manifest.connection ?? {};
      return connection.command === apiAnythingReadSet.package ? connection.source?.npm : undefined;
    })
    .filter((value): value is string => typeof value === 'string');
  assert.equal(pins.length, 1, `exactly one bundled app must run ${apiAnythingReadSet.package}.`);
  assert.equal(
    pins[0],
    `${apiAnythingReadSet.package}@${apiAnythingReadSet.version}`,
    'The app pins a different api-anything version than the committed read set was built from, so a read can start refusing after a bump. Regenerate with scripts/api-anything-read-set.ts and check it with --check.',
  );
});
