/**
 * The two spellings of one action name, and the comparisons that have to accept both.
 *
 * Mute's own tool names carry a prefix, and there are two of them in the tree while the rename lands:
 * the previous spelling and the current one. Every one of those names is a stored key - an approval
 * row, a standing rule and a scheduled card are filed under the name as it was written at the time -
 * so a build that renames the tools and only looks for the new spelling finds nothing where the owner
 * already said yes. The failure is silent and it is the wrong direction: a standing grant stops
 * covering the call it was granted for, and the owner is asked again for something they already
 * allowed. A money check that stops recognising a payment under its new spelling is worse than that.
 *
 * So the rename has two halves. Writes use the current spelling; every comparison of a stored name to
 * a live one accepts either. This module is the only place that knows what the previous spelling was,
 * which is what keeps the residue countable: the rest of the tree asks it instead of spelling the old
 * name again. Nothing here decides what an action means; it only answers whether two names are the
 * same action under different spellings.
 */

/** The prefix a tool name carries now. */
export const currentActionPrefix = 'MUTE_';

/** The prefix it carried before the rename, and the one every stored row still holds. */
export const previousActionPrefix = 'NOD_';

const prefixes = Object.freeze([previousActionPrefix, currentActionPrefix]);

/** The action's own name, with either product prefix removed. */
export function bareAction(action: string): string {
  for (const prefix of prefixes) {
    if (action.length > prefix.length && action.slice(0, prefix.length).toUpperCase() === prefix)
      return action.slice(prefix.length);
  }
  return action;
}

/** Whether the name carries one of the product's own prefixes, in either spelling. */
export function isOwnAction(action: string): boolean {
  return (
    bareAction(action) !== action || prefixes.some((prefix) => action.toUpperCase() === prefix)
  );
}

/** The same action name in the current spelling. Anything without a prefix is returned as it is. */
export function canonicalAction(action: string): string {
  return isOwnAction(action) ? `${currentActionPrefix}${bareAction(action)}` : action;
}

/**
 * Every spelling a stored row may hold for this action: the one asked for, and the other one.
 *
 * For a name with no prefix there is nothing to accept but itself, so the list is one item. The
 * asked-for spelling comes first, which matters only to a caller that reads the first element.
 */
export function actionSpellings(action: string): string[] {
  const canonical = canonicalAction(action);
  if (!isOwnAction(action)) return [action];
  const previous = `${previousActionPrefix}${bareAction(action)}`;
  return canonical === action ? [action, previous] : [action, canonical];
}

/** Whether two action names are the same action under either spelling. */
export function sameAction(one: string, other: string): boolean {
  return bareAction(one) === bareAction(other);
}

/** Whether an action is one of these names, whichever spelling each of them carries. */
export function isAnyOf(action: string, names: readonly string[]): boolean {
  const bare = bareAction(action);
  return names.some((name) => bareAction(name) === bare);
}

/**
 * The same question asked of two columns in SQL, for the one comparison that has no parameter to
 * pass: a stored row against another stored row. Both sides are folded to the current spelling, so a
 * renewal filed before the rename and one filed after it are recognised as the same action.
 *
 * `left` and `right` are column expressions written by the caller, never user input.
 */
export function sameActionSql(left: string, right: string): string {
  const fold = (column: string) =>
    `replace(${column},'${previousActionPrefix}','${currentActionPrefix}')`;
  return `${fold(left)} = ${fold(right)}`;
}

/**
 * The two spellings as an `IN` list, for a query that names the action itself rather than taking it
 * from a parameter: `a.action IN (${actionSpellingsSql('NOD_memory_save')})`. The name is a constant
 * written by the caller, never user input.
 */
export function actionSpellingsSql(name: string): string {
  return actionSpellings(name)
    .map((spelling) => `'${spelling}'`)
    .join(',');
}
