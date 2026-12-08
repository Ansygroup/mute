import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { logFailure } from './failure-log.ts';
import { dataRoot } from './config.ts';
import { defaultTierRules, parseTierRules, type TierRules } from '../shared/task-tier-rules.ts';

/**
 * The task tier rules the owner can edit without a release. The file is read on the
 * first turn and again whenever it changes; a file that will not parse keeps the last
 * good rules and is logged, because a turn must not fail over a typo in a rules file.
 */
export function tierRulesPath() {
  return join(dataRoot, 'task-tiers.json');
}

let cached: { modified: number; document: TierRules } | undefined;

export function tierRules(): TierRules {
  const path = tierRulesPath();
  let modified: number;
  try {
    modified = statSync(path).mtimeMs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return cached?.document ?? defaultTierRules;
    throw error;
  }
  if (cached?.modified === modified) return cached.document;
  try {
    const document = parseTierRules(JSON.parse(readFileSync(path, 'utf8')), path);
    cached = { modified, document };
    return document;
  } catch (error) {
    logFailure('tier_rules_invalid', error, { path });
    return cached?.document ?? defaultTierRules;
  }
}

/** Reads the rules once at startup so a broken file is loud in the log, not on the first turn. */
export function initializeTierRules() {
  return tierRules();
}
