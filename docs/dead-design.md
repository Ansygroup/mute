# What was deleted, and what was kept

He said the old design was being carried along rather than deleted, that what is left of it corrupts
the new design again, and that anything with no purpose should go. This is the record of the pass
that deleted it, and the check that keeps it from growing back.

```
node scripts/check-dead-design.mjs              # the gate
node scripts/check-dead-design.mjs --report     # everything dead, by kind and file
node scripts/check-dead-design.mjs --write      # lower the baseline; it refuses to raise it
```

It runs in `pnpm run check:local` and in the `fast` job of `check.yml`, beside the design-rules gate.
Its baseline is `scripts/dead-design-baseline.json`, and like every ratchet in this tree it only
comes down.

## What counts as dead

| kind             | what it is                                                                       |
| ---------------- | -------------------------------------------------------------------------------- |
| `orphan-file`    | a module under `src/web` or `src/frame` that nothing imports and nothing renders |
| `test-only-file` | a module only a test imports: alive in the test, gone from the product           |
| `dead-class`     | a class selector no source, markup or first-paint shell ever wears               |
| `dead-token`     | a custom property nothing reads, in CSS or in script                             |
| `dead-asset`     | a file in `public/` nothing references                                           |
| `bridge-token`   | reported, never counted: the shadcn/ui and Tailwind bridge names                 |

Four things a text scan cannot see, and therefore four things it will not call dead:

- **a name built at run time.** `task-hue-${n}` and `/mute/${state}.png` are read out of the source
  as prefixes, and every name that starts with one is live.
- **a class a library renders.** `epr-*` from emoji-picker-react, `EmojiPickerReact` itself, and the
  other vendor prefixes in `VENDOR`: deleting one of those deletes the styling of markup we do not
  own.
- **the `@theme` bridge.** `styles.css` and `room.css` map the shadcn names onto the palette and
  Tailwind reads them when it generates `bg-card` and the rest. That CSS is not in the tree, so
  those tokens are reported as `bridge-token` and never counted.
- **the first-paint shell.** `index.html` wears `app-shell startup-shell` before React mounts, so
  markup is part of the corpus, not only `.tsx`.

## What went

Five component files, 70 CSS rules and 63 custom-property declarations. The counted dead weight fell
from **105 to 55**.

**Files deleted (5).** Each one had no importer anywhere in the repository:

- `src/web/components/brand-liquid.tsx`
- `src/web/components/feedback-discovery.tsx` (its 11 rules went with it)
- `src/web/components/inline-name.tsx`
- `src/web/components/push-to-talk.tsx` (the library at `lib/push-to-talk.ts` is live and stays;
  only the component was orphaned, and `scripts/ui-shot.mjs` still queries `.push-to-talk-live`,
  which nothing has worn since the component went)
- `src/web/components/reset-chat.tsx`

**CSS rules deleted (70), by file.** Every one targeted a class nothing wears:

- `components/feedback.css` 11 - the discovery hint the deleted component owned
- `components/transitions.css` 23 - the stagger, skeleton, success-check and toast animations
- `components/account-settings.css` 13 - the old settings page's voice picker
- `components/telegram-setup.css` 5, `components/vault-details.css` 3
- `pages/onboarding/onboarding.css` 4, `pages/secondary-pages.css` 5, `pages/tasks.css` 2
- `styles.css` 4 - `.thinking-dots`, which the design replaced with the glyph and the live line

**Token declarations deleted (63).** `theme.css` and `frame/tokens.css` lost the chart colours past
five, the frame's unused spacing and z-index layers; `transitions.css` lost the 22 duration and
easing properties its deleted animations read. A deletion cascades: a token whose only reader was a
deleted rule is dead the moment the rule goes, which is why the second pass found 22 more.

## What was kept, and why

Each of these is in the baseline. The baseline is a ceiling, not a target: a kept entry never has to
be swept, it only has to never grow.

- **`src/web/components/chat-tools.tsx`** (test-only) - `tests/vault.test.ts:3137` imports it and
  asserts what it renders. Deleting the file deletes that coverage, which is a decision about the
  test, not about dead weight.
- **`src/frame/gate.ts`** (test-only) - already declared in `tests/test-subject-imported-baseline.json`
  with its reason: the voice gate the frame is meant to feed has no caller yet, and it gets wired or
  deleted deliberately.
- **`src/web/components/glass-surface.tsx` and `src/web/lib/glass-scrim.ts`** (orphans) - the glass
  derivation the design layer's own comments point at (`room.css:26` and `:30`). The layer is
  another lane's tonight (#1858); deleting the derivation it cites is that lane's call, not this
  pass's.
- **`.EmojiPickerReact`** - the library's root class, restyled by us and rendered by it.
- **`.ob-welcome-note`** - also styled by `desktop/ui/styles.css`, so the desktop window reads it.
- **Dead names that share a selector with a live one** - `voice-automatic-choice`,
  `voice-picker-panel`, `voice-provider-connection`, `t-skel-skeleton`, `t-toast`,
  `feedback-discovery-heading`, `tasks-ideas`. Splitting a grouped selector is a restyle of a live
  rule, and a restyle is what he asked us to stop doing.
- **The design layer's own dead** - `room.css` (4 classes, 16 tokens), `mute-chat.css` (6 tokens),
  `workspace-desktop.css` (3), `onboarding.css` (2), `settings-panel.css` (1), and `pages/chat.css`
  (10 classes). Those files are the merge lane's and the chat page is its too; the list is in
  `--report` for whoever owns them. `computer-pill` and `desktop-update-toast-recovery` are #1864
  and #1865, in flight, and their rules are the ground under that work.

## The seven old-design exemptions

`scripts/old-design-exempt.json` on the design branch is seven permissions to keep a 1px edge. He is
withdrawing the permission, so each one was re-read against the language rather than against the
exemption:

| #   | the rule                                       | verdict                                                                                                 |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1   | `.tabs-underline` border under the tab track   | **keep, re-declared**: the rail an active indicator slides on, not a rule between rows                  |
| 2   | `.trace-tabs` the same                         | **keep, re-declared**: same rail, same reason                                                           |
| 3   | `.places-list` border-top                      | **keep, re-declared**: the edge two panes swap when they stack, with `border-inline-start: 0` beside it |
| 4   | `.ob-frame-footer` border-top                  | **keep, re-declared**: the window's foot, which the language draws as the sheet's glass edge            |
| 5   | `.vault-page .secondary-heading` border-bottom | **keep, re-declared**: the window's own title bar                                                       |
| 6   | `.vault-hero` border-bottom                    | **keep, re-declared**: a filled surface's edge, not a rule between two rows                             |
| 7   | `.mute-desk-foot` border-top                   | **keep, re-declared**: the foot of a window, the same bar as every other window's                       |

None of the seven survives as an exemption. Five are window chrome the language itself defines, so
they belong to the check's existing `surface-edge` kind, which is reported and never counted; two are
the tab rail, which is a decision about the tab component rather than about a border. The edit is on
the design branch: the seven entries leave `old-design-exempt.json` and the scanner classifies them
as `surface-edge`. That list going to zero is the point: an exemption is a permission, and the rules
should not need one.
