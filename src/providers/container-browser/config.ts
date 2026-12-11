import type { createAgentBrowserComputer } from '../agent-browser/index.ts';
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
  return {
    dataRoot,
    // The image builds both into /app. A deployment that runs from a checkout names its own
    // Driver and its own Chromium, so the two paths are the deployment's to set.
    executable:
      env.NOD_BROWSER_DRIVER?.trim() ||
      `/app/node_modules/agent-browser/bin/agent-browser-linux-${architecture}`,
    browserExecutable:
      env.NOD_BROWSER_CHROMIUM?.trim() || '/app/src/providers/container-browser/chromium.sh',
    platform: 'linux',
    headless: false,
    sandbox: false,
    ...(lowMemory && { maxLiveSessions: browserSessionBudget(process.env), evictIdleMs: 15_000 }),
    viewport: { width: 1440, height: 900 },
  };
}
