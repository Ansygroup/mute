# The design rules, and the check that reads them

He asked why the design rules keep getting forgotten (Telegram, 2 January 2027, 01:57). He was
right, and the reason was mechanical: the rules were written down in `docs/design-current.md` and
`docs/design-vs-app.md` and nothing read them. The "Add a note" dialog on the Memory page went to
the running app with a native `<select>`, a native date field showing mm/dd/yyyy, a plain grey card
that is not the room's surface and a heading flush against the top edge, and every check was green.

A rule in a document is a rule only while someone remembers it. This is the same rule, written as a
check that runs over every route and fails the build.

## Running it

```
node scripts/check-design-rules.mjs              # the gate: fails on anything the baseline does not allow
node scripts/check-design-rules.mjs --report     # every violation, grouped by route
node scripts/check-design-rules.mjs --rules      # this table, generated from the script
node scripts/check-design-rules.mjs --print-scale # what the design layer uses against what is allowed
node scripts/check-design-rules.mjs --write      # lower the baseline; it refuses to raise it
node scripts/check-design-rules.mjs --raise-baseline # raise it on purpose, with the reason in the PR
```

It runs in `pnpm run check:local` and in the `fast` job of `.github/workflows/check.yml`, which the
required `check` rollup needs. It needs no dependencies and no build: it reads the tree.

## The rules

Written from `--rules`, which prints this table out of the script, so the two cannot name different
rules: `tests/design-rules.test.ts` fails if a rule is enforced and not named here.

| Rule                   | What it refuses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where it comes from                                                                                                               | Checked             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `native-control`       | No control whose look is the browser’s. A `<select>`, and an `<input>` of type date, datetime-local, month, week, time or color. These draw their arrow, their calendar icon and their mm/dd/yyyy with no way to restyle them, which is exactly what he circled on the Memory page. A file input is not counted: it is hidden behind a button by definition and nobody ever sees it. Neither is the one `Select`/`DateField` primitive in `components/fields.tsx`: a styled wrapper is still a native control underneath, and that is the one place it belongs. | his messages of 2 January 2027 (Telegram 338643441, 338645642) and the approved design documents, which draw every control        | yes                 |
| `colour`               | No colour the design layer does not use. A colour literal in a stylesheet outside the design layer whose value is not one a token in `theme.css` or `src/web/design/` declares. A literal that is not a token value is a colour from the previous generation, however close it looks.                                                                                                                                                                                                                                                                           | `docs/design-current.md`, "The colours, and what each one means"                                                                  | yes                 |
| `spacing`              | No spacing value off the scale. A px value on a spacing property (margin, padding, gap, inset and their sides) that is not on the scale. The scale is the set of values the design layer used when this check landed, written out in `SCALE` so it moves deliberately and never by drift.                                                                                                                                                                                                                                                                       | the design layer’s own values. No document states a scale; the layer is the scale (an inference, and the only one in this list)   | yes                 |
| `glass`                | One glass surface, and it is `.glass`. A `backdrop-filter` outside the design layer: a surface drawing its own glass instead of wearing the one the layer defines.                                                                                                                                                                                                                                                                                                                                                                                              | `docs/design-current.md`, "One glass surface" (`room.css:161`)                                                                    | yes                 |
| `fixed`                | A page does not take the viewport. A `position: fixed` in a page’s own stylesheet on a selector that is not an overlay by name (toast, tooltip, menu, popover, drawer, dialog, overlay, sheet, hint). Overlays are components and may fix themselves; a page that fixes itself covers the room.                                                                                                                                                                                                                                                                 | `docs/design-current.md`, "A status card gets a gutter, not a page underneath it"                                                 | yes                 |
| `dialog-surface`       | A dialog body wears the layer’s glass, not a surface of its own. The background a dialog body declares must be `var(--glass-fill)`. A grey token is still a token, so the colour rule cannot see the wrong choice of surface; this tests the choice.                                                                                                                                                                                                                                                                                                            | his message of 2 January 2027 (Telegram 338643441) about the Add a note dialog, and `docs/design-current.md`, "One glass surface" | yes                 |
| `dialog-spacing`       | A dialog has space above its heading. A dialog body declares top padding, above zero and on the scale. A dialog that declares none fails: a missing padding is an absence, and an absence is the defect.                                                                                                                                                                                                                                                                                                                                                        | the same message: the heading sat flush against the dialog’s top edge                                                             | yes                 |
| `primary-is-navy`      | The primary action is navy and a button never takes the violet. Not checked here: it needs the computed style of a real button, not a stylesheet.                                                                                                                                                                                                                                                                                                                                                                                                               | `docs/design-current.md`, "The primary action is navy, and the violet is chrome"                                                  | no, it needs an eye |
| `affirmative-is-green` | Green is the affirmative and nothing else. Not checked here: whether a green control affirms something is a question about meaning.                                                                                                                                                                                                                                                                                                                                                                                                                             | `docs/design-current.md`, "A green action is the affirmative, and only the affirmative"                                           | no, it needs an eye |
| `status-in-words`      | A status is a quiet fill and the state in the text. Not checked here: it needs the rendered text beside the colour.                                                                                                                                                                                                                                                                                                                                                                                                                                             | `docs/design-current.md`, "A status is a quiet fill and the state in the text"                                                    | no, it needs an eye |
| `row-that-cannot-act`  | A row that cannot act says so. Not checked here: it needs the behaviour behind the row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `docs/design-current.md`, "The Settings panel"                                                                                    | no, it needs an eye |
| `composer-still`       | The composer must not move. Not checked here: it is a claim about layout across states, measured in a frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `docs/design-current.md`, "The room’s line about the model"                                                                       | no, it needs an eye |
| `failure-reads`        | A failure reads, it does not shout. Not checked here: it needs the words and the weight together.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `docs/design-current.md`, "A missing capability is a pill, not a card"                                                            | no, it needs an eye |
| `reduced-motion`       | Motion settles when the system asks it to. Not checked here: the guard is usually in the component, and a stylesheet with no media query can still settle because the animation reads the same preference in script.                                                                                                                                                                                                                                                                                                                                            | `docs/design-current.md`, "States"; `MuteGlyph`                                                                                   | no, it needs an eye |

