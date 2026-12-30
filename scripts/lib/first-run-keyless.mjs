// Whether this run really is a keyless one, which is the fact the no-key voice check exists to prove.
//
// Two wrong answers came before this one, and each was green because of where it ran rather than
// because of what it held.
//
// The first asserted the composer's readiness flag, `llmReady === false`. That flag answers yes for a
// keyless install whose local road is still coming - not-installed, waiting, downloading, starting,
// ready - on purpose, since #1479 and #1480, so the check went red every time it got that far: runs
// 51848055100 on main c1cc6793 and 51848057917 on d2d7520e, two different trees, the same line.
//
// The second asserted `provider === 'unconfigured'`, which is only true while the keyless road is
// idle. A chosen free tier, or a local model that is ready with no connection of the owner's own,
// makes the service build the free row with `id: 'free-tier'` and `provider: 'compatible'`
// (src/server/models.ts:480, 608-630), and the repo's own test pins it
// (tests/free-tier-access.test.ts:23-25). So that assertion was a red on a healthy keyless install,
// naming a provider nobody configured.
//
// What holds in every keyless state is the connection list, not the configuration: the owner has no
// provider of their own when every connection in GET /api/models is the free row, or there are none
// at all. The free row is never stored and its id is fixed, so it cannot be mistaken for something a
// person connected.

/** The id of the free-tier row the model service builds. It is never stored. */
export const FREE_TIER_CONNECTION_ID = 'free-tier';

function describe(connection) {
  const id = connection?.id ?? 'no id';
  const provider = connection?.provider ? ` (${connection.provider})` : '';
  return `"${id}"${provider}`;
}

/**
 * What is wrong with this connection list for a keyless run, or null when nothing is.
 * `models` is the body of GET /api/models. The failure names the connection, so a red says which one.
 */
export function keylessProblem(models) {
  if (!models || typeof models !== 'object' || !Array.isArray(models.connections))
    return 'The app returned no connection list, so this run cannot show it is keyless.';
  const own = models.connections.filter(
    (connection) => connection && connection.id !== FREE_TIER_CONNECTION_ID,
  );
  if (own.length)
    return `Expected no AI provider of the owner's own, and the app lists ${own.map(describe).join(', ')}. This check proves the keyless path, so a connection of the owner's own means the run proved something else.`;
  return null;
}

/** The line the run prints either way: what the app reported, on the record, without asserting it. */
export function keylessSummary(models, configuration) {
  const connections = Array.isArray(models?.connections) ? models.connections : [];
  const listed = connections.length
    ? connections.map((connection) => connection?.id ?? 'no id').join(', ')
    : 'none';
  const llmReady = configuration?.llmReady === true ? 'true' : 'false';
  const provider = configuration?.provider ?? 'unknown';
  return `keyless path: connections ${listed}; provider ${provider}, llmReady ${llmReady} (recorded, not asserted)`;
}
