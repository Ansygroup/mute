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
- **Spacing** is compared against `SCALE`, written out in the script. It is the set of px values the
  design layer used on 2 January 2027, and it is frozen on purpose: a scale read off the layer on
  every run means that the day the layer stops using 40px, every unrelated page still using it
  fails, which is a red nobody can act on. `--print-scale` shows the layer against the list, so
  moving it is a deliberate act with a diff.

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

Against `main` at `4977ace`, 174 components and 84 stylesheets, sixteen routes:

| route         | native-control | colour | spacing | glass | fixed | dialog-surface | dialog-spacing | total   |
| ------------- | -------------- | ------ | ------- | ----- | ----- | -------------- | -------------- | ------- |
| `/`           | 5              | 2      | 0       | 0     | 0     | 0              | 0              | 7       |
| `/talk`       | 0              | 1      | 0       | 0     | 0     | 0              | 0              | 1       |
| `/apps`       | 1              | 0      | 0       | 0     | 0     | 0              | 0              | 1       |
| `/tasks`      | 3              | 0      | 0       | 0     | 0     | 0              | 0              | 3       |
| `/browser`    | 0              | 1      | 0       | 0     | 0     | 0              | 0              | 1       |
| `/memory`     | 3              | 0      | 0       | 0     | 0     | 0              | 0              | 3       |
| `/settings`   | 3              | 1      | 0       | 0     | 0     | 0              | 0              | 4       |
| `/onboarding` | 3              | 0      | 0       | 0     | 0     | 0              | 0              | 3       |
| `shell`       | 1              | 68     | 25      | 8     | 1     | 1              | 2              | 106     |
| **all**       | **10**         | **71** | **25**  | **8** | **1** | **1**          | **2**          | **118** |

Four things that number says, and two it does not:

- The Memory page carries three of the ten native controls: the Kind `<select>` and both "Keep
  until" date fields (`pages/memory.tsx:532`, `:987`, `:1000`). That is his complaint, in the count.
- 106 of the 118 are in the shell: `styles.css`, `account-settings.css` and the onboarding
  stylesheets, which is where the previous generation still lives. The routes themselves are close
  to clean.
- The two dialog rules found the three dialogs that were the reason for this file: the shared
  `.dialog-content` was painted the grey surface and is now the layer's glass, and two feedback
  dialogs declare `padding: 0`.
- `/talk` is the frame's own page. It was not scanned at all until the route guard was widened, and
  it brought one colour with it.
- It does not say the app looks wrong. It says which declarations still come from the design before
  this one.
- It does not count what no rule can see: six rules are listed above as needing an eye, and the
  gates hold a ceiling rather than a clean tree.

## Adding a route, or a rule

A route that `app.tsx` names and this check does not is a route nothing checks, so the script
refuses to run until it is in `ROUTES`. A rule is added to `RULES` in the script and to the table
above; the test fails if one is enforced and not named here.
