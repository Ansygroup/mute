/**
 * The provider that is always there: a file on this machine, and text that is already
 * text.
 *
 * It matters more than it looks. It is what makes "a frame from a screenshot, a file or
 * a camera" the same sentence to a caller: the file case works on every platform with
 * no binary, no display and no model, so the contract can be exercised and tested
 * anywhere, and a device that has no eye yet still has this.
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type {
  Availability,
  BlobRef,
  CaptureRequest,
  ImagePayload,
  Observation,
  ReadRequest,
  SenseCapability,
  SenseContext,
  SenseProvider,
  SenseResult,
  SenseSource,
  TextPayload,
} from '../../ports/senses.ts';
import { makeObservation } from './observation.ts';

const AUDIO_EXT = /\.(wav|mp3|m4a|ogg|flac|opus|aac)$/i;
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
};

function isAudio(source: SenseSource): boolean {
  if (source.type !== 'file') return false;
  return Boolean(source.mime?.startsWith('audio/')) || AUDIO_EXT.test(source.path);
}

function imageMime(path: string): string {
  const dot = path.lastIndexOf('.');
  const ext = dot === -1 ? '' : path.slice(dot).toLowerCase();
  return IMAGE_MIME[ext] ?? 'application/octet-stream';
}

/** Text: a file read as UTF-8, or text the caller already has. */
export class LocalFiles implements SenseProvider<ReadRequest, TextPayload> {
  capability(): SenseCapability {
    return {
      id: 'file',
      kinds: ['text'],
      sources: ['file', 'text'],
      platforms: ['any'],
      needs: [],
      transport: 'in-process',
    };
  }

  async probe(): Promise<Availability> {
    return { ready: true };
  }

  /** A recording is not text until something has heard it. */
  accepts(source: SenseSource): boolean {
    return !isAudio(source);
  }

  async run(request: ReadRequest, _context: SenseContext): Promise<SenseResult<TextPayload>> {
    if (request.source.type === 'text') {
      const observation: Observation<TextPayload> = makeObservation({
        kind: 'text',
        payload: { kind: 'text', text: request.source.origin ?? '' },
        source: request.source,
        producer: { provider: 'inline', transport: 'in-process' },
        cost: { wallMs: 0, bytes: 0 },
      });
      return { observations: [observation], cost: observation.cost };
    }
    if (request.source.type !== 'file')
      throw new Error('the file provider opens files; this is not one');
    const path = request.source.path;
    const began = performance.now();
    const info = await stat(path);
    const raw = await readFile(path);
    const limit = request.maxBytes ?? raw.length;
    const slice = raw.subarray(0, Math.min(limit, raw.length));
    const text = slice.toString('utf8');
    const wallMs = Math.round(performance.now() - began);
    const observation: Observation<TextPayload> = makeObservation({
      kind: 'text',
      payload: { kind: 'text', text },
      source: { type: 'file', path, ...(request.mime ? { mime: request.mime } : {}) },
      producer: { provider: 'file', transport: 'in-process' },
      capturedAt: new Date(info.mtimeMs).toISOString(),
      cost: { wallMs, bytes: slice.length },
      ...(slice.length < raw.length
        ? { lineage: { derivedFrom: [], transform: `first ${limit} of ${raw.length} bytes` } }
        : {}),
    });
    return { observations: [observation], cost: observation.cost };
  }
}

/** The same file, when what it holds is a picture. */
export class LocalImages implements SenseProvider<CaptureRequest, ImagePayload> {
  capability(): SenseCapability {
    return {
      id: 'file-image',
      kinds: ['image'],
      sources: ['file'],
      platforms: ['any'],
      needs: [],
      transport: 'in-process',
    };
  }

  async probe(): Promise<Availability> {
    return { ready: true };
  }

  accepts(source: SenseSource): boolean {
    return (
      source.type === 'file' &&
      Boolean(
        source.mime?.startsWith('image/') ??
        IMAGE_MIME[source.path.slice(source.path.lastIndexOf('.')).toLowerCase()],
      )
    );
  }

  async run(request: CaptureRequest, _context: SenseContext): Promise<SenseResult<ImagePayload>> {
    if (request.source.type !== 'file') throw new Error('the file provider only opens files');
    const path = request.source.path;
    const began = performance.now();
    const bytes = await readFile(path);
    const info = await stat(path);
    const mime = request.source.mime ?? imageMime(path);
    const image: BlobRef = {
      uri: `file://${path}`,
      mime,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const observation: Observation<ImagePayload> = makeObservation({
      kind: 'image',
      payload: { kind: 'image', image },
      source: { type: 'file', path, mime },
      producer: { provider: 'file', transport: 'in-process' },
      capturedAt: new Date(info.mtimeMs).toISOString(),
      cost: { wallMs: Math.round(performance.now() - began), bytes: bytes.length },
    });
    return { observations: [observation], cost: observation.cost };
  }
}
