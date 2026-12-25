// Mute local image provider — written by us, from scratch.
//
// Honest scope: this is a deterministic geometric image generator that runs
// entirely on the device (no network, no key, no cost). It produces real
// SVG image files in Mute's calm geometry style. It is NOT a photorealistic
// AI model and does not semantically understand a prompt; the prompt seeds
// the composition. The ImageProvider port is the seam a real generative
// adapter plugs into later, behind the same validation and egress rules.

export type DataClass = 'public' | 'sanitized-internal' | 'private' | 'prohibited';
export type ImageStyle = 'calm' | 'lime' | 'mono';

export interface ImageRequest {
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  count?: number;
  seed?: number;
  style?: ImageStyle;
  referenceIds?: string[];
  dataClass: DataClass;
}

export interface GeneratedImage {
  id: string;
  provider: string;
  model: string;
  mimeType: 'image/svg+xml';
  width: number;
  height: number;
  seed: number;
  parentId: string | null;
  promptHash: string;
  svg: string;
  byteLength: number;
  costMinor: 0;
  egress: 'none';
}

export type ImageStatus =
  | { state: 'ready'; image: GeneratedImage }
  | { state: 'unknown'; id: string };

export interface ImageProvider {
  readonly name: string;
  generate(request: ImageRequest, signal?: AbortSignal): Promise<GeneratedImage[]>;
  edit(parentId: string, instruction: string, dataClass: DataClass, signal?: AbortSignal): Promise<GeneratedImage>;
  status(id: string): ImageStatus;
}

const MAX_PROMPT = 2000;
const MAX_COUNT = 4;
const MIN_SIDE = 256;
const MAX_SIDE = 2048;

function fail(message: string): never {
  throw new Error(`image-provider: ${message}`);
}

// FNV-1a 64-bit, returned as hex. Used for ids and prompt hashing so the
// raw prompt never needs to be stored or logged.
export function hashText(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface NormalizedRequest {
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  count: number;
  seed: number;
  style: ImageStyle;
  referenceIds: string[];
  dataClass: DataClass;
}

function normalize(request: ImageRequest): NormalizedRequest {
  if (request.dataClass === 'prohibited') fail('prohibited data never reaches an image provider');
  const prompt = request.prompt.trim();
  if (!prompt) fail('prompt is empty');
  if (prompt.length > MAX_PROMPT) fail(`prompt exceeds ${MAX_PROMPT} characters`);
  const width = request.width ?? 1024;
  const height = request.height ?? 1024;
  for (const [name, side] of [['width', width], ['height', height]] as const) {
    if (!Number.isInteger(side) || side < MIN_SIDE || side > MAX_SIDE) {
      fail(`${name} must be an integer between ${MIN_SIDE} and ${MAX_SIDE}`);
    }
  }
  const count = request.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    fail(`count must be an integer between 1 and ${MAX_COUNT}`);
  }
  const seed = request.seed ?? Number.parseInt(hashText(prompt).slice(0, 8), 16);
  if (!Number.isInteger(seed)) fail('seed must be an integer');
  const style = request.style ?? 'calm';
  if (style !== 'calm' && style !== 'lime' && style !== 'mono') fail(`unknown style ${String(style)}`);
  const referenceIds = [...new Set(request.referenceIds ?? [])];
  return {
    prompt,
    negativePrompt: (request.negativePrompt ?? '').trim(),
    width,
    height,
    count,
    seed,
    style,
    referenceIds,
    dataClass: request.dataClass,
  };
}

const PALETTES: Record<ImageStyle, string[]> = {
  calm: ['#f7f7f2', '#dfe8d8', '#a8c3a0', '#5f7d5a', '#2e4034'],
  lime: ['#fbfff4', '#e6f7c8', '#b8e986', '#7bc950', '#2f5d2a'],
  mono: ['#fafafa', '#e5e5e5', '#bdbdbd', '#6b6b6b', '#262626'],
};

