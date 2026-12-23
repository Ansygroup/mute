// The Mute mark and wordmark.
// Wordmark: Thmanyah Sans (خط ثمانية), converted to outlines so the font is never shipped.
// Licence: commercial use in logos and identity is allowed, redistributing the font is not.
// Never replace it with a font-family: the face is not installed, and a webfont breaks the licence.
// The mark is the five-bar waveform: the official artwork's own 134x100 geometry, scaled to 36
// units wide and centred in the 48-unit box the callers size. Never redraw the bars by hand; the
// 16 and 32 pixel cuts under public/ and desktop/assets/ are the small-size drawings.
export function BrandMark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-glyph ${small ? 'brand-glyph-small' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="currentColor">
        <g transform="translate(6 10.567) scale(0.268657)">
          <path d="M8.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 ZM36.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM67.000,0.000 h0.000 a10.000,10.000 0 0 1 10.000,10.000 v80.000 a10.000,10.000 0 0 1 -10.000,10.000 h-0.000 a10.000,10.000 0 0 1 -10.000,-10.000 v-80.000 a10.000,10.000 0 0 1 10.000,-10.000 ZM97.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM126.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 Z" />
        </g>
      </svg>
    </span>
  );
}

// The wordmark alone, for the places that set it beside the mark. Height comes from CSS.
export function BrandWord({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`brand-wordmark ${className}`.trim()}
      viewBox="78.00 -700.00 2281.31 713.00"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M229.0 0.0V-505.0H233.0L356.0 0.0H521.0L644.0 -505.0H648.0V0.0H798.0V-700.0H553.0L443.0 -196.0H439.0L329.0 -700.0H78.0V0.0Z M1260.0 -521.0V-140.0C1230.0 -125.0 1181.0 -113.0 1150.0 -113.0C1106.0 -113.0 1087.0 -138.0 1087.0 -187.0V-521.0H934.0V-180.0C934.0 -57.0 984.0 12.0 1097.0 12.0C1141.0 12.0 1181.0 0.0 1214.0 -14.0L1261.0 -90.0L1265.0 -91.0L1269.0 0.0H1412.0V-521.0Z M1827.0 -120.0H1733.0C1718.0 -120.0 1715.0 -125.0 1715.0 -147.0V-401.0H1822.0V-521.0H1715.0V-669.0H1562.0V-584.0L1625.0 -526.0V-521.0H1501.0V-401.0H1562.0V-139.0C1562.0 -59.0 1637.0 0.0 1734.0 0.0H1827.0Z M2134.0 13.0C2219.0 13.0 2282.0 -18.0 2341.0 -73.0L2269.0 -165.0C2235.0 -130.0 2198.0 -107.0 2147.0 -107.0C2081.0 -107.0 2037.0 -146.0 2037.0 -224.0V-233.0H2359.0C2364.0 -397.0 2310.0 -533.0 2131.0 -533.0C1976.0 -533.0 1880.0 -431.0 1880.0 -280.0V-229.0C1880.0 -82.0 1974.0 13.0 2134.0 13.0ZM2040.0 -324.0C2048.0 -389.0 2079.0 -421.0 2133.0 -421.0C2184.0 -421.0 2211.0 -390.0 2218.0 -324.0Z" />
    </svg>
  );
}
