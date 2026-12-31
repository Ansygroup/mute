/**
 * Tool schemas on demand: a request ships an index, not every schema.
 *
 * Declaring every tool up front is what ate the request (9,948 characters of declared
 * tools on the measured turn in `request-ceiling.ts`). The index entry is a name and one
 * line; the full schema is loaded only for tools the turn actually selects, inside a
 * character budget. Tool search and any tool named protected are loaded first, within a
 * ceiling of their own: dropping the way back, or a safety tool, to save characters is not a
 * saving, and loading them past the budget is the overrun this module exists to prevent.
 */

export interface ToolSchemaEntry {
  name: string;
  /** One line: what the tool is for. This is all the index ships. */
  summary: string;
  /** The full declaration, shipped only when the tool is loaded. */
  schema: unknown;
  /** Protected tools (safety/approval, tool search) load before any other. */
  protected?: boolean;
}

export interface LazyToolSelection {
  /** Index text shipped with every request. */
  index: string;
  indexCharacters: number;
  /** Full schemas loaded for this request, protected first. */
  loaded: ToolSchemaEntry[];
  loadedCharacters: number;
  /** Selected tools left unloaded because the budget ran out; reloadable via search. */
  deferred: string[];
  totalCharacters: number;
}

export const schemaCharacters = (entry: ToolSchemaEntry): number =>
  JSON.stringify(entry.schema).length;

export function toolIndex(entries: readonly ToolSchemaEntry[]): string {
  return entries.map((entry) => `${entry.name}: ${entry.summary}`).join('\n');
}

/**
 * The share of the character budget entries marked protected may consume: a third.
 *
 * Protected tools are the way back (tool search) and the safety tools, a small fixed set, so
 * they may not spend the budget the turn's own selection needs. A half would let a caller mark
 * most of a catalogue protected and leave the selection nothing, which is this module's own
 * failure one step later. At the measured tool part of a request (2,300 characters) a third is
 * 766, which holds the way back and one more compact schema.
 */
export const protectedShare = 1 / 3;

/**
 * The characters protected entries may take: a third of the budget, less what the index
 * already needs, so the two can never add up past the budget between them.
 */
function protectedCeiling(budgetCharacters: number, indexCharacters: number): number {
  return Math.max(
    0,
    Math.min(Math.floor(budgetCharacters * protectedShare), budgetCharacters - indexCharacters),
  );
}

/**
 * Loads the protected tools plus the selected ones that fit `budgetCharacters`
 * (index included). Selection order is the caller's relevance order; a tool that does
 * not fit is deferred, never half-shipped, and smaller later tools may still load.
 *
 * A protected set past its ceiling is refused rather than loaded: a safety tool dropped to
 * save characters is not a saving, and one loaded past the budget is the overrun this module
 * exists to prevent, so the caller has to raise the budget or shed a protected entry.
 */
export function selectToolSchemas(
  entries: readonly ToolSchemaEntry[],
  selected: readonly string[],
  budgetCharacters: number,
): LazyToolSelection {
  const index = toolIndex(entries);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const protectedEntries = entries.filter((entry) => entry.protected);
  const protectedCharacters = protectedEntries.reduce(
    (sum, entry) => sum + schemaCharacters(entry),
    0,
  );
  const ceiling = protectedCeiling(budgetCharacters, index.length);
  if (protectedCharacters > ceiling) {
    throw new Error(
      `The ${protectedEntries.length} protected tool schemas need ${protectedCharacters} characters, over the protected ceiling of ${ceiling} of the ${budgetCharacters}-character budget, so the selection was not built.`,
    );
  }
  const wanted: ToolSchemaEntry[] = [...protectedEntries];
  for (const name of selected) {
    const entry = byName.get(name);
    if (entry && !wanted.includes(entry)) wanted.push(entry);
  }
  const loaded: ToolSchemaEntry[] = [];
  const deferred: string[] = [];
  let loadedCharacters = 0;
  for (const entry of wanted) {
    const size = schemaCharacters(entry);
    if (index.length + loadedCharacters + size <= budgetCharacters) {
      loaded.push(entry);
      loadedCharacters += size;
    } else {
      deferred.push(entry.name);
    }
  }
  return {
    index,
    indexCharacters: index.length,
    loaded,
    loadedCharacters,
    deferred,
    totalCharacters: index.length + loadedCharacters,
  };
}

/** What declaring everything up front would have cost, for before/after measurement. */
export function eagerCharacters(entries: readonly ToolSchemaEntry[]): number {
  return entries.reduce((sum, entry) => sum + schemaCharacters(entry), 0);
}
