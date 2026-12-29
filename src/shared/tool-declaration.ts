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
  // A strict-provider declaration carries the same schema a second time under `strict`.
  // The card shape is compacted in both places, or the request pays for it twice.
  const strict = (compact as { strict?: unknown }).strict;
  return {
    ...compact,
    parameters: withoutDescriptions(compactCard(compact.parameters, cardTypes)),
    ...(strict && typeof strict === 'object'
      ? { strict: withoutDescriptions(compactCard(strict, cardTypes)) }
      : {}),
  };
}

/**
 * The fields each card type needs, one short line per type, field names only.
 *
 * Measured 2026-12-10: the spelled-out card schema is 15,315 characters of the 16,314 that
 * send_message costs a request, and the same card costs 638 once the shape is a reference.
 * The gap between those two numbers is where a model builds a card it cannot validate, so the
 * names stay in the description: a card that arrives complete costs no second call, and the
 * whole tool stays under 1,200 characters.
 */
export const cardFieldGuide: Record<string, string> = {
  items: 'items(title,value,sub,items,pick,ranked,layout,note)',
  facts: 'facts(title,status,reference,stats,items,action,note)',
  compare: 'compare(title,columns,rows,winner,verdict,pick,note)',
  schedule: 'schedule(title,items,note)',
  draft: 'draft(title,status,via,from,to,cc,subject,body,attachments,when,open)',
  image: 'image(title,artifactId,alt)',
  seats: 'seats(title,aircraft,flight,coverage,sections,recommended)',
  apps: 'apps(title,services)',
  diagram: 'diagram(title,nodes,edges)',
  flights: 'flights(title,options)',
};

/** The card guide as one line of prose, ordered as the validator lists the types. */
export function cardGuide(cardTypes: readonly string[]): string {
  const lines = cardTypes.map((type) => cardFieldGuide[type] ?? type);
  return `Card fields by type: ${lines.join('; ')}. Every card also carries version:1 and type, and may carry title, caption, sources and asOf.`;
}

/**
 * A declaration whose card is a reference, with the card's field names kept in the prose.
 * The validator is untouched: a card that does not fit is still refused, and the reply falls
 * back to its text instead of dying with the card.
 */
export function briefCardDeclaration<T extends { description?: string; parameters?: unknown }>(
  tool: T,
  cardTypes: readonly string[],
  name = 'send_message',
): T {
  const brief = briefDeclaration(tool, cardTypes);
  if ((tool as { name?: string }).name !== name || !cardTypes.length) return brief;
  return { ...brief, description: cardGuide(cardTypes) };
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
  'workspace_read',
]);

/**
 * The tools a free-tier turn declares from its first call. `workspace_read` is in it because a
 * model that has to search for the tool that reads a file spends one of its few calls on the
 * search: measured 2026-12-09, a read of a Word file ended on the search and never read it.
 */
