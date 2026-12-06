export type QcStatus = 'pass' | 'fail' | 'skipped';

export interface QcCheck {
  name: string;
  status: QcStatus;
  detail: string;
}

export type CaptionOutcome =
  | { state: 'rendered'; cues: number }
  | { state: 'not_requested' }
  | { state: 'not_configured'; detail: string }
  | { state: 'failed'; detail: string };

export interface QcInput {
  decodeErrors: string;
  filterLog: string;
  captions: CaptionOutcome;
  captionsRequested: boolean;
  durationSeconds: number;
  hasAudio: boolean;
}

export const loudnessWindow = { targetLufs: -14, minLufs: -16, maxLufs: -12, maxTruePeakDb: -1 };

const numbers = (log: string, pattern: RegExp): number[] =>
  [...log.matchAll(pattern)].map((match) => Number(match[1])).filter(Number.isFinite);

export function integratedLoudness(log: string): { lufs: number; truePeak: number } | undefined {
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const lufs = numbers(summary, /\bI:\s+(-?[\d.]+)\s+LUFS/g)[0];
  const peak = numbers(summary, /\bPeak:\s+(-?[\d.]+)\s+dBFS/g)[0];
  return lufs === undefined || peak === undefined ? undefined : { lufs, truePeak: peak };
}

export function buildQcReport(input: QcInput): { passed: boolean; checks: QcCheck[] } {
  const checks: QcCheck[] = [];
  const decode = input.decodeErrors.trim();
  checks.push({
    name: 'decode',
    status: decode ? 'fail' : 'pass',
    detail: decode ? decode.split('\n')[0]!.slice(0, 200) : 'no decode errors',
  });

  const black = numbers(input.filterLog, /black_start:([\d.]+)/g);
  checks.push({
    name: 'black_frames',
    status: black.length ? 'fail' : 'pass',
    detail: black.length ? `black from ${black.map((time) => `${time}s`).join(', ')}` : 'none',
  });

  const frozen = numbers(input.filterLog, /freeze_start:\s*([\d.]+)/g);
  checks.push({
    name: 'frozen_frames',
    status: frozen.length ? 'fail' : 'pass',
    detail: frozen.length ? `frozen from ${frozen.map((time) => `${time}s`).join(', ')}` : 'none',
  });

  if (!input.hasAudio) {
    checks.push({ name: 'audio_level', status: 'skipped', detail: 'no audio stream' });
  } else {
    const level = integratedLoudness(input.filterLog);
    if (!level) {
      checks.push({ name: 'audio_level', status: 'fail', detail: 'loudness not measured' });
    } else {
      const bad =
        level.lufs < loudnessWindow.minLufs ||
        level.lufs > loudnessWindow.maxLufs ||
        level.truePeak > loudnessWindow.maxTruePeakDb;
      checks.push({
        name: 'audio_level',
        status: bad ? 'fail' : 'pass',
        detail: `${level.lufs} LUFS, true peak ${level.truePeak} dBFS`,
      });
    }
  }

  checks.push({
    name: 'duration',
    status: input.durationSeconds > 0 ? 'pass' : 'fail',
    detail: `${input.durationSeconds}s`,
  });

  const captions = input.captions;
  if (captions.state === 'rendered') {
    checks.push({
      name: 'captions',
      status: captions.cues > 0 ? 'pass' : 'fail',
      detail: captions.cues > 0 ? `${captions.cues} cues` : 'transcription returned no words',
    });
  } else if (captions.state === 'not_requested') {
    checks.push({ name: 'captions', status: 'skipped', detail: 'not requested' });
  } else {
    checks.push({
      name: 'captions',
      status: input.captionsRequested ? 'fail' : 'skipped',
      detail:
        captions.state === 'not_configured'
          ? `captions_skipped_not_configured: ${captions.detail}`
          : `captions_failed: ${captions.detail}`,
    });
  }

  return { passed: checks.every((check) => check.status !== 'fail'), checks };
}