## The rules that are not checked, and why that is written down

Six of the twelve rules need a person, a frame, or the behaviour behind the control: the primary is
navy, green means done, a status is carried by its words, a row that cannot act says so, the
composer does not move, and a failure reads rather than shouts. They are listed rather than dropped
because a list of what a check does _not_ cover is the difference between a gate and a guarantee.
`docs/design-vs-app.md` is where the ones that need a frame are settled, and it already says which
rows those are.

## How a violation is judged

Two checks compare against a vocabulary, and the vocabulary is chosen so it cannot drift under the
app:

- **Colours** are compared against the **token set**: the colour values declared on a custom
  property in `theme.css` and `src/web/design/`. Tokens only, not every literal the layer contains.
  The first draft of this check took every literal in the layer as the palette and it grew to 343
  entries, most of them gradient stops in the wallpaper, and moved whenever the room was repainted.
- **Spacing** is compared against the `--space-*` tokens in `theme.css`, which is where the scale
  lives: every pixel up to 24, then 32, 40 and 48. It used to be a list inside the script, which is
  backwards - a scale the checker owns is a scale nobody building a screen can use, and the two
  drift until a person notices. A tree with no `--space-*` tokens refuses to run rather than judging
  every value against an empty set.

Everything outside `theme.css` and `src/web/design/` is judged; the layer itself is the standard, so
it is not scanned.

## The ratchet

The old design is already in the tree, so a gate that is red on the day it lands is a gate that gets
switched off. Every violation that exists today is in `scripts/design-rules-baseline.json`, keyed by
file and declaration, and the count can only come down:

- a new violation fails the build and names its file, line and declaration;
- `--write` records a lower count and **refuses** to record a higher one;
- raising the ceiling is `--raise-baseline`, a different word on purpose, and belongs in the pull
  request with its reason.

`--report` prints the whole inventory grouped by route, whatever the baseline says. That report is
the answer to "how much old design is left", and it is the number to quote instead of an impression.

## The count on 2 January 2027

Against `design/consolidated@df1ab6f74`, sixteen routes: **71**, from
`node scripts/check-design-rules.mjs --json`. Its `total` and its `findings` agree on that number.
The per-route text report prints a finding once for each route it appears on, so its sections add up
to more; that is the same fact counted a second way, and the heading carries the distinct count.

