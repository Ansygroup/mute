// Podcast episodes: script planning, timing estimate, chapters, and a
// publish gate. Pure logic, no synthesis and no publishing. AI disclosure
// is mandatory and publishing always needs an explicit owner decision.

export interface PodcastSegment {
  speaker: string;
  text: string;
}

export interface PlannedSegment extends PodcastSegment {
  startSeconds: number;
  estSeconds: number;
}

const WORDS_PER_MINUTE = 150;

export function estimateSeconds(text: string, wordsPerMinute = WORDS_PER_MINUTE): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.round((words / wordsPerMinute) * 60);
}

export function planEpisode(segments: PodcastSegment[]): {
  segments: PlannedSegment[];
  totalSeconds: number;
  chapters: { title: string; atSeconds: number }[];
} {
  if (segments.length === 0) throw new Error('episode needs at least one segment');
  let cursor = 0;
  const planned = segments.map((s) => {
    if (!s.speaker.trim()) throw new Error('segment speaker is required');
    if (!s.text.trim()) throw new Error('segment text is required');
    const est = estimateSeconds(s.text);
    const out = { ...s, startSeconds: cursor, estSeconds: est };
    cursor += est;
    return out;
  });
  const chapters = planned
    .filter((s) => s.text.startsWith('## '))
    .map((s) => ({ title: s.text.slice(3).trim(), atSeconds: s.startSeconds }));
  return { segments: planned, totalSeconds: cursor, chapters };
}

export interface EpisodeQa {
  loudnessLufs: number | null;
  longestSilenceSeconds: number | null;
  fileEvidence: string | null;
}

export function qaEpisode(qa: EpisodeQa): { pass: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!qa.fileEvidence?.trim()) problems.push('no rendered-file evidence');
  if (qa.loudnessLufs === null) problems.push('loudness unmeasured');
  else if (qa.loudnessLufs < -18 || qa.loudnessLufs > -14) problems.push(`loudness ${qa.loudnessLufs} LUFS outside -18..-14`);
  if (qa.longestSilenceSeconds === null) problems.push('silence unmeasured');
  else if (qa.longestSilenceSeconds > 1.5) problems.push(`silence ${qa.longestSilenceSeconds}s over 1.5s`);
  return { pass: problems.length === 0, problems };
}

export function publishDecision(input: {
  qa: EpisodeQa;
  aiDisclosure: boolean;
  ownerApproved: boolean;
}): { publish: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const qa = qaEpisode(input.qa);
  if (!qa.pass) reasons.push(...qa.problems);
  if (!input.aiDisclosure) reasons.push('AI disclosure missing');
  if (!input.ownerApproved) reasons.push('owner approval missing (never auto-publish)');
  return { publish: reasons.length === 0, reasons };
}
