/*
 * The one place that knows both spellings of Mute's own action names.
 *
 * Approvals, standing permission rules and activity rows written before the
 * rename are filed under the legacy prefix, and a pending card or a saved rule
 * must still match after it. So writers store only the canonical spelling and
 * every reader canonicalizes before it compares: a legacy row and a canonical
 * row are the same action, and neither spelling is ever rewritten in place.
 *
 * Only the lowercase-suffix shape is an action name. An uppercase suffix is an
 * environment variable or a vendor action, and it is left exactly as written.
 */

const legacyAction = /^NOD_([a-z][a-z0-9_]*)$/;
const canonicalAction = /^MUTE_([a-z][a-z0-9_]*)$/;

/** The spelling new rows are written with; any other name passes through. */
export function canonicalActionName(name: string): string {
  const legacy = legacyAction.exec(name);
  return legacy ? `MUTE_${legacy[1]}` : name;
}

/** The spelling rows written before the rename carry. */
export function legacyActionName(name: string): string {
  const canonical = canonicalAction.exec(name);
  return canonical ? `NOD_${canonical[1]}` : name;
}

/**
 * Every spelling a stored row for this action may carry, canonical first.
 * A lookup that matches one spelling only would miss the other era's rows:
 * a pending card would be raised twice, a completed action would run again.
 */
export function actionNameVariants(name: string): string[] {
  return [...new Set([canonicalActionName(name), legacyActionName(name)])];
}

/** Whether two names, in either spelling, name the same action. */
export function actionNamesMatch(one: string, other: string): boolean {
  return canonicalActionName(one) === canonicalActionName(other);
}

/** Whether the name is one of Mute's own actions, in either spelling. */
export function isOwnActionName(name: string): boolean {
  return canonicalAction.test(canonicalActionName(name));
}

/** The part after the prefix, for the service layer that names it bare. */
export function ownActionSuffix(name: string): string {
  const canonical = canonicalAction.exec(canonicalActionName(name));
  return canonical ? canonical[1]! : name;
}

/*
 * The browser tool's declared name, the one the model sees. The registry key
 * stays `browser`; only the declaration moved, so a session that loaded the
 * tool under the legacy declaration and a stored activity row that names it
 * must still resolve to the same tool.
 */
export const browserToolName = 'mute_browser';
export const legacyBrowserToolName = 'nod_browser';

/** The declared spelling new sessions load; any other name passes through. */
export function canonicalToolName(name: string): string {
  return name === legacyBrowserToolName ? browserToolName : name;
}

/** Whether the name declares the browser tool, in either spelling. */
export function isBrowserToolName(name: string): boolean {
  return canonicalToolName(name) === browserToolName;
}
