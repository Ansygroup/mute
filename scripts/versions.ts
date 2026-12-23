// The command line for the versioned copy: what is installed, promote one, roll one back.
//
// The logic lives in src/server/versions.ts, so the CLI and any test drive the same functions; this
// File only parses argv and prints. A promotion here is a pointer move, and it refuses a version whose
// Gates are missing or red.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listVersions,
  prepareVersion,
  promoteVersion,
  promotionRefusal,
  pruneVersions,
  readCurrent,
  rollbackVersion,
} from '../src/server/versions.ts';

const root = resolve(
  process.env.MUTE_VERSIONS_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..'),
);
const [command, argument] = process.argv.slice(2);
const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
};

async function main() {
  switch (command) {
    case 'current': {
      console.log((await readCurrent(root)) ?? '(nothing installed)');
      return;
    }
    case 'list': {
      const current = await readCurrent(root);
      const versions = await listVersions(root);
      if (!versions.length) {
        console.log('no versions');
        return;
      }
      for (const entry of versions) {
        const refusal = promotionRefusal(entry.manifest);
        console.log(
          [
            entry.sha === current ? '*' : ' ',
            entry.sha,
            entry.manifest?.createdAt ?? '(no manifest)',
            refusal ? `refused: ${refusal}` : 'gates pass',
          ].join('  '),
        );
      }
      return;
    }
    case 'prepare': {
      const source = flag('from');
      if (!argument || !source) {
        console.error('usage: versions.ts prepare <sha> --from <built tree>');
        process.exitCode = 2;
        return;
      }
      const manifest = await prepareVersion(root, { sha: argument, source: resolve(source) });
      console.log(`prepared ${manifest.sha}`);
      return;
    }
    case 'promote': {
      if (!argument) {
        console.error('usage: versions.ts promote <sha>');
        process.exitCode = 2;
        return;
      }
      const result = await promoteVersion(root, argument);
      console.log(`current is ${result.sha}${result.previous ? ` (was ${result.previous})` : ''}`);
      return;
    }
    case 'rollback': {
      const result = await rollbackVersion(root);
      console.log(
        `current is ${result.sha}${result.from ? ` (rolled back from ${result.from})` : ''}`,
      );
      return;
    }
    case 'prune': {
      const removed = await pruneVersions(root);
      console.log(removed.length ? `removed ${removed.join(', ')}` : 'nothing to remove');
      return;
    }
    default:
      console.error('usage: versions.ts <current|list|prepare|promote|rollback|prune>');
      process.exitCode = 2;
  }
}

try {
  await main();
} catch (error) {
  // A refusal is an ordinary answer here, not a crash: print it and exit non-zero.
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
