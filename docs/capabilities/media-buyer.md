# Media buyer

Planning an ad campaign inside Mute: which placements a creative must fit, how many variants to
test, how a budget splits across days, and what the numbers would be at stated assumptions.

Nothing here places an ad. There is no ad account, no spend and no call to any ad platform. A paid
campaign needs the owner's explicit approval, and this capability stops at the plan he approves.

## Inputs

- A budget in dollars, a number of days, and three assumptions: cost per thousand impressions, cost
  per click, cost per action. Each assumption carries the source it came from.
- Creative angles, hooks and ratios, plus a cap on how many variants to produce.
- A platform name to filter the placement table.

## Outputs

- A budget plan: the daily figure, estimated impressions, clicks and conversions, every number
  marked `estimated: true`, with the assumptions echoed back.
- Creative variants, each with an id, an angle, a hook and a ratio, cut at the cap.
- A/B rounds: the variants in each round, the metric, and how many days the round gets.
- Placements: width, height, maximum file size and the vendor page each verified entry came from.

## Rules

- A plan with no source for its assumptions is refused. A cost estimate without a source is a
  guess, and a guess is not allowed to look like market data.
- Every number the plan computes is marked estimated; nothing in this capability is measured
  performance.
- Variants are cut at the cap in angle, then hook, then ratio order, so the same input always gives
  the same list.
- The A/B schedule halves the field each round, and the days always add up to the total given.
- A placement is quoted with pixels only when its vendor page was read. The page is named in the
  entry.

## Rejections

- `A budget above zero is required.`
- `The number of days must be a whole number.`
- `The cpmUsd assumption must be above zero.` (also `cpcUsd`, `cpaUsd`)
- `Every estimate needs a source, so the plan can say where the number came from.`
- `At least one angle, one hook and one ratio are required.`
- `At least two variants are required to test anything.`
- `An A/B schedule needs at least two variants.`
- `A test needs at least two days.`

## Measurement

Before: no media-buyer code. After: 5 tests in `tests/media-buyer.test.ts`. They pin a $300 budget
over 10 days at $10 CPM, $1.50 CPC and $15 CPA to 30,000 impressions, 200 clicks and 20 conversions
with `dailyUsd` 30; the six refusal cases above; 6 variants from 2 angles × 2 hooks × 2 ratios with
ids v1 to v6; a 4-variant, 8-day schedule as two rounds of 4 and 2 days; and the placement rule.

Placements verified against the vendor's own page:

| Platform               | Placement               | Pixels              | Max file | Source                                                                          |
| ---------------------- | ----------------------- | ------------------- | -------- | ------------------------------------------------------------------------------- |
| Google Display Network | inline rectangle        | 300 × 250           | 150 KB   | [Google Ads Help 1722096](https://support.google.com/google-ads/answer/1722096) |
| Google Display Network | large rectangle         | 336 × 280           | 150 KB   | same                                                                            |
| Google Display Network | leaderboard             | 728 × 90            | 150 KB   | same                                                                            |
| Google Display Network | large leaderboard       | 970 × 90            | 150 KB   | same                                                                            |
| Google Display Network | billboard               | 970 × 250           | 150 KB   | same                                                                            |
| Google Display Network | half-page ad            | 300 × 600           | 150 KB   | same                                                                            |
| Google Display Network | skyscraper              | 120 × 600           | 150 KB   | same                                                                            |
| Google Display Network | wide skyscraper         | 160 × 600           | 150 KB   | same                                                                            |
| Google Display Network | mobile banner           | 320 × 50            | 150 KB   | same                                                                            |
| Google Display Network | large mobile banner     | 320 × 100           | 150 KB   | same                                                                            |
| LinkedIn               | single image, landscape | 1200 × 628 (1.91:1) | 5 MB     | [LinkedIn Help a426534](https://www.linkedin.com/help/lms/answer/a426534)       |
| LinkedIn               | single image, square    | 1200 × 1200         | 5 MB     | same                                                                            |

Google's page also states the image formats (GIF, JPG, PNG), a 30-second limit on animated ads and
a GIF frame rate slower than 5 FPS. YouTube's video lengths come from
[Google Ads Help 2375464](https://support.google.com/google-ads/answer/2375464): no maximum for
skippable in-stream (under 3 minutes recommended), bumper ads 6 seconds (5 minimum), non-skippable
60 seconds or less.

Not verified, and listed with no size at all: Meta, TikTok and X. Meta's Ads Guide sits on
facebook.com, which is off limits from the cloud browser because operating it puts the owner's
personal account at risk, so its numbers stay unquoted until they come from a source we can read or
the owner confirms them himself. TikTok's and X's specification pages did not load.
