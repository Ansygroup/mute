// Names the owner of every file watcher the server opens.
//
// Node's report says `fs_event: 2663` and never says who opened them.
// Loaded with --import, it patches the fs watchers before any server code runs.
// Each call then arrives with a stack, one line per distinct call site.
import fs from 'node:fs';
import fsp from 'node:fs/promises';

const sites = new Map();
let total = 0;

function caller() {
  return (new Error().stack ?? '')
    .split('\n')
    .slice(1)
    .filter((line) => !line.includes('handle-probe.mjs'))
    .slice(0, 4)
    .map((line) => line.trim().replace(/^at /, ''))
    .join(' <- ');
}

function record(kind, target) {
  total += 1;
  const stack = caller();
  const key = `${kind} ${stack}`;
  const hit = sites.get(key);
  if (hit) {
    hit.count += 1;
    return;
  }
  sites.set(key, { kind, target: String(target), count: 1, stack });
  if (sites.size <= 25) {
    console.log(`[watch-probe] first ${kind} on ${String(target)}`);
    console.log(`[watch-probe]   ${stack}`);
  }
}

const realWatch = fs.watch;
fs.watch = function patchedWatch(target, ...rest) {
  record('fs.watch', target);
  return realWatch.call(this, target, ...rest);
};

const realWatchFile = fs.watchFile;
fs.watchFile = function patchedWatchFile(target, ...rest) {
  record('fs.watchFile', target);
  return realWatchFile.call(this, target, ...rest);
};

const realPromisesWatch = fsp.watch;
if (typeof realPromisesWatch === 'function') {
  fsp.watch = function patchedPromisesWatch(target, ...rest) {
    record('fsPromises.watch', target);
    return realPromisesWatch.call(this, target, ...rest);
  };
}

function summary() {
  const kinds = {};
  for (const site of sites.values()) kinds[site.kind] = (kinds[site.kind] ?? 0) + site.count;
  console.log(
    `[watch-probe] summary total=${total} sites=${sites.size} kinds=${JSON.stringify(kinds)}`,
  );
}

// The measure job samples memory with SIGUSR2, so the summary lands beside each sample.
process.on('SIGUSR2', summary);
process.on('exit', summary);
