// desktop:dev, with the one variable that makes the engine run the source instead of a build.
//
// It lives here rather than in the script line because `MUTE_ENGINE_SOURCE=1 pnpm ...` is not
// portable: on Windows the shell has no leading-assignment form and the variable would be a command.
// Everything else about the run is the same as `pnpm --dir desktop start`.
import { spawn } from 'node:child_process';

const child = spawn(
  process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
  ['--dir', 'desktop', 'start'],
  {
    stdio: 'inherit',
    env: { ...process.env, MUTE_ENGINE_SOURCE: '1' },
  },
);

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));

child.on('error', (error) => {
  console.error(`desktop:dev could not start Electron: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
