/*
 * The names the model sees for MCP servers, and the only implementation of them.
 *
 * A namespace is derived, not stored: the service slug, normalised, cut to 20 characters, with `_2`,
 * `_3` on collision. Anything that has to work out which connection an `mcp__<namespace>__` call
 * belongs to must build the same names from the same list in the same order, because a second copy
 * of this rule drifted once and named the wrong account on an approval card.
 */
export const mcpPart = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'app';

export function mcpNamespaceNames(services: string[]) {
  const taken = new Set<string>();
  return services.map((service) => {
    const base = mcpPart(service).slice(0, 20);
    let namespace = base;
    for (let count = 2; taken.has(namespace); count++) namespace = `${base}_${count}`;
    taken.add(namespace);
    return namespace;
  });
}
