import { perProjectSetting, type createAgentBrowserComputer } from '../agent-browser/index.ts';
import { backgroundEngineSetting } from '../agent-browser/lightpanda.ts';
import { browserSessionBudget } from '../../shared/browser-budget.ts';

export function containerBrowserOptions(
  dataRoot: string,
  architecture: NodeJS.Architecture = process.arch,
  memoryLimitBytes = process.constrainedMemory(),
  env: NodeJS.ProcessEnv = process.env,
): Parameters<typeof createAgentBrowserComputer>[0] {
  if (architecture !== 'arm64' && architecture !== 'x64')
    throw new Error('The workspace browser architecture is unsupported.');
  const lowMemory = memoryLimitBytes > 0 && memoryLimitBytes < 2 * 1024 ** 3;
  // One switch, read where the computer is built. The flag used to be read only inside the
  // Browser provider, so the mode was on when the worker happened to inherit the variable
  // And nothing here said so. Passing it makes the mode an option of the computer.
  const perProject = perProjectSetting(env);
  return {
    dataRoot,
    perProject,
    // The image builds both into /app. A deployment that runs from a checkout names its own
    // Driver and its own Chromium, so the two paths are the deployment's to set.
    executable:
      env.MUTE_BROWSER_DRIVER?.trim() ||
      `/app/node_modules/agent-browser/bin/agent-browser-linux-${architecture}`,
    browserExecutable:
      env.MUTE_BROWSER_CHROMIUM?.trim() || '/app/src/providers/container-browser/chromium.sh',
    // A session nobody watches does not need the page drawn, so it can run on Lightpanda, which
    // has no rendering and costs a fraction of the memory. A watched page always stays on Chromium.
    backgroundEngine: backgroundEngineSetting(env),
    backgroundEngineExecutable: env.MUTE_BROWSER_LIGHTPANDA?.trim() || '/app/lightpanda',
    platform: 'linux',
    headless: false,
    sandbox: false,
    ...(lowMemory && { maxLiveSessions: browserSessionBudget(process.env), evictIdleMs: 15_000 }),
    viewport: { width: 1440, height: 900 },
  };
}
