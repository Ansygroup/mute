import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import test from 'node:test';

// The mark is the five-bar waveform that `BrandMark` draws from `src/web/components/brand.tsx`.
// Every icon in the tree is a raster of it, and a raster cannot follow a change to the mark on its
// own: the setup window, the uninstaller, the exe and its shortcut read `desktop/assets/mute.ico`,
// the packager embeds the same file, and the favicons, the touch icon, the notification logo and
// the mac icon are their own drawings of the same bars. So each one is measured against the
// artwork's own geometry, and a mark that is not the wave fails on its shape rather than its size.

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const readText = (path: string) => readFileSync(new URL(path, root), 'utf8');

// The official artwork is 134 x 100 units: five rounded bars, 16, 18, 20, 18 and 16 wide, 26, 58,
// 100, 58 and 26 tall, centred. Every icon places it in a tile, so what is pinned here is the
// artwork's shape and the size the icon gives it.
const ART = {
  width: 134,
  height: 100,
  heights: [26, 58, 100, 58, 26],
  widths: [16, 18, 20, 18, 16],
};
const TILE = { width: 0.625, height: 0.4665 };

const icons = [
  { path: 'desktop/assets/mute.ico', frames: [16, 24, 32, 48, 64, 128, 256] },
  { path: 'public/favicon.ico', frames: [16, 32, 48] },
  { path: 'public/apple-touch-icon.png' },
  { path: 'public/mute-logo.png' },
  { path: 'desktop/assets/mute-macos.png' },
  { path: 'docs/public/favicon.ico', frames: [16, 32, 48] },
  { path: 'docs/public/mute-touch-icon.png' },
];

const frames = (file: Buffer) => {
  if (file.readUInt16LE(2) !== 1) return [{ width: 0, png: file }];
  const count = file.readUInt16LE(4);
  return Array.from({ length: count }, (_, index) => {
    const at = 6 + 16 * index;
    const size = file.readUInt32LE(at + 8);
    const offset = file.readUInt32LE(at + 12);
    return { width: file[at] === 0 ? 256 : file[at], png: file.subarray(offset, offset + size) };
  });
};

const decode = (png: Buffer) => {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'a frame is not a PNG');
  let at = 8;
  let header: { width: number; height: number; depth: number; color: number } | undefined;
  const parts: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('ascii', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR')
      header = {
        width: body.readUInt32BE(0),
        height: body.readUInt32BE(4),
        depth: body[8],
        color: body[9],
      };
    else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') break;
    at += length + 12;
  }
  assert.ok(header, 'a frame has no header');
  assert.equal(header.depth, 8, 'a frame is not 8 bits a channel');
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[header.color];
  assert.ok(channels, `a frame is colour type ${header.color}`);
  const raw = inflateSync(Buffer.concat(parts));
  const stride = header.width * channels;
  const pixels = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const above = y ? pixels.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = above[x];
      const corner = x >= channels ? above[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - corner;
        const a = Math.abs(guess - left);
        const b = Math.abs(guess - up);
        const c = Math.abs(guess - corner);
        value += a <= b && a <= c ? left : b <= c ? up : corner;
      }
      row[x] = value & 0xff;
    }
  }
  return { width: header.width, height: header.height, channels, pixels };
};

// The bars are darker than a light tile and lighter than a dark one, so ink is what differs from
// the tile's own colour. The tile is read above the bars, and the search stays inside the middle of
// the canvas, where the artwork sits and where a tile's own surround cannot be mistaken for ink.
const ink = (image: ReturnType<typeof decode>) => {
  const at = (x: number, y: number) => (y * image.width + x) * image.channels;
  const sample = at(image.width >> 1, Math.round(image.height * 0.2));
  const tile =
    0.2126 * image.pixels[sample] +
    0.7152 * image.pixels[sample + 1] +
    0.0722 * image.pixels[sample + 2];
  const from = Math.round(image.width * 0.15);
  const to = image.width - from;
  const dark = (x: number, y: number) => {
    if (x < from || x >= to || y < from || y >= to) return false;
    const p = at(x, y);
    const alpha = image.channels === 4 ? image.pixels[p + 3] : 255;
    if (alpha < 128) return false;
    const light =
      0.2126 * image.pixels[p] + 0.7152 * image.pixels[p + 1] + 0.0722 * image.pixels[p + 2];
    return Math.abs(light - tile) > 64;
  };
  return { dark, tile };
};

