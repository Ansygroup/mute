# The iOS half of one design

The third app draws the same face. This directory is what it copies; nothing here is built in this
workspace, because there is no Swift toolchain on this box and no iOS target in this repository.

## What is in here

- `MascotState.swift` - `MascotState`, `MascotTurn`, and `MascotRules`, which decodes
  `src/web/design/mascot-state.json` and answers "which state wins" by walking its `precedence`. The
  words are read from that file; they are not written in Swift.
- `MascotPanel.swift` - the SwiftUI panel: the plush on the white disc, the word, the dot, the bob
  and the pulse.

## What it needs from the app

1. `mascot-state.json` in the app bundle's resources, copied from `src/web/design/mascot-state.json`.
   `MascotRules` throws `missingFile` if it is not there, and names the file it wants.
2. `plush.png` in the asset catalog under the name the JSON gives (`assets.face`), copied from
   `public/mute/plush.png` - the same bytes the computer and the Android app draw. `mark.svg`, from
   `public/mute/mark.svg`, is the small mark, for headers and signal discs only.
3. Nothing else. No colour is written in the panel beyond `MascotPalette`, which carries the room's
   ground, ink and quiet ink.

## The one line in a screen

```swift
let rules = try MascotRules()
MascotPanel(state: rules.state(for: MascotTurn(working: turn.isWorking)), rules: rules)
```

The state is decided in `MascotRules.state(for:)` and nowhere else, the same way the computer calls
`mascotStateFrom(turn)` and the Android app walks the same JSON.

## What this directory cannot promise

It is not compiled here. The Swift is written against SwiftUI and Foundation only - no packages, no
UIKit beyond `UIImage(named:)` for the bundled asset - so it is a copy-in, not a dependency. Until it
is built in Xcode it is source, not a shipped face, and it should be built before anyone calls the
iOS app done.
