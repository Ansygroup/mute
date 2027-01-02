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

- **The primary action is navy, and the violet is chrome. A button never takes the violet.** Navy
  (`#1b2a5e`, filled with white type) is the primary on the room, the thing to press. Violet
  (`--accent` and `--primary`, `#7c5cff`, `room.css:472-478`) is chrome: the accent on a control, the
  ring, the selection, the link. A primary button painted violet is the mistake that rule exists to
  prevent. Because navy is also the chrome, the button is not found by its hue: it is found by its
  edge, a hairline of lighter navy (`#35508f`) round the fill, and by its weight. A navy fill with no
  edge on this ground reads as a hole rather than a button. Amber (`--warning: #ffb055`) is not the
  primary; it is the needs-you state and nothing else.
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

## States

- **Thinking is a glyph and a live line**, not a bubble with dots (`chat.tsx:198-235`): the mascot in
  its thinking mode beside what Mute is doing, in words.
- **Held is the same shape**, with the phase's own words in the live line.
- **A reply that never happened is shown as text**, never drawn as a failure card on a first run.

## The mascot panel

- **The face is the state.** `<MascotPanel>` (`src/web/components/mascot-panel.tsx`) draws one glyph
  per state from `public/mute/mascot/`: `idle`, `listening`, `speaking`, `working`, `waiting`. The
  word under it is the component's own, so there is one vocabulary rather than one per caller.
- **It takes its own height.** The panel sits above `.conversation-scroll` in `pages/chat.tsx` and
  pushes the transcript down. It is not positioned, not an overlay, and cannot cover the composer.
- **It is not chrome.** No glass, no accent, no primary, no button rule: its own stylesheet, a
  transparent ground, `pointer-events: none`. The dot only says whether the face is at rest.
- **Both grounds are drawn.** Every state has a room face and a light face, each with a still for
  `prefers-reduced-motion`, so the same state reads on a white page as on the room.
- **One place decides the state.** `mascotStateFrom(turn)` owns the priority - listening, speaking,
  working, waiting, then idle - and the page passes what the turn is doing rather than ranking it.
- **The two voice states are wired to the things that know**: the composer's recorder and dictation
  for listening, and the clip that is playing for speaking (`src/web/lib/audio-playing.ts` counts the
  players, because each one lives inside its own message).

## What is still open

- The three rows in `docs/design-vs-app.md` that need a frame: the bubble's shape and tail, the top
  of the chat, and the bubble colours against the ground.
- Whether the computer keeps this room or returns to the phone's design. It is treated as settled
  (`design-vs-app.md` says why) and it is one line to reverse.
- The name Zero on the main screen, which the approved phone document hides and the design argues
  for.
