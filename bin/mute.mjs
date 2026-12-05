#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const [command] = process.argv.slice(2);

const commands = {
  doctor: 'scripts/doctor.ts',
};

if (!command || !(command in commands)) {
  console.error(`Usage: mute <command>\n\nCommands:\n  doctor   Check this installation and say what to fix.`);
  process.exit(command ? 1 : 0);
}

const result = spawnSync(
  process.execPath,
  [resolve(root, 'node_modules/tsx/dist/cli.mjs'), resolve(root, commands[command]), ...process.argv.slice(3)],
  { stdio: 'inherit', cwd: root },
);
process.exit(result.status ?? 1);
