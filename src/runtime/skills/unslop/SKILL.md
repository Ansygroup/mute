---
name: unslop
description: 'Turn AI-looking, vibecoded UI into a designed interface with its own character. Audit the slop signs, write a five-line direction from the product itself, then fix spacing, color, icons, copy, type, layout, details, visuals and motion in that order and check the result. Use when asked to unslop, polish, clean up or redesign a screen, or when a UI shows the usual tells: hue gradients, glows, gradient text, emoji labels, sparkle badges, uppercase tracked labels, pulsing elements or uneven spacing.'
---

# unslop

Adapted from "unslop" by Damir Sokolovsky (@heydamir), https://github.com/heydamir/unslop, licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changes: condensed into one file for Mute; the story video and snapshot scripts were left out. Keep this credit in any copy or adaptation.

Unslopping fixes the craft and keeps the product. Features, content and the order of sections stay; every size, color, word and image becomes deliberate. Keep the chrome quiet and put the richness into one or two moments of real content. A clean screen that could belong to any product is not done: each run ends with a screen only this product could have.

## Run it

1. Look at the screen. Find the files that render it and take a screenshot when you can, so you judge what people see, not only the code. With only a screenshot, rebuild the screen as one static HTML file first and treat it as the original.
2. Audit. Go through the signs below and list every one you find, one line each with where it lives. For Arabic, Persian, Urdu or Hebrew screens, apply the right-to-left rules first; they win where they differ.
3. Decide how much to change.
   - Heavy slop (many signs across color, type, icons and copy): run the full process.
   - Light slop (mostly designed, a few signs): polish mode. Fix only what the audit found, take the direction from the existing brand, keep palette, type, layout and visual. Bigger ideas go into the report as suggestions.
   - No slop: say so, suggest two or three small refinements with exact values, apply them only if the user agrees. Never change a good screen just to make it different.
4. Set the direction and stop. Write the five lines below, show the audit and direction to the user and wait before editing. Skip the wait only when the user already said to just do it.
5. Fix in nine passes, in order, each across the whole screen before the next.
6. Check against the checklist, render again (at most three renders per run) and compare with the audit. Fix anything still on the list.
7. Report the direction, a few lines per pass about what changed, and any image prompt you wrote.

## Signs of slop

- Surfaces and color: purple-to-blue or violet-to-pink gradients; gradient text; colored glows and glowing pills; radial washes or blurred blobs; neon borders; many near-identical tints for text; everything highlighted; glass cards with colored shadows.
- Type: headings at 800 or 900; uppercase labels with wide tracking; too many sizes and weights; numbers in mixed formats; negative tracking on small text; italic for emphasis.
- Icons: emoji as nav icons, decoration, status or inside counts; icons in many sizes and colors; icons off the column; a sparkle for anything AI.
- Spacing: arbitrary values like `mt-[13px]`; rows with different heights or gaps; groups closer to neighbours than to their own items; uneven padding in sibling cards; unbalanced section rhythm.
- Copy: greeting headlines; exclamation marks; changes without a reference; wordy placeholders like `Search anything...`; hype words; trailing periods on labels and buttons; fake-looking data like `$123,456` or `[X]`.
- Components: glowing pills for counts, plans or status; `PRO`, `New` and `Beta` badges everywhere; everything a full pill; rainbow, glowing or pill-shaped chart bars; every chart in shades of the accent; sparklines on every stat card; equal cards with the same chart; gradient or glossy logo marks.
- Landing heroes: a pill badge above the headline; a headline that fits any product; shimmer on the headline; blobs and glowing lines behind the hero; everything stacked and centered; three or more buttons; unsourced social proof; parallax; feature cards with an emoji and a vague line.
- Visuals: glossy 3D blobs, orbs or nebulas; robots, glowing brains or circuit lines for AI; text baked into images; images that do not blend into the page; a visual on every section.
- Motion: `animate-pulse` or `animate-ping` on things that are not live; `transition-all` and `hover:scale` on cards; bouncy springs; everything flying in on load; animating width, height, top or left.
- Template look after cleanup: pure grey page, default font and the old brand color on one button; a headline that fits another product; an empty-box hero; the same layout and palette for every product.

## Direction

Five short lines, derived from what the page says the product does and for whom, never from trends.

- Product: what it does and for whom, in one plain sentence.
- Character: two or three concrete words, like `calm, exact, a little warm`. Clean, modern, sleek, minimal and premium are not allowed.
- World: the place or material the product belongs to. It sets the neutral tint, the accent and the visual.
- Moments: one or two places that get rich color, material and detail, chosen from what the product shows.
- Signature: one small detail only this product would have, used consistently.

