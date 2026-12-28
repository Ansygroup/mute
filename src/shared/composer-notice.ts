/**
 * What the composer says when a send is refused because Mute has no model to answer with.
 *
 * The refusal used to be silent: the text stayed in the box and nothing explained it, which reads
 * as a broken button rather than a missing setting.
 */
export const noProviderNotice =
  'Mute can’t send this yet: no model provider is set. Open Settings > Models, add one, then send it again. Your text stays here.';

/** The line to show for an attempted send, or nothing when the send was allowed to go ahead. */
export function blockedSendNotice(input: { ready: boolean; hasText: boolean }): string | undefined {
  return !input.ready && input.hasText ? noProviderNotice : undefined;
}

// supersede probe, no behaviour change