function renderSvg(req: NormalizedRequest, seed: number): string {
  const random = mulberry32(seed);
  const palette = PALETTES[req.style];
  const { width, height } = req;
  const shapes: string[] = [];
  shapes.push(`<rect width="${width}" height="${height}" fill="${palette[0]}"/>`);
  // Calm layered geometry: soft discs, one ring, fine lines. No text, no
  // people, no logo — nothing invented is presented as a claim.
  const discs = 5 + Math.floor(random() * 4);
  for (let i = 0; i < discs; i += 1) {
    const cx = Math.round(random() * width);
    const cy = Math.round(random() * height);
    const r = Math.round((0.08 + random() * 0.3) * Math.max(width, height));
    const fill = palette[1 + Math.floor(random() * 3)];
    const opacity = (0.25 + random() * 0.45).toFixed(2);
    shapes.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${opacity}"/>`);
  }
  const ringX = Math.round(width * (0.3 + random() * 0.4));
  const ringY = Math.round(height * (0.3 + random() * 0.4));
  const ringR = Math.round(Math.min(width, height) * (0.16 + random() * 0.14));
  shapes.push(
    `<circle cx="${ringX}" cy="${ringY}" r="${ringR}" fill="none" stroke="${palette[4]}" stroke-width="${Math.max(2, Math.round(width / 256))}" opacity="0.8"/>`,
  );
  const lines = 3 + Math.floor(random() * 3);
  for (let i = 0; i < lines; i += 1) {
    const y = Math.round(random() * height);
    shapes.push(
      `<line x1="0" y1="${y}" x2="${width}" y2="${Math.round(y + (random() - 0.5) * height * 0.2)}" stroke="${palette[3]}" stroke-width="1" opacity="0.35"/>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes.join('')}</svg>`;
}

export class LocalImageProvider implements ImageProvider {
  readonly name = 'mute-local';
  readonly model = 'mute-geometry-1';
  private readonly registry = new Map<string, GeneratedImage>();

  private build(req: NormalizedRequest, seed: number, parentId: string | null): GeneratedImage {
    const promptHash = hashText(`${req.prompt}\n${req.negativePrompt}`);
    const id = `img_${hashText(`${promptHash}|${seed}|${req.width}x${req.height}|${req.style}|${parentId ?? ''}`)}`;
    const existing = this.registry.get(id);
    if (existing) return existing;
    const svg = renderSvg(req, seed);
    const image: GeneratedImage = {
      id,
      provider: this.name,
      model: this.model,
      mimeType: 'image/svg+xml',
      width: req.width,
      height: req.height,
      seed,
      parentId,
      promptHash,
      svg,
      byteLength: new TextEncoder().encode(svg).length,
      costMinor: 0,
      egress: 'none',
    };
    this.registry.set(id, image);
    return image;
  }

  async generate(request: ImageRequest, signal?: AbortSignal): Promise<GeneratedImage[]> {
    const req = normalize(request);
    const images: GeneratedImage[] = [];
    for (let i = 0; i < req.count; i += 1) {
      if (signal?.aborted) fail('cancelled');
      images.push(this.build(req, req.seed + i, null));
    }
    return images;
  }

  async edit(
    parentId: string,
    instruction: string,
    dataClass: DataClass,
    signal?: AbortSignal,
  ): Promise<GeneratedImage> {
    if (signal?.aborted) fail('cancelled');
    const parent = this.registry.get(parentId);
    if (!parent) fail(`unknown parent image ${parentId}`);
    const req = normalize({
      prompt: instruction,
      width: parent.width,
      height: parent.height,
      seed: parent.seed + Number.parseInt(hashText(instruction).slice(0, 6), 16),
      referenceIds: [parentId],
      dataClass,
    });
    return this.build(req, req.seed, parentId);
  }

  status(id: string): ImageStatus {
    const image = this.registry.get(id);
    return image ? { state: 'ready', image } : { state: 'unknown', id };
  }
}
