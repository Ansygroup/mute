/**
 * EYRA, as the eye.
 *
 * EYRA is a Windows program that reads a window through the system's accessibility
 * tree and its OCR, and speaks MCP over stdio. We use it the way an agent does - open
 * a session, initialize, call the `see` tool - rather than parsing its CLI output,
 * because the session is what a long-running product actually holds.
 *
 * What it returns is a text map of the window: a header line, then one line per control
 * with an id, a role, a name, a value and a rectangle. Those ids are the handles a click
 * takes, so they are kept as they came rather than renumbered.
 */
import { access } from 'node:fs/promises';
import type {
  Availability,
  Observation,
  Producer,
  ScreenElement,
  ScreenPayload,
  SeeRequest,
  SenseCapability,
  SenseContext,
  SenseProvider,
  SenseResult,
} from '../../ports/senses.ts';
import { makeObservation } from './observation.ts';
import { normalizeOcrText } from './ocr-text.ts';
import { openJsonlSession, type JsonlSession } from './process.ts';

const HEADER = /^WIN\s+(.*)$/;
const ELEMENT = /^#(\d+)\s+(\S+)\s*(.*)$/;
const RECT = /\[(-?\d+),(-?\d+),(-?\d+),(-?\d+)\]\s*$/;
const VALUE = /\bval="((?:[^"\\]|\\.)*)"/;
const QUOTED_NAME = /^"((?:[^"\\]|\\.)*)"/;
const STATE = /\(([a-z][a-z ,-]*)\)/g;

export interface EyraOptions {
  /** Path to eyra.exe. */
  readonly binary: string;
  readonly version?: string;
  readonly device?: string;
  /** How long a session may take to answer, in milliseconds. */
  readonly timeoutMs?: number;
}

export interface EyraSnapshot {
  readonly elements: readonly ScreenElement[];
  readonly text: string;
  readonly window?: {
    readonly handle?: string;
    readonly title?: string;
    readonly process?: string;
  };
  readonly mode: ScreenPayload['mode'];
}

/** Read one `see` answer into the contract's shape. */
export function parseEyraSnapshot(text: string): EyraSnapshot {
  const elements: ScreenElement[] = [];
  let window: EyraSnapshot['window'];
  let mode: ScreenPayload['mode'] = 'tree';
  for (const line of text.split('\n')) {
    const header = HEADER.exec(line.trim());
    if (header) {
      const rest = header[1];
      const hwnd = /\bhwnd=(\S+)/.exec(rest)?.[1];
      const proc = /\bproc=(\S+)/.exec(rest)?.[1];
      const title = /\btitle="((?:[^"\\]|\\.)*)"/.exec(rest)?.[1];
      const reported = /\bmode=(\w+)/.exec(rest)?.[1];
      if (reported === 'ocr') mode = 'ocr';
      else if (reported === 'both') mode = 'both';
      window = {
        ...(hwnd ? { handle: hwnd } : {}),
        ...(proc ? { process: proc } : {}),
        ...(title ? { title } : {}),
      };
      continue;
    }
    const element = ELEMENT.exec(line.trim());
    if (!element) continue;
    const rest = element[3];
    const name = QUOTED_NAME.exec(rest)?.[1];
    const rect = RECT.exec(rest);
    const value = VALUE.exec(rest)?.[1];
    const states = [...rest.matchAll(STATE)].map((match) => match[1]).flatMap((s) => s.split(','));
    elements.push({
      id: element[1],
      role: element[2],
      ...(name !== undefined ? { name } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(rect
        ? {
            rect: {
              x: Number(rect[1]),
              y: Number(rect[2]),
              width: Number(rect[3]),
              height: Number(rect[4]),
            },
          }
        : {}),
      ...(states.includes('focused') ? { focused: true } : {}),
      ...(states.length ? { states } : {}),
    });
  }
  // An OCR reading can carry `Ø` where the screen had `0`. The repair is applied to the
  // element text an action or a reading consumes, never to `text`, which stays the
  // provider's own rendering so the raw reading can still be checked against the screen.
  const repaired =
    mode === 'tree'
      ? elements
      : elements.map((element) => ({
          ...element,
          ...(element.name !== undefined ? { name: normalizeOcrText(element.name) } : {}),
          ...(element.value !== undefined ? { value: normalizeOcrText(element.value) } : {}),
        }));
  return { elements: repaired, text, mode, ...(window ? { window } : {}) };
}

