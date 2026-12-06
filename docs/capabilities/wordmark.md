# Wordmark outlines

Turn a product name into an SVG wordmark drawn from real glyph outlines, so the same file renders
identically everywhere and carries no font dependency at render time.

## Inputs

- A name, up to 40 characters after trimming.
- Optional size in pixels (default 96), tracking in ems (default 0), padding in pixels (default 8)
  and fill colour.
- A font file, defaulting to the Geist variable font that ships with the app at
  `public/fonts/Geist-Variable.woff2`.

## Outputs

An SVG string plus its `width` and `height`, and the path data on its own. The SVG holds one
`<path>` inside a `<g>` translated to the baseline, with a `viewBox` measured from the font's own
advance widths, ascender and descender.

## Rules

- The text never appears in the file: only path data and numbers. Nothing in the output can be
  restyled into another font, and a name cannot smuggle markup into the SVG.
- Fill colours must be hex; anything else falls back to `#111111`.
- Tracking is applied per glyph, so the box grows with it.
- The font is decompressed from WOFF2 once per process and cached.
- Numbers in the output are rounded to two decimals so the same input gives the same file.

## Rejections

- An empty or whitespace-only name.
- A name longer than 40 characters.
- A size that is not a positive finite number.

## Measurement

6 tests in `tests/wordmark.test.ts`, green: outlines and no text, metrics-driven box, tracking and
padding, fill fallback against injected markup, the three rejections, and identical output for the
same name. The font is read once from a 92 KB WOFF2 file and never shipped inside the SVG.
