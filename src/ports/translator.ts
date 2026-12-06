// Translation for the live translator mode.
//
// One direction at a time: the owner speaks and the client hears the other language,
// or the client speaks and the owner hears Arabic. The words come from the same model
// that runs the conversation, so this port takes text and returns text and names no
// provider of its own.

export interface TranslationRequest {
  /** What was said, as the transcription produced it. */
  text: string;
  /** Language of `text`, or 'auto' to let the model read it. */
  from: string;
  /** Language the listener hears. */
  to: string;
  /** Earlier lines of this session, oldest first, so names and terms stay consistent. */
  context?: string[];
}

export interface TranslationResult {
  /** The translated line. Empty when the model produced nothing usable. */
  text: string;
  /** The language the model read the source as; differs from `from` when that was 'auto'. */
  from: string;
  to: string;
  /** The model that produced it, for the timing log. */
  model: string;
}

export interface Translator {
  translate(request: TranslationRequest, signal?: AbortSignal): Promise<TranslationResult>;
}
