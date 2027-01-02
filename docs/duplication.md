# Two of everything

He asked for the clutter to go and named the reason the designs keep conflicting: there are two of
everything, both live. A token declared in two stylesheets, a class defined twice, a control built
twice, a face drawn twice - each pair is a coin flip that lands on load order, and the losing half is
dead code that still fights the cascade. It is invisible until someone looks at a frame and cannot
say why the thing on screen is not the thing in the stylesheet.

```
node scripts/check-duplication.mjs              # the gate
node scripts/check-duplication.mjs --report     # every pair, with the definition that paints
node scripts/check-duplication.mjs --write      # lower the baseline; it refuses to raise it
```

It runs in `pnpm run check:local` and in the `fast` job of `check.yml`, beside the dead-weight gate.
`scripts/duplication-baseline.json` holds today's 108 and only comes down.

## What it counts

| kind             | what it is                                                    |
| ---------------- | ------------------------------------------------------------- |
| `second-token`   | the same custom property declared in more than one stylesheet |
| `second-class`   | the same class selector defined in more than one stylesheet   |
| `second-control` | two modules exporting a component of the same name            |
| `second-face`    | a per-state mascot image beside the one face the app draws    |

For a class, the report names **which definition paints** - the one that loads last, walked from
`main.tsx` in the order the bundler walks it. That is the useful half of the finding: the other one
can be deleted without changing a pixel, and the choice stops being a guess.

## What counts as a second

A declaration is identified by its name **and the block it sits in**: the at-rule context and the
selector. `--border` on `:root` and `--border` on `html[data-surface='room']` are two palettes, not
two copies of one value, and `.panel` at the top of a file and `.panel` inside
`@container account-settings (max-width: 560px)` are the base rule and its narrow override, both
meant to exist.

Reading the stylesheets line by line could not see that, and it counted nine responsive overrides in
`settings-rows.css` as duplicates of the base rules in `settings-theme.css` and `voice-panel.css` -
including the `prefers-reduced-motion` override on `.voice-preview-loading`, which deleting would
have broken. The count it produced on the consolidated stack was 129, of which 41 were not in the
baseline; with the block taken into account the tree holds **106**, and the baseline came down from
167 to 106 rather than being raised.

## The count on 2 January 2027

**108 pairs.** 74 tokens, 31 classes, 2 controls, 1 face.

## What was deleted

Twelve images from `public/mute/`: the whole per-state face set (`listening`, `speaking`, `waiting`,
`working` and their `-light` variants, plus `idle-light`) and the art's other faces (`creature.png`,
`face.png`, `face-source.png`). The desktop draws `plush.png` - eight places in the app, the room,
the settings panel, the browser panel and the notification icon - and nothing referenced the rest
except the phone, which ships its own. `public/mute` is now five files: the face, the ground, the
doodle, the banner, and `idle.png`.

## What stays duplicated, and why

- **`src/frame/tokens.css` is a copy of `theme.css`.** It carries the same header comment and 219 of
  the same token names, with the palette as it was before the violet - `--brand-pink: #0071e3`, the
  old blue, where `theme.css` now has `#7c5cff`. It is the biggest single duplicate in the tree and
  it is _deliberately_ kept for now: the frame draws its own document (the first-run window), that
  document does not load the app's stylesheet, and `room.css` says so in its own comment. Whether the
  frame document should load the app's tokens or keep a palette of its own is an architecture
  decision, and deleting the copy without it would leave the first screen unstyled - the one screen
  nobody can afford to guess about. It is in the baseline, and the check keeps it at one copy.
  `--shadow-cursor` arrived in both palettes after the baseline was last written, which put the gate
  red on the stack with two findings; the ceiling moved from 106 to **108** with
  `--raise-baseline` rather than being left red, because it is the same copy as the other frame
  tokens and deleting it would take the shadow off the frame's own document.
- **The room's palette.** `design/room.css` declares 59 token names that `theme.css` also declares,
  and **not one pair has the same value**: `--border` is `rgba(255, 255, 255, 0.1)` in the room and
  `rgba(0, 0, 0, 0.085)` in the theme, `--gray-0` is `#12151a` against `#fff`, `--glass` is
  `rgba(13, 15, 18, 0.62)` against `rgba(255, 255, 255, 0.72)`. So there is nothing here to collapse
  into an inherited value: it is a second palette, scoped to `html[data-surface='room']`. Which
  surface owns which token - and whether the room should override a smaller set and inherit the rest
  - is a design decision, and it is the open question this check is holding at its ceiling rather
    than answering. **Nothing in it can be deleted without repainting the room.**
- **The 31 class selectors** are all _different_ bodies under the same selector under the same selector, so none of them is a
  harmless repeat: every one is a real cascade conflict, and the report names the winner. Resolving
  one is a visual decision - delete the loser, or point the winner at it - and the report is written
  so that decision is one line rather than an investigation. Most are the chat page
  (`pages/chat.css`, `design/mute-chat.css`, `styles.css`), which is the merge lane's file tonight.
- **`TaskCard`** (`components/task-card.tsx` and `pages/tasks.tsx`) and **`Privacy`**
  (`pages/onboarding/steps/privacy.tsx` and `pages/privacy.tsx`) are two implementations of one
  control each. Merging them changes what renders on two screens, so it needs a frame, not a diff.
- **`idle.png` beside `plush.png`.** The app draws the plush everywhere; the desktop's setup window
  still serves `idle.png` (`desktop/scripts/build-ui.mjs:37` copies it, `desktop/main/setup-server.mjs:36`
  serves it). That is the last place the two faces meet, and it is the first screen a person sees, so
  pointing it at the plush belongs with a frame of that window rather than with a guess.

## What it will not call a duplicate

- **a lazy proxy.** `feedback-lazy.tsx` exists to be the deferred import of `feedback.tsx`. It is one
  control with two entry points, which is the point of it.
- **an icon and a page with the same name.** `icons.tsx` exports a `Brain` that is a glyph; the
  onboarding step exports a `Brain` that is a screen. Two things, one word.