| rule             | count  | what it is                                                                                                                                                         |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `native-control` | 0      | the select and the date field are gone on this branch, which is the complaint this lane began from                                                                 |
| `spacing`        | 35     | padding and margins off the layer's scale; `28px` on its own accounts for 26 findings                                                                              |
| `colour`         | 27     | fourteen are the onboarding sheets' own palette, which this branch carries no conversion for; the rest are the old settings page, `chat.css` and scattered singles |
| `glass`          | 7      | surfaces drawing their own backdrop-filter instead of wearing `.glass`                                                                                             |
| `fixed`          | 1      | the onboarding footer pins itself to the viewport                                                                                                                  |
| `dialog-surface` | 1      | the vault confirm dialog paints `background: none`                                                                                                                 |
| **total**        | **71** |                                                                                                                                                                    |

The heading, the table and the baseline are one fact and come from one run of `--json` on this
branch. Regenerate rather than edit: a table measured on one branch and pasted onto another is how
this doc came to say 104, 64 and 19 about the same thing.

**The onboarding palette is not on this branch.** Fourteen of the colour findings are the first-run
sheets. `onboarding.css:368-373` still declares `--ob-row` and `--ob-row-hover` as raw
`rgba(0, 0, 0, 0.045)` and `rgba(255, 255, 255, 0.09)`, and `welcome.css:120` still paints
`linear-gradient(180deg, #8062ff 0%, #5f3fe0 100%)`, which is the violet the owner made a decision
against on a screen he sees on first install. The design lane owns those files and is rewriting
them, so it holds the values and not a patch from here: the gradient to `var(--primary)`, the two
row tints to `var(--hover)` and `var(--control)`. **None of it has been rendered**: this box cannot
serve the app, so the first-run screens need a frame from a fresh profile before any of it is called
done.

- **The settings theme preview is declared, not converted.** `DECLARED_PALETTE` names
  `.account-theme-scene` in `account-settings.css` with the reason - it is a picture of a light
  theme and a dark one, so its greys are the subject rather than the paint. An entry that stops
  matching anything fails the run, so the declaration cannot rot.
- **The pointer's shadow is a token.** `.live-cursor` and `.frame-cursor` used to paint
  `drop-shadow(0 1px 2px rgb(0 0 0 / 0.45))` as a literal. It is `var(--shadow-cursor)` now,
  declared with the same value in both themes in `theme.css` and in `src/frame/tokens.css`: the one
  shadow that does not change with the ground, because it has to read on white and on black. Same
  pixels, two fewer findings, and the ceiling came down with `--write` rather than being argued down.

## When the reading changes, the sweep waits

A commit that changes how a check reads the tree must not also sweep in the same commit. Teach the
new reading first, with fixtures that show what it now counts and what it now leaves alone, and let
the count move in the open. Then sweep in the next commit, with the new reading watching the result.

`caf1c26e` is why. It taught the old-design scan four things and swept 27 side borders in the same
commit, so every deletion was judged by a rule that changed under it. Re-read afterwards against the
reading as it now stands, 9 of the 27 were row rules and 18 were surface edges the sweep had no
authority over. A deletion made while the reading moves cannot be reviewed, because nobody knows
which reading applied to which line.

That commit also shows why a count has to be reproducible. Its message says 28, the CSS diff
removes 27, and the inventory lost 30 lines because three of them were reclassified into surface
edges and kept in the tree. Read the number off the diff. A count in a message that nobody can
reproduce is how the next person concludes a sweep was bigger than it was.

## Reading the element, then spending a frame

A stylesheet says what a border looks like; the element says what it is. `.presentation-sources` is
a `<details>` block and `.loading-ghost` is a `<span>` skeleton, so a side border on either is the
thing drawing its own boundary, not a line under the row above it. Both read as hairlines and
neither is the previous design. Read the JSX first: it narrows a list of candidates without a
render, and a frame is only worth spending where a picture can change the answer.

## Adding a route, or a rule

A route that `app.tsx` names and this check does not is a route nothing checks, so the script
refuses to run until it is in `ROUTES`. A rule is added to `RULES` in the script and to the table
above; the test fails if one is enforced and not named here.
