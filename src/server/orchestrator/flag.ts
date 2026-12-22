/**
 * The orchestrator stays behind a flag until it has a wired run behind it.
 * Off unless the deployment turns it on.
 */
export function orchestratorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MUTE_ORCHESTRATOR === 'on';
}
