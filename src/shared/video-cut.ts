export interface Span {
  start: number;
  end: number;
}

export function silenceSpans(log: string, durationSeconds: number): Span[] {
  const spans: Span[] = [];
  let open: number | undefined;
  for (const line of log.split('\n')) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line)?.[1];
    if (start !== undefined) open = Math.max(0, Number(start));
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line)?.[1];
    if (end !== undefined && open !== undefined) {
      spans.push({ start: open, end: Number(end) });
      open = undefined;
    }
  }
  if (open !== undefined && open < durationSeconds)
    spans.push({ start: open, end: durationSeconds });
  return spans;
}

export function keepSpans(
  silences: readonly Span[],
  durationSeconds: number,
  paddingSeconds = 0.12,
  minimumSeconds = 0.3,
): Span[] {
  const keep: Span[] = [];
  let cursor = 0;
  for (const silence of silences) {
    const end = Math.min(durationSeconds, silence.start + paddingSeconds);
    if (end - cursor >= minimumSeconds) keep.push({ start: cursor, end });
    cursor = Math.max(cursor, silence.end - paddingSeconds);
  }
  if (durationSeconds - cursor >= minimumSeconds)
    keep.push({ start: cursor, end: durationSeconds });
  return keep;
}

export const loudnessTarget = 'I=-14:TP=-1.5:LRA=11';

export interface Loudness {
  measuredI: string;
  measuredTP: string;
  measuredLRA: string;
  measuredThresh: string;
  offset: string;
}

export function measureFilter(keep: readonly Span[]): string {
  const lines = keep.map(
    (span, index) =>
      `[0:a]atrim=start=${span.start.toFixed(3)}:end=${span.end.toFixed(3)},asetpts=PTS-STARTPTS[a${index}]`,
  );
  lines.push(
    `${keep.map((_, index) => `[a${index}]`).join('')}concat=n=${keep.length}:v=0:a=1,loudnorm=${loudnessTarget}:print_format=json[m]`,
  );
  return lines.join(';\n');
}

export function parseLoudness(log: string): Loudness | undefined {
  const block = /\{[^{}]*"input_i"[^{}]*\}/.exec(log)?.[0];
  if (!block) return undefined;
  const json = JSON.parse(block) as Record<string, string>;
  const values = [
    json.input_i,
    json.input_tp,
    json.input_lra,
    json.input_thresh,
    json.target_offset,
  ];
  if (values.some((value) => !Number.isFinite(Number(value)))) return undefined;
  return {
    measuredI: json.input_i!,
    measuredTP: json.input_tp!,
    measuredLRA: json.input_lra!,
    measuredThresh: json.input_thresh!,
    offset: json.target_offset!,
  };
}

export const loudnormFilter = (measured?: Loudness): string =>
  measured
    ? `loudnorm=${loudnessTarget}:measured_I=${measured.measuredI}:measured_TP=${measured.measuredTP}:measured_LRA=${measured.measuredLRA}:measured_thresh=${measured.measuredThresh}:offset=${measured.offset}:linear=true`
    : `loudnorm=${loudnessTarget}`;

export function cutFilter(
  keep: readonly Span[],
  hasAudio: boolean,
  tail = '',
  loudness = loudnormFilter(),
): string {
  const lines = keep.flatMap((span, index) => [
    `[0:v]trim=start=${span.start.toFixed(3)}:end=${span.end.toFixed(3)},setpts=PTS-STARTPTS[v${index}]`,
    ...(hasAudio
      ? [
          `[0:a]atrim=start=${span.start.toFixed(3)}:end=${span.end.toFixed(3)},asetpts=PTS-STARTPTS[a${index}]`,
        ]
      : []),
  ]);
  const inputs = keep.map((_, index) => `[v${index}]${hasAudio ? `[a${index}]` : ''}`).join('');
  lines.push(
    `${inputs}concat=n=${keep.length}:v=1:a=${hasAudio ? 1 : 0}[cv]${hasAudio ? '[ca]' : ''}`,
  );
  lines.push(`[cv]${tail || 'null'}[vout]`);
  if (hasAudio) lines.push(`[ca]${loudness}[aout]`);
  return lines.join(';\n');
}

export const verticalFilter = (width: number, height: number): string => {
  const target = 9 / 16;
  const cropWidth = Math.floor((height * target) / 2) * 2;
  return width / height > target
    ? `crop=${cropWidth}:${height},scale=1080:1920,setsar=1`
    : 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1';
};
