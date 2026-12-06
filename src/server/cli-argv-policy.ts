import { apiAnythingReadHost, apiAnythingReadSet } from '../shared/api-anything-read-set.ts';

export type CliArgvDecision =
  { allowed: true; argv: string[] } | { allowed: false; reason: string };

const apiAnythingBlockedSites = new Set([
  'airbnb',
  'amazon',
  'booking',
  'craigslist',
  'disneyplus',
  'facebook',
  'instagram',
  'linkedin',
  'netflix',
  'pinterest',
  'reddit',
  'spotify',
  'threads',
  'ticketmaster',
  'tiktok',
  'twitter',
  'x',
  'youtube',
]);
const apiAnythingSite = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const apiAnythingOperation = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const apiAnythingArgument = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}=/;
const apiAnythingCallOptions = new Map([
  ['--fields', true],
  ['--max-chars', true],
  ['--json', true],
  ['--max-tier', true],
  ['--dry', false],
]);
const readOnlyNote = 'API Anything in Mute is read-only, plain HTTP and local-only';

const refuse = (reason: string): CliArgvDecision => ({
  allowed: false,
  reason: `${reason} Nothing was run.`,
});

export function apiAnythingBlockedSite(site: string) {
  return apiAnythingBlockedSites.has(site) || site.startsWith('google-');
}

function apiAnythingCall(argv: string[]): CliArgvDecision {
  const [, site, operation, ...rest] = argv;
  if (!site || !apiAnythingSite.test(site))
    return refuse('Name a bundled API Anything site in lowercase, such as wikipedia.');
  if (apiAnythingBlockedSite(site))
    return refuse(
      `The ${site} site is blocked in Mute because its terms restrict automated access.`,
    );
  if (!operation || !apiAnythingOperation.test(operation))
    return refuse(`Name one ${site} operation. List them with: ops ${site}.`);
  // Only reads the pinned package declares are in the set; a write or a later operation is not.
  if (!apiAnythingReadHost(apiAnythingReadSet, site, operation))
    return refuse(
      `${site} has no read called ${operation} in ${apiAnythingReadSet.package} ${apiAnythingReadSet.version}. List its reads with: ops ${site}.`,
    );
  const kept: string[] = [];
  for (let index = 0; index < rest.length; index++) {
    const token = rest[index];
    if (!token.startsWith('-')) {
      if (!apiAnythingArgument.test(token))
        return refuse(`Pass operation arguments as name=value, not ${JSON.stringify(token)}.`);
      kept.push(token);
      continue;
    }
    const takesValue = apiAnythingCallOptions.get(token);
    if (takesValue === undefined)
      return refuse(`${readOnlyNote}, so the ${token} option is not available.`);
    if (!takesValue) {
      kept.push(token);
      continue;
    }
    const value = rest[++index];
    if (value === undefined) return refuse(`Give a value after ${token}.`);
    if (token === '--max-tier') {
      if (value !== '1') return refuse(`${readOnlyNote}, so calls run only with --max-tier 1.`);
      continue;
    }
    if (token === '--json' && value === '-')
      return refuse('Pass the --json arguments inline, not from standard input.');
    kept.push(token, value);
  }
  return { allowed: true, argv: ['call', site, operation, ...kept, '--max-tier', '1'] };
}

function apiAnythingArgv(argv: string[]): CliArgvDecision {
  const [command] = argv;
  if (command === 'sites' && argv.length === 1) return { allowed: true, argv };
  if (command === 'ops') {
    const [, site, operation, schema] = argv;
    if (
      site &&
      apiAnythingSite.test(site) &&
      argv.length <= 4 &&
      (operation === undefined || apiAnythingOperation.test(operation)) &&
      (schema === undefined || schema === '--schema')
    )
      return { allowed: true, argv };
    return refuse('Use ops <site>, or ops <site> <operation> --schema.');
  }
  if (command === 'call') return apiAnythingCall(argv);
  return refuse(`${readOnlyNote}. Use only the sites, ops or call commands.`);
}

export function connectedCliArgv(command: string, argv: string[]): CliArgvDecision {
  if (command.toLowerCase() === 'api-anything') return apiAnythingArgv(argv);
  return { allowed: true, argv };
}
