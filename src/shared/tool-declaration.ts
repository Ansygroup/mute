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
