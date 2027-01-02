# The mascot panel over the transcript

The face of the product, always present, with one word under it. It is not a card, not a control and
not a status banner: the state is the word and the dot, and the disc breathes.

## The component

- `src/web/components/mascot-panel.tsx` - the component, its own file.
- `src/web/design/mascot-panel.css` - its stylesheet, **imported from the component** so the shared
  import list in `main.tsx` is not touched.
- `tests/mascot-panel.test.ts` - seven cases: every state has its own word while one picture serves
  all five, the face is the shipped plush and not a picture per state, the motion is the panel's and
  reduced motion stops it, an unknown state settles on idle, the word is written rather than drawn,
  no button or fixed position appears on a panel that is neither, and `mascotStateFrom` picks the
  winning state in one place.

## The face

The plush, `/mute/plush.png`, on a white disc: the same render the chat header, the room's brand mark
and the message avatar already wear. It is **one picture in every state**. The plush is his
character and it is not redrawn here; a state that redraws the plush would be new art of someone
else's creature, which is the thing he has refused before.

The disc is 96dp of the room's own white (`radial-gradient(circle at 50% 42%, #ffffff, #f2f3f7,
#e4e6ee)`) with the room's ring and drop shadow, and the plush sits at **85%** inside it - the
header's own 46 of 54, held once as `--mute-plush-inset` so the two cannot drift. That inset is not a
taste: at 100% the crest is cut by the circle's edge, and the room's other marks hold the plush at
78% (brand) and 86% (avatar).

## The states

| State       | Word      | Dot     | The disc |
| ----------- | --------- | ------- | -------- |
| `idle`      | Here      | at rest | bobbing  |
| `listening` | Listening | pulsing | bobbing  |
| `speaking`  | Speaking  | pulsing | bobbing  |
| `working`   | Working   | pulsing | bobbing  |
| `waiting`   | Waiting   | at rest | bobbing  |

The bob is the character's own breath at the room's rate (2.2 rad/s, 2.5dp). A face that stops
breathing reads as off, so it runs in every state; `prefers-reduced-motion` stops the bob and the
pulse together.

## On the phone

The phone draws the same panel, and `design/phone/` is the half it copies: `public/mute/plush.png`
and `public/mute/mark.svg` are the two files it takes, byte for byte, and
`src/web/design/mascot-state.json` is the precedence and the words it reads. This document is the whole spec for both; there is no second
panel document, because two descriptions of one panel is how the two apps drift.

The phone keeps the proportion, not the pixel count: the disc is a disc, the plush sits at the same
85% inset, the word sits under it in the room's secondary ink, and the dot is the same 10pt light.
The bob and the pulse are the same numbers, and Reduce Motion stops both.

## The small mark

`public/mute/mark.svg` is the silhouette of the same character, traced from his own render, for the
places where 96dp cannot hold the plush - a header, a signal disc. It is a mask: one path, no
colour of its own. Inline it so `currentColor` reaches the path; as an `<img>` it keeps whatever
fill is written in the file.

## What it needs from the room

- `/mute/plush.png` and `/mute/mark.svg`.
- The room's ink for the word (`--ink`, `--ink-quiet`) and for the dot, with fallbacks so it renders
  on a white ground too.

## What it must not inherit

These are the rules the panel is built to hold, and they are written here so they cannot be quietly
re-added:

- **No accent and no primary.** The mascot has no colour of its own; the dot takes the ink.
- **No `.glass`.** The glass class is a card surface, and a card over the conversation is what this
  panel exists not to be.
- **No button rules.** Its dot is a state, not a control, and the panel carries no action.
- **No fixed position.** It belongs to the column it is placed in, so it scrolls with the content and
  can never cover the composer.
- **No picture per state.** The state is the word, the dot and the motion. Adding a second render of
  the plush for a state is a design change, not a styling one.

## The mount

One line, above the conversation, in the page that owns it:

```tsx
<MascotPanel
  state={mascotStateFrom({
    listening: voice.listening,
    speaking: voice.speaking,
    waiting: needsYou,
    working: runningTurn && !needsYou,
  })}
/>
```

which is exactly what `pages/chat.tsx` renders today: `listening` and `speaking` from
`useVoiceActivity()`, and `waiting` asked before `working`, because the header says "Waiting for you"
when a task wants the person and the face must not say "Working" beside it. `mascotStateFrom` is
exported from the same file, so one place decides which state wins rather than each screen deciding
for itself. The order is listening, then
speaking, then working, then waiting, then idle. The panel
is always present - it is the product's face, not a thing that appears during a turn - and the
word is a `role="status"`, so a screen reader hears the state change without being told about the
picture.
