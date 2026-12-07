/** What a sandbox sample adds up to. A sample that could not be taken blocks the record; a
 * leak, a server left behind or a port left open after the run fails it. */
export function sandboxVerdict(claims, missing) {
  if (!Array.isArray(missing)) throw new TypeError('missing must be a list');
  if (missing.length > 0) return 'blocked';
  const { tokenFiles = [], leftoverServers = [], newPorts = [] } = claims ?? {};
  if (tokenFiles.length > 0 || leftoverServers.length > 0 || newPorts.length > 0) return 'fail';
  return 'pass';
}
