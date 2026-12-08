/**
 * A declared tool carries a description the model reads before it calls the tool. Measured
 * 2026-12-07 on a live request: the seven declared tools cost 5,529 characters, and `edit`
 * alone 1,251. Most of that is prose after the sentence that says what the tool is for.
 *
 * This keeps the first sentence, which is the part that decides whether the tool is the
 * right one, and leaves every parameter description, type and name untouched: the model
 * still sees exactly how to fill the call in.
 */
const declarationCap = 160;

export function compactDeclaration<T extends { description?: string }>(tool: T): T {
  const description = tool.description?.trim();
  if (!description || description.length <= declarationCap) return tool;
  const firstSentence = description.match(/^.*?[.!?](\s|$)/)?.[0]?.trim();
  const kept = firstSentence && firstSentence.length <= declarationCap ? firstSentence : '';
  const shortened = kept || `${description.slice(0, declarationCap).trimEnd()}…`;
  return { ...tool, description: shortened };
}

/**
 * The same declaration with every parameter description removed.
 *
 * Measured 2026-12-08 on the free tier: a fresh turn assembled 22,918 characters against
 * Pollinations' 16,000 cap, and the declared tools alone were 11,120 of them. Capping the
 * tool description (above) left the parameter prose, which is most of the rest. A name, a
 * type, an enum and the required list are what a call needs; the prose is read once and
 * can come back from the tool's own guide when the model asks for it.
 */
/** Every card shape spelled out cost 16,262 characters of a free-tier declaration after the prose
 *  was dropped, which is the whole of that request's room for tools. The compact path keeps the
 *  card's version and its type, and Mute validates the card with the same schema, so a malformed
 *  card is refused exactly as it was before. */
function compactCard(schema: unknown, cardTypes: readonly string[]): unknown {
  if (!cardTypes.length || !schema || typeof schema !== 'object') return schema;
  const copy = { ...(schema as Record<string, unknown>) };
  const properties = copy.properties;
  if (!properties || typeof properties !== 'object') return copy;
  const cards = (properties as Record<string, unknown>).presentation;
  if (!cards || typeof cards !== 'object') return copy;
  copy.properties = {
    ...(properties as Record<string, unknown>),
    presentation: {
      type: 'object',
      properties: {
        version: { type: 'number', const: 1 },
        type: { type: 'string', enum: [...cardTypes] },
      },
      required: ['version', 'type'],
      additionalProperties: true,
    },
  };
  return copy;
}

export function shallowDeclaration<T extends { description?: string; parameters?: unknown }>(
  tool: T,
  cardTypes: readonly string[] = [],
): T {
  const compact = compactDeclaration(tool);
  if (compact.parameters === undefined) return compact;
  // A strict-provider declaration carries the same schema a second time under `strict`, so the card
  // shape is compacted in both places or the request keeps paying for it twice.
  const strict = (compact as { strict?: unknown }).strict;
  return {
    ...compact,
    parameters: withoutDescriptions(compactCard(compact.parameters, cardTypes)),
    ...(strict && typeof strict === 'object'
      ? { strict: withoutDescriptions(compactCard(strict, cardTypes)) }
      : {}),
  };
}

const proseKeys = new Set(['description', 'title', '$comment']);

function withoutDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutDescriptions);
  if (schema === null || typeof schema !== 'object') return schema;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (proseKeys.has(key)) continue;
    copy[key] = withoutDescriptions(value);
  }
  return copy;
}

/**
 * The tools a free-tier turn declares up front. Everything else stays behind
 * `mute_tool_search`, which loads a tool when the model asks for it by name.
 */
export const freeTierDeclaredTools: ReadonlySet<string> = new Set([
  'mute_tool_search',
  'send_message',
  'read',
  'write',
  'edit',
  'bash',
]);

/**
 * Which declarations to hide so the declared block fits `budget` characters of JSON.
 *
 * Measured 2026-12-08: after one turn loaded eight tools on Pollinations, the declared
 * block was 12,084 characters and the request 23,865, past the 16,000 cap. The tools a
 * turn needs to start are few; the rest can be loaded by name when the model asks.
 */
export function declarationsOverBudget(
  declared: ReadonlyArray<{ name: string }>,
  keep: ReadonlySet<string>,
  budget: number,
): string[] {
  const size = (entry: { name: string }) => JSON.stringify(entry).length;
  let total = declared
    .filter((entry) => keep.has(entry.name))
    .reduce((sum, entry) => sum + size(entry), 0);
  const hidden: string[] = [];
  const optional = declared
    .filter((entry) => !keep.has(entry.name))
    .sort((left, right) => size(right) - size(left));
  for (const entry of optional) {
    if (total + size(entry) <= budget) {
      total += size(entry);
      continue;
    }
    hidden.push(entry.name);
  }
  return hidden;
}