// Some icons set the tile inside a wider canvas - a touch icon keeps a margin - so the artwork is
// measured against the tile it was drawn on, not against the file's own edges.
const tileBox = (image: ReturnType<typeof decode>, tile: number) => {
  const at = (x: number, y: number) => (y * image.width + x) * image.channels;
  let left = image.width;
  let right = -1;
  let top = image.height;
  let bottom = -1;
  for (let y = 0; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1) {
      const p = at(x, y);
      const alpha = image.channels === 4 ? image.pixels[p + 3] : 255;
      if (alpha < 128) continue;
      const light =
        0.2126 * image.pixels[p] + 0.7152 * image.pixels[p + 1] + 0.0722 * image.pixels[p + 2];
      if (Math.abs(light - tile) > 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  return { width: right - left + 1, height: bottom - top + 1 };
};

const shape = (image: ReturnType<typeof decode>) => {
  const { dark, tile } = ink(image);
  const runs: [number, number][] = [];
  const middle = image.height >> 1;
  let start = -1;
  for (let x = 0; x < image.width; x += 1) {
    if (dark(x, middle) && start < 0) start = x;
    if (!dark(x, middle) && start >= 0) {
      runs.push([start, x - 1]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, image.width - 1]);
  const heights = runs.map(([from, to]) => {
    const x = (from + to) >> 1;
    let top = middle;
    let bottom = middle;
    while (top > 0 && dark(x, top - 1)) top -= 1;
    while (bottom < image.height - 1 && dark(x, bottom + 1)) bottom += 1;
    return bottom - top + 1;
  });
  let left = image.width;
  let right = -1;
  let top = image.height;
  let bottom = -1;
  for (let y = 0; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1)
      if (dark(x, y)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
  return {
    runs,
    heights,
    width: right - left + 1,
    height: bottom - top + 1,
    tile: tileBox(image, tile),
  };
};

const near = (actual: number, expected: number, tolerance: number) =>
  Math.abs(actual - expected) <= tolerance;

test('brand icons: the mark the app draws is the five-bar waveform', () => {
  const component = readText('src/web/components/brand.tsx');
  assert.match(component, /five-bar waveform/, 'brand.tsx no longer calls the mark a waveform');
  assert.match(component, /M8\.000,37\.000/, 'brand.tsx no longer draws the artwork bars');
  assert.doesNotMatch(component, /<circle/, 'brand.tsx draws a circle where the bars belong');
});

test('brand icons: no icon is a drawing of another mark', () => {
  for (const path of [
    'public/favicon.svg',
    'desktop/assets/mute-macos.svg',
    'docs/public/favicon.svg',
  ]) {
    const svg = readText(path);
    assert.match(svg, /M8\.000,37\.000/, `${path} does not draw the artwork bars`);
    assert.doesNotMatch(svg, /<circle/, `${path} draws a circle where the bars belong`);
  }
});

test('brand icons: the Windows installer takes its icon from the mark, not the default', () => {
  // Nothing read the installer before, so the line this test is about could be deleted and every
  // icon test stayed green while the setup window and the setup file shipped the compiler default.
  const installer = readText('desktop/scripts/windows-installer.nsi');
  const surfaces = [
    ['the setup window', /^!define MUI_ICON\s+"\$\{ICON\}"/m],
    ['the uninstaller window', /^!define MUI_UNICON\s+"\$\{ICON\}"/m],
    ['the setup file itself', /^Icon\s+"\$\{ICON\}"/m],
  ] as const;
  for (const [what, pattern] of surfaces)
    assert.match(installer, pattern, `windows-installer.nsi no longer gives ${what} the mark`);
});

test('brand icons: every icon carries the frames Windows and the web ask for', () => {
  for (const icon of icons) {
    if (!icon.frames) continue;
    assert.deepEqual(
      frames(read(icon.path)).map((frame) => frame.width),
      icon.frames,
      `${icon.path} does not carry ${icon.frames.join('/')}`,
    );
  }
});

test('brand icons: every icon draws five bars, not a ring or a dot', () => {
  for (const icon of icons) {
    const file = read(icon.path);
    const largest = frames(file).reduce((widest, frame) =>
      frame.width > widest.width ? frame : widest,
    );
    const image = decode(largest.png);
    const measured = shape(image);
    assert.equal(
      measured.runs.length,
      5,
      `${icon.path} shows ${measured.runs.length} marks across its middle, not five bars`,
    );
  }
});

test('brand icons: the bars are the artwork in the size the tile gives them', () => {
  for (const icon of icons) {
    const file = read(icon.path);
    const largest = frames(file).reduce((widest, frame) =>
      frame.width > widest.width ? frame : widest,
    );
    const image = decode(largest.png);
    const measured = shape(image);
    const width = measured.width / measured.tile.width;
    const height = measured.height / measured.tile.height;
    assert.ok(
      near(width, TILE.width, 0.02) && near(height, TILE.height, 0.02),
      `${icon.path} draws the bars ${width.toFixed(3)} x ${height.toFixed(3)} of its tile; the artwork sits at ${TILE.width} x ${TILE.height}`,
    );
    const middle = measured.heights[2];
    for (const [index, expected] of ART.heights.entries()) {
      const ratio = measured.heights[index] / middle;
      assert.ok(
        near(ratio, expected / ART.heights[2], 0.06),
        `${icon.path} bar ${index + 1} is ${ratio.toFixed(2)} of the middle bar; the artwork's is ${(expected / ART.heights[2]).toFixed(2)}`,
      );
    }
    for (const [index, expected] of ART.widths.entries()) {
      const [from, to] = measured.runs[index];
      const ratio = (to - from + 1) / (measured.runs[2][1] - measured.runs[2][0] + 1);
      assert.ok(
        near(ratio, expected / ART.widths[2], 0.12),
        `${icon.path} bar ${index + 1} is ${ratio.toFixed(2)} as wide as the middle bar; the artwork's is ${(expected / ART.widths[2]).toFixed(2)}`,
      );
    }
  }
});
