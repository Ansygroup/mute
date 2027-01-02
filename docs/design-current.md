# The design the app actually has

The approved documents in `/downloads` describe one screen and one frame, both for the phone. The
computer app has a language of its own that no document describes: it was built in the design layer
on 1 January and corrected by hand all that night. This file writes that language down, from the
layer's own rules and the decisions made in the room, so the next "is it finished" question has
something to be answered against.

**How it was made.** Every rule below was read out of `src/web/design/` or out of a decision made
while building it, and each one names where it lives. Nothing here is a new idea. Where the layer's
own comment and its values disagree, the disagreement is written down rather than smoothed over.

## The ground

- **The room is the ground.** A wallpaper behind everything, a dark ground, and one sheet over it.
  `room.css:82` is the ground, `room.css:161` the glass, `room.css:193` the Orbit behind the mark.
- **The room shows through the shell.** Every route paints its own opaque background over the ground
  by default; under the room those wrappers are transparent so the one ground shows on every route
  (`room.css:387`).
- **The ground belongs to the shell, not to a page.** A page that paints its own root is listed at
  `room.css:577`; the usage, memory, schedule and prepared screens carry `.secondary-page` and are
  clear, so the room reaches them.

## The colours, and what each one means

Two rules decide every coloured control in the app. Both cost several corrections to settle, so they
are written here as rules rather than as tokens:

- **The amber is the primary, and the violet is chrome. A button never takes the violet.** Amber
  (`--warning: #ffb055`, `room.css:497`) is the action that wants a person: the primary on the room,
  the needs-you state, the thing to press. Violet (`--accent` and `--primary`, `#7c5cff`,
  `room.css:472-478`) is chrome: the accent on a control, the ring, the selection, the link. A
  primary button painted violet is the mistake that rule exists to prevent.
- **A green action is the affirmative, and only the affirmative.** Green (`--success: #8fe3b0`,
  `room.css:498`) means done, confirmed, succeeded. It is not decoration, not a highlight, and never
  a second primary: if a control is green and pressing it does not affirm something, the green is
  wrong.
- **A status is a quiet fill and the state in the text.** The layer says so at `room.css:490-491`:
  the old theme's light pills with dark coloured text became a soft fill with the state written in
  the words. So a status is never carried by colour alone.

**A stale heading to fix, not to trust:** the section at `room.css:468` is titled "the accent is the
room's amber" and then sets violet. The values are right and the heading is from before the tokens
moved; the amber lives in `--warning`, and the accent is chrome.

## Surfaces

- **One glass surface.** Every card, panel, sheet and composer is `.glass` (`room.css:161`); nothing
  draws its own.
- **A filled surface is closed by a glass edge.** The edge is the current language, and the old
  design's edge is a rule drawn between two rows. Space between rows replaced the rule across 52
  surfaces on 1 January; what remains is declared in `scripts/old-design-exempt.json` with a reason
  per entry, and the ratchet fails on a rule that is in neither the baseline nor that list.
- **A pill is filled, not outlined.** A pill that paints its own fill is a filled surface; one drawn
  by its outline alone was the previous design (`scripts/check-old-design.mjs`).
- **The frame of a window is not a rule.** A window's bar, its foot and a hero's edge are the glass
  edge closing a surface, and are exempt rather than swept. Four are declared that way.

## The room's objects

- **The sidebar is part of the room** (`room.css:524`): a clear rail on the ground, full height, the
  active item marked with light rather than a chip.
- **A status card gets a gutter, not a page underneath it** (`room.css:822`): the card hangs at the
  top right and the content column gives it the width, so it never covers the question.
- **A missing capability is a pill, not a card** (`room.css:794`), and **a failure reads, it does not
  shout** (`room.css:789`).
- **The menu page is the app's four places**, in his words: Chat, Tasks, Schedules, Vault, then
  Settings (`design/menu-page.tsx:28-35`). It is a page, not a drawer.

## The Settings panel

- **Thirteen sections in four groups** (`shared/settings-sections.ts:11-23` and `:38-40`), reached
  from a rail, with one governed line under each section that says what the section's settings
  govern.
