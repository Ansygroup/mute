# The phone's half of one design

One design, two apps. This directory is the phone's half: the one face, and the rule that decides
which state wins. The values and the vocabulary it shares with the computer are one level up, in
`design/`, because both apps read them.

## What is in here

- **The face** is `public/mute/plush.png`, copied into the phone's image folder as `plush.png`. It is
  the file the computer draws, byte for byte, on the same white disc - one picture for all five
  states. There is no copy of it here: a copy kept beside the design notes is a copy that drifts.
- **The small mark** is `public/mute/mark.svg`, copied in the same way, for the places 96dp cannot
  hold the plush: a header, a signal disc.
- `docs/mascot-panel.md` - the panel spec for both apps: the disc, the word, the dot and the
  motion. One document, not one per app.

## What is shared, one level up

- `design/tokens.json` - the colour, type, space and motion values. The colour values are the room's,
  so the phone reads one file instead of carrying its own hexes.
- `src/web/design/mascot-state.json` - the precedence (`listening`, `speaking`, `working`, `waiting`,
  `idle`), the five words, and the two asset names. `src/web/components/mascot-panel.tsx` imports
  this file, so the phone and the computer cannot answer "which state wins" or "what does it say"
  differently.

## What is old in the phone

Read from the phone sources that are in the workspace (`build/kotlin/*.kt`, `wp/java/*.kt`) and from
the approved documents, before writing anything here:

- **Nothing in the phone's own code is old.** The eight Kotlin files carry no colour literal, no
  native widget and no surface: they are the mascot's motion arithmetic, the screen stack and its
  push, and two small activities. There is no hex to replace and no control to restyle in what is
  here.
- **The old lives in the asset library, and the documents name it.** `ASSETS-INDEX` lists what it
  skipped: the superseded chat and smoke iterations, the glassy and doodle versions, tails, small
  profiles, headphones, large eyes, the pulse and breathing lighting, the loader wave and the dot
  loader, and the full-interface page mocks that were never separately approved.
- **The superseded list is the work list**, and it is explicit in `APPROVED-SMOKE`: 0.5/0.8/0.9cm
  frames, the travelling loader wave, the dot loader, breathing or pulsing lighting, a hollow, navy,
  loader-coloured or big dot, smoke or a loader inside the app, a glassy background, a dropdown menu,
  mascot headphones, large eyes, big buttons, the AI-slop layout.

## What this directory cannot tell you

The phone's own asset folder and its design-layer path are not in this workspace, so this layer is
written to be copied into the phone repository rather than to be built here: `plush.png` and
`mark.svg` into its image
folder, `design/tokens.json` and `src/web/design/mascot-state.json` next to the phone's other shared files.
The one change in the phone's code is a `MascotState` reader with the same precedence - five lines,
and the JSON is the source of truth for it.
