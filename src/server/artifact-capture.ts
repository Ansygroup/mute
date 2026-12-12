// What counts as a deliverable the user should find later. The delivery path already limits what can be published to the conversation workspace, so this only decides which of those files are the answer the agent handed over and which are its own working noise.
export const captureLimit = 20;

const noiseDirectories = new Set([
  '.cache',
  '.git',
  'logs',
  'node_modules',
  'temp',
  'tmp',
  '__pycache__',
  'dist',
  'build',
]);

const intermediateExtensions = new Set([
  '.log',
  '.tmp',
  '.temp',
  '.bak',
  '.swp',
  '.lock',
  '.pid',
  '.map',
  '.tsbuildinfo',
]);

export interface CaptureCandidate {
  name: string;
  source?: string;
  path?: string;
  mimeType?: string;
}

export type CaptureDecision = { captured: true } | { captured: false; reason: string };

export function captureDecision(candidate: CaptureCandidate): CaptureDecision {
  if (candidate.source === 'browser_screenshot') return { captured: false, reason: 'screenshot' };
  const path = (candidate.path ?? candidate.name).replaceAll('\\', '/').toLowerCase();
  const segments = path.split('/').filter(Boolean);
  const directory = segments.find((segment) => noiseDirectories.has(segment));
  if (directory) return { captured: false, reason: `temporary path: ${directory}` };
  if (segments.some((segment) => segment.startsWith('.')))
    return { captured: false, reason: 'hidden path' };
  const extension = path.slice(path.lastIndexOf('.'));
  if (intermediateExtensions.has(extension))
    return { captured: false, reason: `intermediate file: ${extension}` };
  return { captured: true };
}

// One counter per turn, so a task that produces hundreds of files cannot fill the user's list.
export function createCaptureBudget(limit = captureLimit) {
  let captured = 0;
  return {
    take(): CaptureDecision {
      if (captured >= limit) return { captured: false, reason: `over ${limit} files in one task` };
      captured += 1;
      return { captured: true };
    },
    get used() {
      return captured;
    },
  };
}
