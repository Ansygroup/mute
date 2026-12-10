export const liveTranscriptionDefaults = {
  windowMs: 4_000,
  overlapMs: 1_000,
  maxSessionMs: 2 * 60 * 60 * 1000,
  maxChunkBytes: 4 * 1024 * 1024,
  heartbeatMs: 15_000,
} as const;

export interface TranscriptLine {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
}

export type TranscriptEvent =
  | { type: 'line'; line: TranscriptLine }
  | { type: 'status'; state: 'listening' | 'stopped'; at: string }
  | { type: 'error'; message: string }
  /** A line the translator spoke into the room, and how far behind the speaker it was. */
  | { type: 'translation'; direction: 'client' | 'owner'; text: string; lagMs: number };

export interface TranscriptWindow {
  startMs: number;
  endMs: number;
}

export function transcriptWindows(
  totalMs: number,
  windowMs: number = liveTranscriptionDefaults.windowMs,
  overlapMs: number = liveTranscriptionDefaults.overlapMs,
): TranscriptWindow[] {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return [];
  if (!(windowMs > 0)) throw new Error('windowMs must be positive');
  if (overlapMs < 0 || overlapMs >= windowMs)
    throw new Error('overlapMs must be smaller than windowMs');
  const step = windowMs - overlapMs;
  const windows: TranscriptWindow[] = [];
  for (let startMs = 0; startMs < totalMs; startMs += step) {
    const endMs = Math.min(startMs + windowMs, totalMs);
    windows.push({ startMs, endMs });
    if (endMs >= totalMs) break;
  }
  return windows;
}

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function comparable(word: string): string {
  return word
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+$/u, '');
}

/**
 * Two transcript windows overlap by design, so the start of the newer text usually
 * repeats the end of the older one. Return only the part of `next` that is new.
 */
export function mergeTranscriptText(previous: string, next: string): string {
  const before = words(previous);
  const after = words(next);
  if (!before.length) return after.join(' ');
  if (!after.length) return '';
  const limit = Math.min(before.length, after.length);
  for (let size = limit; size > 0; size -= 1) {
    let matches = true;
    for (let offset = 0; offset < size; offset += 1) {
      if (comparable(before[before.length - size + offset]) !== comparable(after[offset])) {
        matches = false;
        break;
      }
    }
    if (matches) return after.slice(size).join(' ');
  }
  return after.join(' ');
}

export function transcriptClock(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

const frontmatterValue = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * Markdown with frontmatter, so a meeting record drops into an Obsidian vault as a note.
 */
export function transcriptMarkdown(options: {
  title: string;
  startedAt: string;
  endedAt?: string;
  lines: readonly TranscriptLine[];
  notes?: string;
}): string {
  const header = [
    '---',
    `title: ${frontmatterValue(options.title)}`,
    `started: ${options.startedAt}`,
    ...(options.endedAt ? [`ended: ${options.endedAt}`] : []),
    'source: mute',
    'tags:',
    '  - meeting',
    '  - transcript',
    '---',
    '',
    `# ${frontmatterValue(options.title)}`,
    '',
  ];
  const notes = options.notes?.trim();
  const body = options.lines.map(
    (line) => `- [${transcriptClock(line.startMs)}] ${line.text.trim()}`,
  );
  const sections = [...header];
  if (notes) sections.push('## Notes', '', notes, '');
  sections.push('## Transcript', '', ...(body.length ? body : ['_No speech was recognized._']), '');
  return `${sections.join('\n')}\n`;
}

export function encodeTranscriptEvent(event: TranscriptEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Splits an SSE byte stream into the JSON payloads it carries. */
export class TranscriptEventReader {
  private buffer = '';

  push(chunk: string): TranscriptEvent[] {
    this.buffer += chunk;
    const events: TranscriptEvent[] = [];
    for (;;) {
      const end = this.buffer.indexOf('\n\n');
      if (end < 0) break;
      const frame = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = frame
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice(6))
        .join('');
      if (data) events.push(JSON.parse(data) as TranscriptEvent);
    }
    return events;
  }
}
