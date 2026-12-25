/**
 * The payload a desktop hand's reply carries.
 *
 * `hand.call` resolves with the MCP envelope, not with the payload itself: this repo's own fixture
 * for a real hand is `{content:[{type:'text',text:'screen'}]}` (tests/deskdive-session.test.ts), and
 * a hand that answers structurally puts the same object in `structuredContent`. Reading `status`,
 * `verdict`, `app` or `window` off the envelope finds nothing, which is how a receipt came to say
 * the reply never said whether the action landed while the hand's own verdict sat in the text
 * beside it, and how an approval card lost the application and window it was about.
 *
 * A result that is already the payload has neither field, so it comes back unchanged and every
 * existing caller keeps working.
 */
export function desktopPayload(result: unknown): Record<string, unknown> {
  const envelope =
    result && typeof result === 'object' && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : undefined;
  if (!envelope) return {};
  const structured = envelope.structuredContent;
  if (structured && typeof structured === 'object' && !Array.isArray(structured))
    return structured as Record<string, unknown>;
  const blocks = Array.isArray(envelope.content) ? envelope.content : [];
  for (const block of blocks) {
    const text =
      block && typeof block === 'object' ? (block as { text?: unknown }).text : undefined;
    if (typeof text !== 'string' || !text.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // A text block that is not JSON is prose, not a payload.
    }
  }
  return envelope;
}
