// The planning half of the media buyer: sizes, creative variants, a budget split, an A/B schedule.
// No market number is invented here.
// Cost per thousand impressions, per click and per action arrive as assumptions from the caller.
// They are echoed back marked estimated, so a plan never looks like measured performance.

export interface Placement {
  platform: string;
  placement: string;
  width: number;
  height: number;
  ratio: string;
  maxFileMb: number;
}

export interface BudgetAssumptions {
  cpmUsd: number;
  cpcUsd: number;
  cpaUsd: number;
  source: string;
}

export interface BudgetPlan {
  totalUsd: number;
  days: number;
  dailyUsd: number;
  estimated: true;
  assumptions: BudgetAssumptions;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface CreativeVariant {
  id: string;
  angle: string;
  hook: string;
  ratio: string;
}

export interface AbRound {
  round: number;
  variants: string[];
  metric: string;
  days: number;
}

export function splitBudget(options: {
  totalUsd: number;
  days: number;
  assumptions: BudgetAssumptions;
}): BudgetPlan {
  const { totalUsd, days, assumptions } = options;
  if (!(totalUsd > 0)) throw new Error('A budget above zero is required.');
  if (!Number.isInteger(days) || days < 1)
    throw new Error('The number of days must be a whole number.');
  for (const key of ['cpmUsd', 'cpcUsd', 'cpaUsd'] as const)
    if (!(assumptions[key] > 0)) throw new Error(`The ${key} assumption must be above zero.`);
  if (!assumptions.source.trim())
    throw new Error(
      'Every estimate needs a source, so the plan can say where the number came from.',
    );
  const dailyUsd = Math.round((totalUsd / days) * 100) / 100;
  return {
    totalUsd,
    days,
    dailyUsd,
    estimated: true,
    assumptions,
    impressions: Math.round((totalUsd / assumptions.cpmUsd) * 1000),
    clicks: Math.round(totalUsd / assumptions.cpcUsd),
    conversions: Math.round(totalUsd / assumptions.cpaUsd),
  };
}

export function creativeVariants(options: {
  angles: readonly string[];
  hooks: readonly string[];
  ratios: readonly string[];
  limit: number;
}): CreativeVariant[] {
  const { angles, hooks, ratios, limit } = options;
  if (!angles.length || !hooks.length || !ratios.length)
    throw new Error('At least one angle, one hook and one ratio are required.');
  if (!Number.isInteger(limit) || limit < 2)
    throw new Error('At least two variants are required to test anything.');
  const variants: CreativeVariant[] = [];
  for (const angle of angles)
    for (const hook of hooks)
      for (const ratio of ratios) {
        if (variants.length >= limit) return variants;
        variants.push({ id: `v${variants.length + 1}`, angle, hook, ratio });
      }
  return variants;
}

export function abSchedule(options: {
  variants: readonly CreativeVariant[];
  days: number;
  metric?: string;
}): AbRound[] {
  const { variants, days } = options;
  const metric = options.metric ?? 'cost per action';
  if (variants.length < 2) throw new Error('An A/B schedule needs at least two variants.');
  if (!Number.isInteger(days) || days < 2) throw new Error('A test needs at least two days.');
  let field = variants.map((variant) => variant.id);
  const rounds = Math.ceil(Math.log2(field.length));
  const perRound = Math.floor(days / rounds);
  const extra = days - perRound * rounds;
  const schedule: AbRound[] = [];
  let round = 1;
  while (field.length > 1) {
    schedule.push({
      round,
      variants: [...field],
      metric,
      days: perRound + (round === 1 ? extra : 0),
    });
    field = field.slice(0, Math.ceil(field.length / 2));
    round += 1;
  }
  return schedule;
}
