/**
 * Which prompt profile a turn is answered under.
 *
 * Measured 2026-12-08 on the free tier: a 135-character message assembled a 29,260 character
 * request against a 16,000 cap, and trimming every droppable tool and three messages still
 * left 22,591. The fixed parts are 13,955 of the cap, so the free tier cannot carry a
 * conversation under the full profile at all. `lite` is that profile made small: a short
 * system prompt and tool search as the only declared tool.
 *
 * The keyed path keeps the full profile. It has room and its quality depends on that context.
 */
import { isFreeTierProvider } from './free-tier.ts';

export type TierProfile = 'full' | 'lite';

/**
 * The profile for this turn. `NOD_TIER_PROFILE` forces one for measuring only; it is read
 * here so a local run can measure the lite profile without a free-tier connection.
 */
export function tierProfileFor(
  provider: string | undefined,
  override: string | undefined = process.env.NOD_TIER_PROFILE,
): TierProfile {
  if (override === 'lite') return 'lite';
  if (override === 'full') return 'full';
  return provider && isFreeTierProvider(provider) ? 'lite' : 'full';
}
