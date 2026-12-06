// The planning half of the film studio: a script becomes scenes, frames, subtitle cues and exports.
// Nothing here renders video and nothing calls a video provider.
// Every provider quota is unverified until the owner measures it, and a paid provider is refused.

export interface Scene {
  id: string;
  narration: string;
  seconds: number;
  shot?: string;
}

export interface ScenePlan {
  id: string;
  shot: string;
  narration: string;
  startSeconds: number;
  endSeconds: number;
  frames: number;
}

export interface SubtitleCue {
  index: number;
  sceneId: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface ExportFile {
  name: string;
  kind: 'video' | 'subtitles' | 'poster';
  note: string;
}

export interface VideoProvider {
  name: string;
  free: boolean;
  keyRequired: boolean;
  quota: string;
  source: string;
}

export interface FilmPlan {
  title: string;
  ratio: string;
  fps: number;
  durationSeconds: number;
  totalFrames: number;
  scenes: ScenePlan[];
  cues: SubtitleCue[];
  provider: VideoProvider | null;
  exports: ExportFile[];
  rendered: false;
}

export const RATIOS = ['16:9', '9:16', '1:1', '4:5'] as const;

const MIN_CUE_MS = 700;

function checkRatio(ratio: string): void {
  if (!(RATIOS as readonly string[]).includes(ratio))
    throw new Error('The ratio must be one of 16:9, 9:16, 1:1 or 4:5.');
}

function checkFps(fps: number): void {
  if (!Number.isInteger(fps) || fps < 1 || fps > 60)
    throw new Error('The frame rate must be a whole number between 1 and 60.');
}

function checkScenes(scenes: readonly Scene[]): void {
  if (!scenes.length) throw new Error('A script needs at least one scene.');
  for (const scene of scenes) {
    if (!scene.id.trim()) throw new Error('Every scene needs an id.');
    if (!(scene.seconds > 0)) throw new Error('Each scene needs a positive length in seconds.');
    if (!scene.narration.trim()) throw new Error('Each scene needs narration.');
  }
}

export function planScenes(options: { scenes: readonly Scene[]; fps: number }): ScenePlan[] {
  const { scenes, fps } = options;
  checkScenes(scenes);
  checkFps(fps);
  const plans: ScenePlan[] = [];
  let cursor = 0;
  for (const scene of scenes) {
    const frames = Math.round(scene.seconds * fps);
    plans.push({
      id: scene.id,
      shot: scene.shot?.trim() || 'unassigned',
      narration: scene.narration,
      startSeconds: Math.round(cursor * 1000) / 1000,
      endSeconds: Math.round((cursor + scene.seconds) * 1000) / 1000,
      frames,
    });
    cursor += scene.seconds;
  }
  return plans;
}

function chunkNarration(narration: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const word of narration.trim().split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) current = next;
    else {
      if (current) chunks.push(current);
      current = word;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function subtitleCues(options: {
  scenes: readonly Scene[];
  maxChars?: number;
  minCueMs?: number;
}): SubtitleCue[] {
  const { scenes } = options;
  const maxChars = options.maxChars ?? 84;
  const minCueMs = options.minCueMs ?? MIN_CUE_MS;
  checkScenes(scenes);
  if (!Number.isInteger(maxChars) || maxChars < 20 || maxChars > 200)
    throw new Error('A subtitle line must be between 20 and 200 characters.');
  const cues: SubtitleCue[] = [];
  let cursorMs = 0;
  for (const scene of scenes) {
    const chunks = chunkNarration(scene.narration, maxChars);
    const totalChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const sceneMs = Math.round(scene.seconds * 1000);
    let offsetMs = 0;
    chunks.forEach((chunk, position) => {
      const share = totalChars ? chunk.length / totalChars : 1 / chunks.length;
      const isLast = position === chunks.length - 1;
      const lengthMs = isLast
        ? sceneMs - offsetMs
        : Math.max(minCueMs, Math.round(sceneMs * share));
      if (lengthMs < minCueMs)
        throw new Error(
          `Scene ${scene.id} has more narration than ${scene.seconds}s allows: a cue would run under ${minCueMs} ms.`,
        );
      const startMs = cursorMs + offsetMs;
      cues.push({
        index: cues.length + 1,
        sceneId: scene.id,
        startMs,
        endMs: startMs + lengthMs,
        text: chunk,
      });
      offsetMs += lengthMs;
    });
    cursorMs += sceneMs;
  }
  return cues;
}

export function pickVideoProvider(options: {
  providers: readonly VideoProvider[];
  keyAvailable: (provider: VideoProvider) => boolean;
}): VideoProvider {
  const { providers, keyAvailable } = options;
  if (!providers.length) throw new Error('No video provider is configured.');
  for (const provider of providers) {
    if (!provider.free) continue;
    if (!provider.source.trim())
      throw new Error(
        `A free provider needs the page that documents its free tier: ${provider.name}.`,
      );
    if (!keyAvailable(provider)) continue;
    return provider;
  }
  throw new Error('No free video provider with an available key, so nothing is generated.');
}

export function toSrt(cues: readonly SubtitleCue[]): string {
  const stamp = (ms: number): string => {
    const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.floor((ms % 3_600_000) / 60_000);
    const seconds = Math.floor((ms % 60_000) / 1000);
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(ms % 1000, 3)}`;
  };
  return cues
    .map((cue) => `${cue.index}\n${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\n${cue.text}`)
    .join('\n\n');
}

export function exportPlan(options: {
  title: string;
  ratio: string;
  scenes: readonly Scene[];
  fps: number;
  subtitles?: boolean;
}): ExportFile[] {
  const { title, ratio, scenes, fps } = options;
  const withSubtitles = options.subtitles ?? true;
  checkScenes(scenes);
  checkFps(fps);
  checkRatio(ratio);
  const slug =
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'film';
  const files: ExportFile[] = [
    {
      name: `${slug}.mp4`,
      kind: 'video',
      note: `Frames assembled at ${fps} fps in ${ratio}; not rendered by this capability.`,
    },
  ];
  if (withSubtitles)
    files.push({
      name: `${slug}.srt`,
      kind: 'subtitles',
      note: 'Cues from the narration, one line per cue.',
    });
  files.push({
    name: `${slug}-poster.png`,
    kind: 'poster',
    note: 'First frame of the first scene.',
  });
  return files;
}

export function planFilm(options: {
  title: string;
  ratio: string;
  fps: number;
  scenes: readonly Scene[];
  providers: readonly VideoProvider[];
  keyAvailable: (provider: VideoProvider) => boolean;
  subtitles?: boolean;
}): FilmPlan {
  const { title, ratio, fps, scenes, providers, keyAvailable } = options;
  const planned = planScenes({ scenes, fps });
  const cues = subtitleCues({ scenes });
  const exports = exportPlan({ title, ratio, scenes, fps, subtitles: options.subtitles });
  const provider = providers.length ? pickVideoProvider({ providers, keyAvailable }) : null;
  const durationSeconds = planned.reduce(
    (sum, scene) => sum + (scene.endSeconds - scene.startSeconds),
    0,
  );
  return {
    title: title.trim(),
    ratio,
    fps,
    durationSeconds: Math.round(durationSeconds * 1000) / 1000,
    totalFrames: planned.reduce((sum, scene) => sum + scene.frames, 0),
    scenes: planned,
    cues,
    provider,
    exports,
    rendered: false,
  };
}