Keep a real brand (logo file, color, typeface) and build around it. Hue gradients, sparkles and glow are not brand unless the user says so.

## 1. Spacing

- Everything on a 4px grid. Scale: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128. A 2px nudge inside small controls is fine.
- Inside a control 4 to 12; related items 2 to 8; between groups 12 to 24; between sections 32 to 64, landing sections 80 to 128.
- Same thing, same size: one row height and gap per list, one padding per row of cards. Space inside a group is smaller than between groups.
- Rows 32 compact, 36 default, 40 to 44 touch. Navigation rows 32 to 36, gap 2 to 4, section labels 24 above and 8 below.
- Padding by density: compact panels around 16, cards 20 to 24, page edges 24 to 32. Icons, labels and numbers each sit in one aligned column.

## 2. Color

- One neutral ramp tinted toward the world. Apps and dashboards keep surfaces neutral (graphite or as grey); landing pages may tint further.
- Graphite dark: deepest #0f0f10, page #141415, card #19191b, raised #232325, text #ededed / #a1a1a6 / #85858b. Graphite light: page #fafafa, card #ffffff, raised #f4f4f5, text #171717 / #525252 / #737373. Hairlines are primary text at 6 to 10% opacity.
- Three text roles: primary, secondary, muted. Muted is for meta only and stays near 4.5:1.
- One accent in the chrome, used rarely: the primary action, the selection or the one key figure. Take it from the brand or the world; avoid the purple-to-blue family unless the brand is purple. Text on the accent reaches 4.5:1.
- Moments may carry rich color, as long as each color means something.
- Semantic colors carry meaning only: positive #4cc38a dark / #16a34a light, negative #e5484d dark / #dc2626 light.
- Remove hue gradients, gradient text, colored glows and shadows, washes and neon borders. A gradient is allowed only as a small tone shift inside one neutral.
- Depth on dark comes from surface steps and hairlines; on light, shadows like `0 1px 2px rgba(0,0,0,0.05)` and `0 8px 24px rgba(0,0,0,0.06)`.

## 3. Icons

- Every emoji used as an icon or decoration becomes a line icon from one set: the project's own, otherwise lucide.
- One size and stroke: 16 or 18px, stroke 1.5, in the secondary or muted text color, never their own colors.
- Same icon box width in every row, fixed 8 or 10 gap to the label. Drop icons that add nothing; categories that need color get a small status dot.

## 4. Copy

- Headlines say what the product does for whom, using facts already on the page. No invented facts.
- No exclamation marks, no greeting headlines; the title names the context, like the page name or period.
- Short labels: `Search`, not `Search anything...`. A change says what it compares to: `+12% vs last month`.
- No trailing periods on headlines, labels, buttons and captions; only multi-sentence paragraphs keep them.
- No hype words (supercharge, seamless, unlock, magic, revolutionize, game-changing) and no `AI-powered` on everything.
- Unverifiable claims become quiet and specific if the user confirms them, otherwise they are removed; list them in the report.
- Mock data looks plausible. Badges go unless the product needs them, then they are quiet text.

## 5. Type

- Choose type for the character. Keep the project's font when it is real brand. One interface family plus at most one partner (a mono for figures and meta, or a display face for large headlines only).
- Precise and technical: Geist, Inter, IBM Plex Sans. Warm and human: Instrument Sans, DM Sans, Figtree. Editorial: Newsreader, Instrument Serif or Fraunces for headlines. Playful: Space Grotesk, Bricolage Grotesque.
- Weights 400 and 500, 600 at most for rare emphasis. Hierarchy from size and color, not weight.
- Scale: meta 12/16; secondary 13 to 14/20; body 14 to 15/20 to 22; card figures 28 to 32, 500, tabular; page title 28 to 36; hero subhead 18 to 20/28 to 30; hero headline 56 to 72 desktop, 36 to 44 mobile.
- Sentence case everywhere. Letter spacing 0 under 16px; display from 40px may go to -0.02em, from 56px to -0.03em.
- Numbers use `tabular-nums` and one format across the screen. No italic for emphasis.

## 6. Layout

