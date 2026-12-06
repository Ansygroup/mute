import { readFileSync } from 'node:fs';
import * as opentypeModule from 'opentype.js';
import woff2 from 'wawoff2';

// A wordmark is the product name as outlines, not as text.
// The SVG carries path data only, so it renders the same everywhere.
// Nothing in the file can be restyled into a different font.
// Geist ships with the app as WOFF2, and opentype.js needs decompressed outlines.
// The decompression is cached for the life of the process.

const opentype = (opentypeModule as { default?: typeof opentypeModule }).default ?? opentypeModule;

export const wordmarkFont = 'public/fonts/Geist-Variable.woff2';
export const wordmarkMaxLength = 40;

export interface WordmarkOptions {
  size?: number;
  tracking?: number;
  fill?: string;
  padding?: number;
  font?: string;
}

export interface Wordmark {
  svg: string;
  width: number;
  height: number;
  path: string;
}

let cache: { path: string; font: opentypeModule.Font } | undefined;

const colour = (fill: string | undefined) =>
  fill && /^#[0-9a-fA-F]{3,8}$/.test(fill) ? fill : '#111111';

const round = (value: number) => Math.round(value * 100) / 100;

export async function loadWordmarkFont(path = wordmarkFont) {
  if (cache?.path === path) return cache.font;
  const bytes = readFileSync(path);
  const ttf = await woff2.decompress(bytes);
  const buffer = ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength) as ArrayBuffer;
  const font = opentype.parse(buffer);
  cache = { path, font };
  return font;
}

export async function wordmark(text: string, options: WordmarkOptions = {}): Promise<Wordmark> {
  const value = text.trim();
  if (!value) throw new Error('A wordmark needs a name.');
  if (value.length > wordmarkMaxLength)
    throw new Error(`A wordmark holds at most ${wordmarkMaxLength} characters.`);
  const size = options.size ?? 96;
  if (!Number.isFinite(size) || size <= 0) throw new Error('The wordmark size must be positive.');
  const tracking = options.tracking ?? 0;
  const padding = options.padding ?? 8;
  const font = await loadWordmarkFont(options.font);

  let x = 0;
  const parts: string[] = [];
  for (const glyph of [...value]) {
    parts.push(font.getPath(glyph, x, 0, size).toPathData(2));
    x += font.getAdvanceWidth(glyph, size) + tracking * size;
  }
  const advance = Math.max(x - tracking * size, 0);
  const ascent = (font.ascender / font.unitsPerEm) * size;
  const descent = (font.descender / font.unitsPerEm) * size;
  const width = round(advance + padding * 2);
  const height = round(ascent - descent + padding * 2);
  const path = parts.join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img"><g transform="translate(${round(padding)} ${round(padding + ascent)})"><path fill="${colour(options.fill)}" d="${path}"/></g></svg>`;
  return { svg, width, height, path };
}
