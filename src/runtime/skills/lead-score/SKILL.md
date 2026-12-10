---
name: lead-score
description: Lead Opportunity Score (0-100) for prospect businesses with classification (80+ priority, 60-79 qualified, 40-59 nurture, below 40 low). Scoring model from the owner's NEXORA spec; outreach idea inspired by sellbird (AGPL-3.0, ideas only, no code copied).
---

# lead-score

Lead Opportunity Score (0-100) for prospect businesses with classification (80+ priority, 60-79 qualified, 40-59 nurture, below 40 low). Scoring model from the owner's NEXORA spec; outreach idea inspired by sellbird (AGPL-3.0, ideas only, no code copied).

## Usage

- `node /opt/mute/scripts/lead-score.mjs score --outdated 1 --mobile 0.5 --seo 1 --services 1 --conversion 0.8 --contact 1 [--json]`
- Factors (0..1 each) with weights: outdated site 20, poor mobile 15, weak SEO 20, profitable services 15, no site/weak conversion 20, contact info 10.
- The score ranks prospects only; website weakness does not prove willingness to buy. Owner approval required before any outreach.
