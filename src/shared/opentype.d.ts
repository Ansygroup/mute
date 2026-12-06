// Opentype.js ships no type declarations, so this covers the part the wordmark uses.
declare module 'opentype.js' {
  export interface Font {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    getAdvanceWidth(text: string, size: number): number;
    getPath(
      text: string,
      x: number,
      y: number,
      size: number,
    ): { toPathData(decimals?: number): string };
  }
  export function parse(buffer: ArrayBuffer): Font;
}
