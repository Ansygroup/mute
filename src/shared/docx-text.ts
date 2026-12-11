import { inflateRawSync } from 'node:zlib';

/** The one refusal every caller can act on: this file is not a Word package. */
export const notWord = 'cannot read this file as Word: the bytes are not a .docx package';

/** Reads one member out of a zip archive, using only what Node ships. */
function member(bytes: Uint8Array, name: string): Uint8Array | null {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = view.length - 22; at >= Math.max(0, view.length - 65_557); at -= 1) {
    if (view.readUInt32LE(at) === 0x06_05_4b_50) {
      end = at;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.readUInt16LE(end + 10);
  let at = view.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > view.length || view.readUInt32LE(at) !== 0x02_01_4b_50) return null;
    const method = view.readUInt16LE(at + 10);
    const compressed = view.readUInt32LE(at + 20);
    const nameLength = view.readUInt16LE(at + 28);
    const extraLength = view.readUInt16LE(at + 30);
    const commentLength = view.readUInt16LE(at + 32);
    const local = view.readUInt32LE(at + 42);
    const entryName = view.toString('utf8', at + 46, at + 46 + nameLength);
    if (entryName === name) {
      if (local + 30 > view.length || view.readUInt32LE(local) !== 0x04_03_4b_50) return null;
      const start = local + 30 + view.readUInt16LE(local + 26) + view.readUInt16LE(local + 28);
      const data = view.subarray(start, start + compressed);
      if (method === 0) return new Uint8Array(data);
      if (method === 8) return new Uint8Array(inflateRawSync(data));
      return null;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

function decode(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** A Word paragraph styled as a heading, so a reader can ask for that section by name. */
const wordHeading = /<w:pStyle\s+w:val="heading\s*[1-6]"/i;

/** Turns document.xml into the paragraphs a reader sees, one per line. */
function paragraphs(xml: string): string {
  const lines: string[] = [];
  for (const paragraph of xml.split('</w:p>')) {
    const runs = [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(
      (match) => match[1] ?? '',
    );
    const text = decode(runs.join(''));
    if (!text.trim()) continue;
    // Word's Heading 1 is a document's top-level section, the level a `## ` line marks in the text
    // This reader returns, so every heading level maps to that one marker. Without it a Word file
    // Reads as headings and body run together, and no part of it can be asked for.
    lines.push(wordHeading.test(paragraph) ? `## ${text.trim()}` : text);
  }
  return lines.join('\n');
}

/**
 * Reads the text out of a .docx package. A file that is not Word is refused by name rather
 * than decoded, because bytes read as text are worse than a refusal: they look like an answer.
 */
export async function docxText(bytes: Uint8Array): Promise<string> {
  const document = member(bytes, 'word/document.xml');
  if (!document) throw new Error(notWord);
  const text = paragraphs(Buffer.from(document).toString('utf8'));
  if (!text.trim()) throw new Error(notWord);
  return text;
}
