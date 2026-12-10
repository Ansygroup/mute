/** The text of the newest user message: what this request is asking for. */
export function newestAsk(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as { role?: string; content?: unknown };
    if (message?.role !== 'user') continue;
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content))
      return content
        .map((part: { text?: unknown }) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n');
    return '';
  }
  return '';
}
