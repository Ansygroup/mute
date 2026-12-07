import type { OutputEvidence } from './output-rules.ts';

/*
 * A claim the agent made, with the evidence that stood behind it at the time.
 */
export interface Claim {
  text: string;
  evidence: OutputEvidence[];
}

/*
 * When a later result carries the same source and id as the evidence behind an earlier claim but a
 * different version, that claim is out of date. The correction sentence names what changed and
 * both versions, and the message that goes out has to carry it: a turn that quietly moves on is how
 * an owner ends up believing something that stopped being true.
 */
export function requiredCorrection(claims: Claim[], current: OutputEvidence[]): string | undefined {
  for (const claim of claims) {
    for (const was of claim.evidence) {
      const now = current.find((entry) => entry.source === was.source && entry.id === was.id);
      if (!now || now.version === was.version) continue;
      return `Correction: ${was.source} ${was.id} was ${was.version} and is now ${now.version}.`;
    }
  }
  return undefined;
}

/** True when the message already carries the correction it owes. */
export function carriesCorrection(text: string, correction: string | undefined): boolean {
  return correction === undefined || text.includes(correction);
}
