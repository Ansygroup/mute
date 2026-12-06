// Wawoff2 ships no type declarations, and the wordmark needs it to decompress the WOFF2 font.
// Opentype.js then reads the outlines.
declare module 'wawoff2' {
  export function decompress(buffer: Uint8Array): Promise<Uint8Array>;
  export function compress(buffer: Uint8Array): Promise<Uint8Array>;
}