- **A row that cannot act says so.** No inert chevrons, no row that opens an empty page.
- **A setting that quietly stopped existing is a loss**, the same class as an event that stopped
  firing: a control whose state means the opposite of the page it replaced is a defect, not a test
  detail (the `proactivePaused` switch is the case that proved it).

## The room's line about the model

Four states at the top of the conversation (`components/model-line.tsx`), and the rules that hold
across all of them:

- **It is the product speaking, not an error banner**: no red, no warning triangle, no "error".
- **A download carries no control at all.** Its action is waiting; a button there would do nothing.
- **The room works with no model.** The line says what is happening; it never blocks the page.
- **The composer must not move.** The line is mounted above the conversation, outside the composer,
  and its class list is the same in every state, so a state appearing cannot resize the box under
  someone's hands.
- **Ready is the absence of the line**, not a line saying it is ready.
- **It names Zero** - one model, named, with its state, rather than a vendor catalogue
  (`components/zero-model.tsx`). The approved phone document hid the name on the main screen; this
  is the deliberate difference.

## The first run

- **One card, one press.** The welcome says what Mute is in a card that can be read in the time it
  takes to press it, asks nothing, lists nothing and sets up nothing.
- **It does not come back.** A saved step that a later build no longer asks continues at the question
  that now follows it (`retiredOnboardingSteps` in `shared/onboarding.ts`), so the opening card
  cannot reappear on a second launch.
- **There is no model step.** Zero answers on launch; a provider is added later from Settings if
  someone wants one.

## The face

- **The mascot is the face and it is always there**, over the transcript, with one word under it
  (`components/mascot-panel.tsx`, mounted in `pages/chat.tsx`, `docs/mascot-panel.md`). Five states -
  idle, listening, speaking, working, waiting - and the state is the word, the dot and the motion.
- **The face is the plush on a white disc**, one picture in every state (`public/mute/plush.png`).
  A glyph per state was tried and rejected: the character is his, and a state that redraws it is new
  art of someone else's creature. The drawn glyph survives only as `public/mute/mark.svg`, the small
  mark for places 96dp cannot hold the plush.
- **The words and the order are one file**, `src/web/design/mascot-state.json`, read by the panel and
  copied by the phone and iOS apps, so the three cannot disagree about which state wins.
- **The face takes no colour of its own**: no accent, no primary, no glass, no control, no fixed
  position. The dot says only whether the face is at rest or moving.

## States

- **Thinking is a glyph and a live line**, not a bubble with dots (`chat.tsx:198-235`): the mascot in
  its thinking mode beside what Mute is doing, in words.
- **Held is the same shape**, with the phase's own words in the live line.
- **A reply that never happened is shown as text**, never drawn as a failure card on a first run.

## What is still open

- The three rows in `docs/design-vs-app.md` that need a frame: the bubble's shape and tail, the top
  of the chat, and the bubble colours against the ground.
- Whether the computer keeps this room or returns to the phone's design. It is treated as settled
  (`design-vs-app.md` says why) and it is one line to reverse.
- The name Zero on the main screen, which the approved phone document hides and the design argues
  for.

## Which check owns which rule

Two checks enforce this document. They must not enforce the same rule twice, so the boundary is:

| Rule in this document                                                                                                         | Owner                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| A rule between two rows, an outlined pill, a warm value outside the design layer                                              | `scripts/check-old-design.mjs` (with `old-design-baseline.json` and `old-design-exempt.json`) |
| A native control, a colour off the token set, spacing off the scale, self-drawn glass, a page that fixes itself over the room | `scripts/check-design-rules.mjs` (with its baseline and `docs/design-rules.md`)               |

**Where they meet, and who wins:** an off-token colour is also often a warm value. The newer check
owns it, because it is the superset - it catches every colour that is not a token, not only the warm
ones - and the old-design check's warm-value count is the one that retires when that check lands
here. A **glass edge is not a violation** in either: `check-old-design` reports surface edges and
never fails on them, and the new check's "self-drawn glass" means a surface that draws its own glass
instead of using the one class, which is a different thing.

The six rules that are not machine-checkable are written in `docs/design-rules.md`; this document is
the source for the ones that are, and a change to a rule here changes that file in the same patch.
