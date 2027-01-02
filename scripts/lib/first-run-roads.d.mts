export interface WalkRoads {
  /** Whether the harness skips the key screens. */
  skip: boolean;
  /** What the harness says about it, or null when there is nothing to say. */
  line: string | null;
}

export function walkRoads(input: { configured: boolean; allowLocalRoad: boolean }): WalkRoads;

export function replyVerdict(input: {
  outcome: 'answered' | 'no reply' | 'could not answer' | 'provider busy';
  failOnBusyProvider?: boolean;
  allowNoAnswer?: boolean;
}): 'pass' | 'fail' | 'neutral';
