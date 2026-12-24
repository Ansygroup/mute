/* The one path that runs commands outside the container.

   `MUTE_WORKSPACE=local` selects createLocalWorkspace, where a command is a plain child process of
   the app: the app's own user, every file that user can read, the host's network. Nothing in the
   repository or the compose files sets it, but "nothing sets it" is not a safety property, because
   the variable is read by code that ships and anyone can set an environment variable.

   So it takes two: the mode, an explicit development flag, and a build that is not production. The
   app as it launches itself cannot reach the path, and a source build that asks for it is told what
   it is giving up rather than told "not available". NODE_ENV is an environment variable like the
   other two, so a process started with all three set does reach it; what this buys is that the
   shipped app never sets them, not that a process cannot. */

/** What the local path gives up, in the words the refusal uses and the comment above states. */
export const localWorkspaceCost =
  'commands run as this app\u2019s own user instead of in the workspace container: they can read and write everything the app can, including the database files, the configuration and the memory vault, and they reach the host\u2019s network with no filter';

/**
 * Why this environment may not run commands on the host, or undefined when it may.
 *
 * Returns undefined for every build that did not ask for the local path.
 */
export function localWorkspaceRefusal(env: Record<string, string | undefined>): string | undefined {
  if (env.MUTE_WORKSPACE !== 'local') return undefined;
  if (env.NODE_ENV === 'production')
    return `MUTE_WORKSPACE=local was refused in a production build, where ${localWorkspaceCost}. Run commands in the workspace container instead, which is the default.`;
  if (env.MUTE_DEV_WORKSPACE !== '1')
    return `MUTE_WORKSPACE=local was refused because it was not asked for twice: with it, ${localWorkspaceCost}. Set MUTE_DEV_WORKSPACE=1 in a source build to accept that, and never in a packaged one.`;
  return undefined;
}
