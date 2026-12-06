// Send speech to a player while the rest is still being made.
//
// The voice produces one sentence at a time, and each sentence arrives as a
// Complete WAV file. A player that waits for the last sentence spends the whole
// Synthesis time looking at nothing, so the sentences are written into one WAV
// As they arrive: the header goes out first, then each sentence's samples.

export interface AudioChunk {
  bytes: Buffer;
  mimeType: string;
}

/** The byte offset where a WAV file's samples start. */
function samplesAt(wav: Buffer): number {
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('latin1', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'data') return offset + 8;
    offset += 8 + size + (size % 2);
  }
  return Math.min(44, wav.length);
}

/**
 * The header of a WAV whose length is not known yet: decoders treat a size of
 * 0xFFFFFFFF as "read until the stream ends".
 */
function openEndedHeader(first: Buffer, samplesAtOffset: number): Buffer {
  const header = Buffer.from(first.subarray(0, samplesAtOffset));
  if (header.length >= 8) header.writeUInt32LE(0xffffffff, 4);
  if (samplesAtOffset >= 8) header.writeUInt32LE(0xffffffff, samplesAtOffset - 4);
  return header;
}

/**
 * Write the chunks as one open-ended WAV, starting with the first sentence.
 * A provider that sends one finished file (an mp3, say) is passed through as it
 * Is: only a WAV made of sentences can be joined without decoding it first.
 */
export async function writeSpeechStream(
  chunks: AsyncIterable<AudioChunk>,
  write: (bytes: Buffer) => Promise<void> | void,
  open?: (mimeType: string) => Promise<void> | void,
): Promise<void> {
  let opened = false;
  let headerWritten = false;
  for await (const chunk of chunks) {
    if (!opened) {
      opened = true;
      await open?.(chunk.mimeType);
      const isWav =
        chunk.bytes.length > 12 &&
        chunk.bytes.toString('latin1', 0, 4) === 'RIFF' &&
        chunk.bytes.toString('latin1', 8, 12) === 'WAVE';
      if (chunk.mimeType !== 'audio/wav' || !isWav) {
        await write(chunk.bytes);
        return;
      }
    }
    const offset = samplesAt(chunk.bytes);
    if (offset === 0 || !headerWritten) {
      await write(openEndedHeader(chunk.bytes, offset));
      headerWritten = true;
    }
    const samples = chunk.bytes.subarray(offset);
    if (samples.length) await write(samples);
  }
}