export const freeTierCoreTools: ReadonlySet<string> = new Set([
  'send_message',
  'read',
  'bash',
  'edit',
  'write',
  'react_to_message',
  'workspace_read',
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
  options: { countCap?: number; preferred?: ReadonlySet<string> } = {},
): string[] {
  const size = (entry: { name: string }) => JSON.stringify(entry).length;
  const kept: string[] = [];
  let total = 0;
  for (const entry of declared) {
    if (!keep.has(entry.name)) continue;
    kept.push(entry.name);
    total += size(entry);
  }
  const hidden: string[] = [];
  const optional = declared
    .filter((entry) => !keep.has(entry.name))
    .sort((left, right) => size(right) - size(left));
  for (const entry of optional) {
    if (total + size(entry) <= budget) {
      total += size(entry);
      kept.push(entry.name);
      continue;
    }
    hidden.push(entry.name);
  }
  // A turn short of room declares the tools it asked for first, then what a call needs to start.
  //
  // The keep set is not trimmable: it is what the product says a first conversation needs, so the
  // cap bounds only the entries beyond it. Measured on the free tier, seven keep names against a
  // cap of six trimmed send_message, the tool a reply goes through, and a loaded tool made it
  // worse by taking a slot ahead of the keep set. A cap that hides the list it was built around
  // contradicts the list, so the keep set is the floor the effective cap is taken from.
  const cap = options.countCap;
  if (cap !== undefined) {
    const beyond = kept.filter((name) => !keep.has(name));
    const room = Math.max(0, cap - (kept.length - beyond.length));
    const preferred = options.preferred ?? new Set<string>();
    const order = beyond
      .map((name) => ({ name, index: kept.indexOf(name) }))
      .sort(
        (left, right) =>
          Number(preferred.has(right.name)) - Number(preferred.has(left.name)) ||
          left.index - right.index,
      );
    for (const entry of order.slice(room)) hidden.push(entry.name);
  }
  return hidden;
}

/**
 * The smallest declaration that still names a tool, says what it is for and how to start a
 * call: the first sentence, and the parameters a call cannot leave out.
 *
 * Measured 2026-12-09 on a free-tier request: fourteen declared tools cost 11,711 characters
 * of a 16,000 ceiling, `web_search` 3,011 and `task` 2,813 of them, and the request came back
 * 413 once the model had loaded the tools it needed. A required parameter keeps its type and
 * its enum, which is what a call needs; every optional parameter comes back from the tool's
 * own guide when the model asks for the tool by name.
 */
const briefDescriptionCap = 140;

export function briefDeclaration<T extends { description?: string; parameters?: unknown }>(
  tool: T,
  cardTypes: readonly string[] = [],
): T {
  const compact = compactDeclaration(tool);
  const description = compact.description?.trim();
  const shortened =
    description && description.length > briefDescriptionCap
      ? `${description.slice(0, briefDescriptionCap).trimEnd()}…`
      : description;
  const parameters = compact.parameters as
    { properties?: Record<string, unknown>; required?: unknown } | undefined;
  const shape = { ...compact, ...(shortened ? { description: shortened } : {}) } as T & {
    strict?: unknown;
    detail?: unknown;
  };
  delete shape.strict;
  // The guidance behind a declaration is what the request is being spared, so it never ships.
  delete shape.detail;
  if (!parameters || typeof parameters !== 'object') return shape;
  const required = Array.isArray(parameters.required)
    ? parameters.required.filter((name): name is string => typeof name === 'string')
    : [];
  const properties: Record<string, unknown> = {};
  for (const name of required) properties[name] = briefProperty(parameters.properties?.[name]);
  // A card is how an answer is shown, so its version and type list stay even though it is optional.
  const presentation = parameters.properties?.presentation;
  if (presentation && cardTypes.length) {
    const compacted = compactCard({ type: 'object', properties: { presentation } }, cardTypes) as {
      properties: Record<string, unknown>;
    };
    properties.presentation = compacted.properties.presentation;
  }
  return { ...shape, parameters: { type: 'object', properties, required } };
}

/** A parameter's type, its enum and the item type of a list, without the prose or the nesting. */
function briefProperty(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return { type: 'string' };
  const source = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const type = Array.isArray(source.type)
    ? source.type.find((entry) => entry !== 'null')
    : source.type;
  if (typeof type === 'string') out.type = type;
  if (Array.isArray(source.enum) && source.enum.length <= 12) out.enum = source.enum;
  if (source.items && typeof source.items === 'object' && !Array.isArray(source.items)) {
    const item = source.items as Record<string, unknown>;
    out.items = typeof item.type === 'string' ? { type: item.type } : { type: 'object' };
  }
  if (out.type === undefined && out.enum === undefined) out.type = 'string';
  return out;
}

/**
 * The same tool with the smallest description that still says what it is for.
 *
 * Measured 2026-12-28 against the gate's own prompt: the declarations are 7,013 characters of a
 * 12,518 character request - 56% of everything the model reads before the person's sentence. This
 * is the same catalogue with the same tools and the same required parameters, and only the text
 * removed: the description cut at a word boundary and the optional card schema left out. That is
 * what makes a smaller table comparable with the bigger one, because the single difference is how
 * much the model has to read.
 */
export const leanDescriptionCap = 64;

export function leanDeclaration<T extends { description?: string; parameters?: unknown }>(
  tool: T,
): T {
  const brief = briefDeclaration(tool) as T & { description?: string };
  const description = brief.description?.trim();
  const lean =
    description && description.length > leanDescriptionCap
      ? `${description
          .slice(0, leanDescriptionCap)
          .replace(/\s+\S*$/, '')
          .trimEnd()}…`
      : description;
  const parameters = brief.parameters as
    { properties?: Record<string, unknown>; required?: unknown } | undefined;
  const shape = { ...brief, ...(lean ? { description: lean } : {}) } as T;
  if (!parameters || typeof parameters !== 'object') return shape;
  // The card is how a reply is drawn, not a capability of the tool, and its version and type list
  // are the only part a call needs; the guide that names a card's fields stays in the description.
  const properties = { ...(parameters.properties ?? {}) };
  delete properties.presentation;
  return {
    ...shape,
    parameters: { type: 'object', properties, required: parameters.required ?? [] },
  };
}

/**
 * The marker between the description a request ships and the guidance behind it.
 *
 * A request pays for every character of a tool declaration against the provider's character
 * ceiling, so the declaration keeps the part that decides whether the tool is the right one and
 * the rest sits in `detail`. The search index reads the two together, so a word that left the
 * declaration still finds its tool, and `mute tool {name}` returns the detail in full.
 */
export const detailMarker = '\n\n';

/** What a request ships: the declaration without the guidance behind it. */
export function withoutDetail<T extends { description?: string; detail?: string }>(tool: T): T {
  const { detail: _detail, ...rest } = tool;
  const description = rest.description;
  if (!description) return rest as T;
  const cut = description.indexOf(detailMarker);
  if (cut < 0) return rest as T;
  return { ...(rest as T), description: description.slice(0, cut) };
}

/** What the search index reads: the declaration with the guidance behind it. */
export function withDetail<T extends { description?: string; detail?: string }>(tool: T): T {
  const { detail, ...rest } = tool;
  if (!detail) return tool;
  return { ...(rest as T), description: `${tool.description ?? ''}${detailMarker}${detail}` };
}
