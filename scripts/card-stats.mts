#!/usr/bin/env node
// Prints GET /api/card-stats from a running Mute: the card counter and the timing slices
// Either side of the commit that made a card a reference.
//
// The counter lives in the server process, so no other process can read it: a second process
// Would report its own empty counters. The endpoint is the only honest source, which is why
// This script asks the server instead of reading anything on disk.
//
// Usage:
// Example: tsx scripts/card-stats.mts --base-url http://127.0.0.1:3000 --token "$MUTE_SERVER_TOKEN"
// Example: tsx scripts/card-stats.mts --cookie "$MUTE_ACCESS_COOKIE" --boundary 2026-12-09T23:21:15Z
//
// The JSON is printed as the server sent it, unrounded and unrenamed: a number this script
// Reshaped would be a number nobody could trace back to the process that measured it.
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const flag = (name: string, fallback?: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const baseUrl = (flag('base-url', 'http://127.0.0.1:3000') as string).replace(/\/$/, '');
const token = flag('token');
const cookie = flag('cookie');
const boundary = flag('boundary');

if (!token && !cookie) {
  console.error('Pass --token or --cookie: the counter is read from the owner API.');
  process.exit(2);
}

const headers: Record<string, string> = { accept: 'application/json' };
if (token) headers.authorization = `Bearer ${token}`;
if (cookie) headers.cookie = cookie;

const url = `${baseUrl}/api/card-stats${boundary ? `?boundary=${encodeURIComponent(boundary)}` : ''}`;
const response = await fetch(url, { headers });
const text = await response.text();
if (!response.ok) {
  console.error(`card-stats: ${response.status} from ${url}`);
  console.error(text.slice(0, 600));
  process.exit(1);
}
process.stdout.write(`${text}\n`);
await sleep(0);
