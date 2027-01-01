/**
 * redshot, as the screen frame.
 *
 * A native screenshot tool: it captures the screen or a window to a PNG and, on
 * Windows, can run the system OCR over a region. It is used here only for the frame -
 * the eye reads the window tree, this gives the pixels, and the two are different
 * observations of the same thing on purpose.
 *
 * `--ocr` opens a region selector and waits for a person to drag a rectangle, so it is
 * not something a caller can ask for: the provider says so rather than hanging.
 */
import { createHash } from 'node:crypto';
import { access, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  Availability,
  BlobRef,
  CaptureRequest,
  ImagePayload,
  Observation,
  SenseCapability,
  SenseContext,
  SenseProvider,
  SenseResult,
} from '../../ports/senses.ts';
import { makeObservation } from './observation.ts';
import { loaderComplaint, ProcessFailedError, runToCompletion } from './process.ts';

export interface RedshotOptions {
  readonly binary: string;
  readonly version?: string;
  readonly device?: string;
}

export class RedshotScreen implements SenseProvider<CaptureRequest, ImagePayload> {
  readonly #options: RedshotOptions;
  #counter = 0;

  constructor(options: RedshotOptions) {
    this.#options = options;
  }

  capability(): SenseCapability {
    return {
      id: 'redshot',
      kinds: ['image'],
      sources: ['screen', 'window'],
      platforms: ['windows', 'linux'],
      needs: ['vulkan', 'x11'],
      transport: 'cli',
      ordinaryCost: { wallMs: 120, peakRssMb: 11 },
    };
  }

  async probe(): Promise<Availability> {
    if (!['win32', 'linux'].includes(process.platform)) {
      return {
        ready: false,
        reason: `redshot ships for Windows and Linux, not ${process.platform}`,
      };
    }
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return {
        ready: false,
        reason: 'no display: redshot captures a real screen, and there is none here',
      };
    }
    try {
      await access(this.#options.binary);
    } catch {
      return { ready: false, reason: `no redshot binary at ${this.#options.binary}` };
    }
    const complaint = await loaderComplaint(this.#options.binary);
    return complaint ? { ready: false, reason: complaint } : { ready: true };
  }

  async run(request: CaptureRequest, context: SenseContext): Promise<SenseResult<ImagePayload>> {
    const out = join(tmpdir(), `mute-sense-${process.pid}-${this.#counter++}.png`);
    const args =
      request.source.type === 'window'
        ? ['--window', '--smoke-screenshot', out]
        : ['--smoke-screenshot', out];
    const result = await runToCompletion(this.#options.binary, args, {
      cwd: context.cwd,
      timeoutMs: context.timeoutMs ?? 60_000,
    });
    if (result.code !== 0) throw new ProcessFailedError(this.#options.binary, result);
    const bytes = await readFile(out);
    const info = await stat(out);
    const image: BlobRef = {
      uri: `file://${out}`,
      mime: 'image/png',
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const observation: Observation<ImagePayload> = makeObservation({
      kind: 'image',
      payload: { kind: 'image', image },
      source: request.source,
      producer: {
        provider: 'redshot',
        transport: 'cli',
        ...(this.#options.version ? { version: this.#options.version } : {}),
        ...(this.#options.device ? { device: this.#options.device } : {}),
      },
      capturedAt: new Date(info.mtimeMs).toISOString(),
      cost: {
        wallMs: result.wallMs,
        bytes: bytes.length,
        ...(result.peakRssMb ? { peakRssMb: result.peakRssMb } : {}),
      },
    });
    return { observations: [observation], cost: observation.cost };
  }
}
