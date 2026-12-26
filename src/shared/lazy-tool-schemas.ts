/**
 * Tool schemas on demand: a request ships an index, not every schema.
 *
 * Declaring every tool up front is what ate the request (9,948 characters of declared
 * tools on the measured turn in `request-ceiling.ts`). The index entry is a name and one
 * line; the full schema is loaded only for tools the turn actually selects, inside a
 * character budget. Tool search and any tool named protected are always loaded first:
 * dropping the way back, or a safety tool, to save characters is not a saving.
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
 * Loads the protected tools plus the selected ones that fit `budgetCharacters`
 * (index included). Selection order is the caller's relevance order; a tool that does
 * not fit is deferred, never half-shipped, and smaller later tools may still load.
 */
export function selectToolSchemas(
  entries: readonly ToolSchemaEntry[],
  selected: readonly string[],
  budgetCharacters: number,
): LazyToolSelection {
  const index = toolIndex(entries);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const wanted: ToolSchemaEntry[] = [];
  for (const entry of entries) if (entry.protected) wanted.push(entry);
  for (const name of selected) {
    const entry = byName.get(name);
    if (entry && !wanted.includes(entry)) wanted.push(entry);
  }
  const loaded: ToolSchemaEntry[] = [];
  const deferred: string[] = [];
  let loadedCharacters = 0;
  for (const entry of wanted) {
    const size = schemaCharacters(entry);
    if (index.length + loadedCharacters + size <= budgetCharacters || entry.protected) {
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