/** One MCP session, closed however it ends. */
async function withSession<T>(
  options: EyraOptions,
  use: (session: JsonlSession) => Promise<T>,
): Promise<T> {
  const session = openJsonlSession(options.binary, ['mcp'], {
    timeoutMs: options.timeoutMs,
  });
  try {
    session.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'mute-senses', version: '1' },
      },
    });
    const hello = (await session.next(options.timeoutMs ?? 10_000)) as {
      result?: { serverInfo?: { name?: string; version?: string } };
      error?: { message?: string };
    };
    if (hello.error) throw new Error(`eyra initialize: ${hello.error.message ?? 'refused'}`);
    session.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return await use(session);
  } finally {
    session.close();
  }
}

export class EyraEye implements SenseProvider<SeeRequest, ScreenPayload> {
  readonly #options: EyraOptions;
  #version: string | undefined;

  constructor(options: EyraOptions) {
    this.#options = options;
    this.#version = options.version;
  }

  capability(): SenseCapability {
    return {
      id: 'eyra',
      kinds: ['screen'],
      sources: ['window', 'screen'],
      platforms: ['windows'],
      needs: ['windows-uia'],
      transport: 'mcp',
      ...(this.#version ? {} : {}),
      ordinaryCost: { wallMs: 25, peakRssMb: 40 },
    };
  }

  async probe(): Promise<Availability> {
    if (process.platform !== 'win32') {
      return {
        ready: false,
        reason: 'EYRA reads the Windows accessibility tree; it does not run here',
      };
    }
    try {
      await access(this.#options.binary);
      return { ready: true };
    } catch {
      return { ready: false, reason: `no eyra binary at ${this.#options.binary}` };
    }
  }

  async run(request: SeeRequest, context: SenseContext): Promise<SenseResult<ScreenPayload>> {
    const target =
      request.source.type === 'window'
        ? (request.source.window.handle ??
          request.source.window.process ??
          request.source.window.title ??
          '')
        : (request.source.display ?? 'screen');
    const began = performance.now();
    const snapshot = await withSession(this.#options, async (session) => {
      session.send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'see',
          arguments: {
            window: target || undefined,
            mode: request.mode === 'tree' ? 'uia' : (request.mode ?? 'auto'),
            max_elements: request.maxElements ?? 120,
            interactive_only: request.interactiveOnly ?? false,
          },
        },
      });
      const answer = (await session.next(
        this.#options.timeoutMs ?? context.timeoutMs ?? 15_000,
      )) as {
        result?: { content?: { type: string; text?: string }[] };
        error?: { message?: string };
      };
      if (answer.error) throw new Error(`eyra see: ${answer.error.message ?? 'refused'}`);
      const text = (answer.result?.content ?? [])
        .filter((part) => part.type === 'text' && part.text)
        .map((part) => part.text)
        .join('\n');
      return parseEyraSnapshot(text);
    });
    const wallMs = Math.round(performance.now() - began);
    const producer: Producer = {
      provider: 'eyra',
      transport: 'mcp',
      ...(this.#version ? { version: this.#version } : {}),
      ...(this.#options.device ? { device: this.#options.device } : {}),
    };
    const payload: ScreenPayload = {
      kind: 'screen',
      mode: snapshot.mode,
      elements: snapshot.elements,
      text: snapshot.text,
      ...(snapshot.window ? { window: snapshot.window } : {}),
    };
    const observation: Observation<ScreenPayload> = makeObservation({
      kind: 'screen',
      payload,
      source: request.source,
      producer,
      cost: { wallMs, bytes: snapshot.text.length },
    });
    return { observations: [observation], cost: observation.cost };
  }
}
