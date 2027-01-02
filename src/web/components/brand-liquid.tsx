// The animated Mute mark.
//
// DERIVED, NOT DRAWN. The five bar paths below are the official artwork's own
// path data, split at its five subpath boundaries and copied byte for byte.
// No coordinate was typed by hand, moved, or approximated. The original
// single-path mark stays in brand.tsx and is untouched, and every static use
// keeps using it; this file exists only where the mark has to move.
//
// Licence note, same as brand.tsx: the wordmark face is converted to outlines
// so the font is never shipped, and the bars are never redrawn.
import { BrandMark } from './brand';

// The official artwork's path data, one string per bar, in artwork order.
const BARS = [
  'M8.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 Z',
  'M36.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 Z',
  'M67.000,0.000 h0.000 a10.000,10.000 0 0 1 10.000,10.000 v80.000 a10.000,10.000 0 0 1 -10.000,10.000 h-0.000 a10.000,10.000 0 0 1 -10.000,-10.000 v-80.000 a10.000,10.000 0 0 1 10.000,-10.000 Z',
  'M97.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 Z',
  'M126.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 Z',
];

export function BrandMarkLiquid({ small = false }: { small?: boolean }) {
  return (
    <span
      className={`brand-glyph brand-glyph-liquid ${small ? 'brand-glyph-small' : ''}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" fill="currentColor">
        <g transform="translate(6 10.567) scale(0.268657)">
          {BARS.map((d, i) => (
            <path key={i} d={d} style={{ animationDelay: `${-0.26 * i}s` }} />
          ))}
        </g>
      </svg>
    </span>
  );
}

// The static mark, re-exported so a screen can switch between the two without
// importing from two places.
export { BrandMark };
