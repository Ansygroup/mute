/**
 * What a file is, decided by its first bytes rather than by what the client said.
 *
 * Measured 2026-12-15: a PDF uploaded from a client that sent no content type was stored as
 * `application/octet-stream`, and the reader that serves an attachment to a turn answered "This
 * attachment is unavailable". The file was a PDF the whole time; only the label was wrong, and the
 * label decided whether anything could open it.
 *
 * The order is deliberate: the bytes win where they are unambiguous, the name fills in where the
 * bytes are shared by several types (a zip is a docx only if it says so), and the client's answer
 * is kept only when nothing else knows better.
 */

const generic = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'text/plain']);

export function sniffMimeType(
  bytes: Uint8Array,
  name: string,
  declared: string | undefined,
): string {
  const lower = name.toLowerCase();
  const head = Buffer.from(bytes.subarray(0, 16));
  const ascii = head.toString('latin1');

  if (ascii.startsWith('%PDF-')) return 'application/pdf';
  if (head[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (ascii.startsWith('GIF8')) return 'image/gif';
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp';
  // A zip is a docx only when the name says so: the bytes are identical for every zip.
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)
    return lower.endsWith('.docx')
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/zip';
  if (ascii.slice(4, 8) === 'ftyp') return lower.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  if (ascii.startsWith('ID3') || (head[0] === 0xff && (head[1] ?? 0) >= 0xe0)) return 'audio/mpeg';
  if (ascii.startsWith('OggS')) return 'audio/ogg';
  if (ascii.startsWith('fLaC')) return 'audio/flac';

  const claimed = declared?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!generic.has(claimed)) return claimed;
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx'))
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  return claimed || 'application/octet-stream';
}
