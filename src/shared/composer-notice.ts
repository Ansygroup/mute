/**
 * What the composer says when a send is refused because Mute has no model to answer with.
 *
 * The refusal used to be silent: the text stayed in the box and nothing explained it, which reads
 * as a broken button rather than a missing setting.
 */
export const noProviderNotice =
  'Mute can’t send this yet: no model provider is set. Open Settings > Models, add one, then send it again. Your text stays here.';

/** The line to show for an attempted send, or nothing when the send was allowed to go ahead. */
export function blockedSendNotice(input: {
  ready: boolean;
  hasText: boolean;
  /** The model on this computer, as the server reports it: the road may be coming on its own. */
  local?: { phase?: string | undefined } | undefined;
}): string | undefined {
  if (input.ready || !input.hasText) return undefined;
  const phase = input.local?.phase;
  // The same phases the turn path holds on (src/shared/model-hold.ts): the road is coming, so no
  // provider is missing and there is nothing for the person to configure.
  if (phase === 'waiting' || phase === 'downloading' || phase === 'starting')
    return modelPreparingNotice;
  return noProviderNotice;
}

/**
 * The same refusal while Mute is setting up its own model.
 *
 * The two lines on that screen used to contradict each other: the page said "Mute is setting up a
 * model on this computer" in the middle of it, and the composer said no provider was set and sent
 * the person to Settings > Models to add one - the thing the app was already doing. Anyone who
 * followed it opened Settings during a window that resolves itself. This line says what is
 * happening, keeps the words, and asks for nothing.
 */
export const modelPreparingNotice =
  'Mute is still setting up its own model on this computer. Your text stays here, and it sends as soon as the model is ready.';