- Keep the sections and their order; inside a section, alignment and proportions may change.
- Apps keep real proportions: sidebar 240 to 280, fluid content capped around 1440 to 1600, header 56 to 64 tall. Never shrink an app into a narrow centered column.
- Landing heroes: a scene image edge to edge with the headline on its calm part, or an asymmetric split with the visual at least half the width. Stacked and centered only for a short hero with no visual. Long headlines align left.
- One primary action and at most one secondary. Navigation stays quiet: logo, existing links, one button, log in as a text link.
- Compose the first screen as a whole, with no dead empty band. On small screens stack in reading order, simplify dense previews, no text below 11px.

## 7. Details

- Nested radius: inner = outer minus padding, never below 4. Keycaps and tags 4 to 6, rows, inputs and buttons 8 to 10, cards 12 to 16, panels 14 to 20. Not everything is a pill; buttons share the control radius.
- Counts and meta become quiet text, often mono and muted. Keyboard shortcuts become small keycaps.
- Charts: muted grid, muted mono labels, one main chart clearly the biggest, others smaller and different in kind. One accent per chart on the thing that matters. Pick the type for the data: trend is a line, comparison is bars, share is one stacked bar or a list with bars, a goal is a progress bar.
- Stat cards are a label, a big figure and a change with its reference; no sparklines or mini bars. Vary card widths.
- Active state is a small surface step with a hairline highlight. Hover and focus states exist and stay in the palette, with a visible focus ring.
- Table row states read apart: header, value in use, selection and keyboard focus.
- The logo is the product name in the main family plus a simple flat mark. The signature detail appears where it belongs and nowhere else.

## 8. Visuals

- Remove decorative filler: blobs, orbs, nebulas, floating cubes, glowing grids, holographic brains and robots.
- Dashboards and app screens rarely need generated images; their moments come from the product: a careful chart, well-set figures, real content, a live status. Physical things the product deals with are usually better built in code.
- A landing hero gets a visual that shows something true: a scene from the world with calm space for text, or a product preview built in code with plausible data that shows what the copy already claims. The preview carries a moment, not just a plain card.
- Without an image tool, build what you can in code, write prompts for the rest and leave empty slots of the right size.

## 9. Motion

- Remove looping motion on things that are not live, shimmer, breathing glows, floating elements and parallax. Remove `transition-all`, bouncy springs and `hover:scale` on cards.
- Keep motion that explains: a hover is a quick color or surface change, a press scales to 0.97 to 0.98, a menu fades and rises 6 to 12px, a changed number tweens.
- Transition only color, background, border, opacity and transform, and name them. Never animate width, height, top, left, margins or large blurs.
- One easing curve, `cubic-bezier(0.22, 1, 0.36, 1)`. Durations: hover and toggles 120 to 180ms, menus 160 to 220ms, entrances 300 to 500ms, stagger 40 to 60ms for at most six items. At most one entrance on load.

## Right to left

Set `dir` and `lang` on the root and align to the start; use logical properties and mirror the layout; flip directional icons only; isolate mixed text with `bdi`; one digit system; zero letter spacing on Arabic; a family drawn for Arabic with real weights; line height 1.6 to 1.8 for body, 1.3 to 1.4 for headings; Arabic punctuation; plain text in a reading face for Quranic or other quoted text.

## Do not

- Do not rename the product. Keep a real logo; redraw a slop logo flat, never as a glossy ball, glow or gradient tile.
- Do not change what the product is: keep its features, content and section order unless asked.
- Do not replace removed decoration with new decoration, or swap one trend for another like glass, grain, noise, neon or bento grids.
- Do not invent features, claims or data.
- Do not fall back to the same look for every product; the direction decides.

## Checklist

- The direction is written and every pass follows it
- Every spacing value is on the 4px scale and equal things have equal sizes
- Icons, labels and numbers each sit in one aligned column
- One tinted neutral ramp, three text roles, one accent with enough contrast
- No hue gradients, gradient text, glows, colored shadows or color blobs
- No emoji left in the interface; one icon set at one size and stroke
- Type chosen for the character, weights 400 to 600, no uppercase tracked labels, no italic, no negative tracking on small text
- Right-to-left screens follow the rules above
- No exclamation marks, no trailing periods on short strings, no greeting headline, no unverified claims
- Numbers in one format with tabular figures; nested radii add up
- Table row states read apart; buttons share the control radius
- A hero has a real visual or a product preview with at least one moment, never filler or a labeled placeholder
- The first screen is composed as a whole with no dead empty band
- No looping or bouncy motion, one easing curve, no animated layout properties
- Template check: if another product's name fit the screen, push the direction harder in the copy, the visual and the signature
