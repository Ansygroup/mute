export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface CaptionCue {
  text: string;
  start: number;
  end: number;
}

export interface CaptionLimits {
  maxCharacters: number;
  maxSeconds: number;
  maxGapSeconds: number;
}

export const defaultCaptionLimits: CaptionLimits = {
  maxCharacters: 28,
  maxSeconds: 2.5,
  maxGapSeconds: 0.6,
};

export function groupCaptionWords(
  words: readonly CaptionWord[],
  limits: CaptionLimits = defaultCaptionLimits,
): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let current: CaptionCue | undefined;
  for (const word of words) {
    const text = word.text.trim();
    if (!text || !(word.end >= word.start)) continue;
    const joined = current ? `${current.text} ${text}` : text;
    const fits =
      current &&
      joined.length <= limits.maxCharacters &&
      word.end - current.start <= limits.maxSeconds &&
      word.start - current.end <= limits.maxGapSeconds;
    if (current && fits) {
      current.text = joined;
      current.end = word.end;
    } else {
      if (current) cues.push(current);
      current = { text, start: word.start, end: word.end };
    }
  }
  if (current) cues.push(current);
  return cues;
}

const assTime = (seconds: number): string => {
  const centiseconds = Math.round(Math.max(0, seconds) * 100);
  const hours = Math.floor(centiseconds / 360000);
  const minutes = Math.floor((centiseconds % 360000) / 6000);
  const rest = centiseconds % 6000;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(Math.floor(rest / 100)).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`;
};

const assText = (text: string): string =>
  text.replace(/[\r\n]+/g, ' ').replace(/[{}\\]/g, (character) => `\\${character}`);

export interface AssOptions {
  width: number;
  height: number;
  font?: string;
  fontSize?: number;
  marginBottom?: number;
}

export function buildAss(cues: readonly CaptionCue[], options: AssOptions): string {
  const font = options.font ?? 'Noto Sans Arabic';
  const size = options.fontSize ?? Math.round(options.width / 13.5);
  const margin = options.marginBottom ?? Math.round(options.height * 0.16);
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${options.width}`,
    `PlayResY: ${options.height}`,
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Outline, Shadow, Alignment, MarginL, MarginR, MarginV',
    `Style: Default,${font},${size},&H00FFFFFF,&H00000000,&H80000000,1,4,0,2,${Math.round(options.width / 18)},${Math.round(options.width / 18)},${margin}`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Text',
    ...cues.map(
      (cue) =>
        `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Default,,0,0,0,${assText(cue.text)}`,
    ),
    '',
  ].join('\n');
}

export function parseWhisperWords(json: unknown): CaptionWord[] {
  const rows = (json as { transcription?: unknown })?.transcription;
  if (!Array.isArray(rows)) return [];
  const words: CaptionWord[] = [];
  for (const row of rows) {
    const text = typeof row?.text === 'string' ? row.text : '';
    const from = Number(row?.offsets?.from);
    const to = Number(row?.offsets?.to);
    if (/^\s*(?:\[_[^\]]*_\]|<\|[^>]*\|>)\s*$/.test(text)) continue;
    if (!/[\p{L}\p{N}]/u.test(text) || !Number.isFinite(from) || !Number.isFinite(to)) continue;
    const piece = text.trim();
    const last = words.at(-1);
    if (last && !text.startsWith(' ') && /^[\p{L}\p{N}]/u.test(piece)) {
      last.text += piece;
      last.end = to / 1000;
    } else words.push({ text: piece, start: from / 1000, end: to / 1000 });
  }
  return words;
}
