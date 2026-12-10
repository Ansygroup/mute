/**
 * A provider can refuse a whole turn because the model called a tool the request does not offer,
 * and it names the tool when it does: "Tool call validation failed: attempted to call tool 'json'
 * which was not in request.tools". The turn does not have to end there: if the tool exists in the
 * loadout and was only left out of the declaration, declaring it and asking again is enough.
 *
 * The name is read from the provider's sentence and nowhere else. A rejection that does not name a
 * tool returns undefined, so the caller keeps the turn failed rather than guessing.
 */
export function rejectedToolName(reason: string): string | undefined {
  const named = reason.match(/attempted to call tool ['"`]([^'"`]+)['"`]/i);
  if (named?.[1]) return named[1];
  const other = reason.match(/\btool ['"`]([^'"`]+)['"`][^.]{0,40}?not in request\.tools/i);
  return other?.[1];
}
