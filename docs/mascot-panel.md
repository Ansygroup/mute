# The mascot panel over the transcript

The face of the product, always present, with one word under it. It is not a card, not a control and
not a status banner: the state is the word, and the dot only says whether the face is at rest or
moving.

## The component

- `src/web/components/mascot-panel.tsx` - the component, its own file.
- `src/web/design/mascot-panel.css` - its stylesheet, **imported from the component** so the shared
  import list in `main.tsx` is not touched.
- `tests/mascot-panel.test.ts` - seven cases: every state has its own picture and its own word, the
  light face is a variant, an unknown state settles on idle, the word is written rather than drawn,
  no button or fixed position appears on a panel that is neither, and `mascotStateFrom` picks the
  winning state in one place.

## The states

| State       | Word      | Picture               |
| ----------- | --------- | --------------------- |
| `idle`      | Here      | `/mute/idle.png`      |
| `listening` | Listening | `/mute/listening.png` |
| `speaking`  | Speaking  | `/mute/speaking.png`  |
| `working`   | Working   | `/mute/working.png`   |
| `waiting`   | Waiting   | `/mute/waiting.png`   |

Each has a `-light` variant for a ground that is white rather than the room, chosen with `light`.

## What it needs from the room

- The glyph set in `public/mute/mascot/`, twenty files, derived from the approved mascot SVGs and
  not drawn here.
- The room's ink for the word (`--ink`, `--ink-quiet`), with fallbacks so it renders on a white
  ground too.
- `prefers-reduced-motion`: the dot stops pulsing and the face is a still frame.

## What it must not inherit

These are the rules the panel is built to hold, and they are written here so they cannot be quietly
re-added:

- **No accent and no primary.** The mascot has no colour of its own; the dot takes the ink.
- **No `.glass`.** The glass class is a card surface, and a card over the conversation is what this
  panel exists not to be.
- **No button rules.** Its dot is a state, not a control, and the panel carries no action.
- **No fixed position.** It belongs to the column it is placed in, so it scrolls with the content and
  can never cover the composer.

## The mount

One line, above the conversation, in the page that owns it:

```tsx
<MascotPanel state={mascotState} />
```

where `mascotState` comes from `mascotStateFrom(turn)` - exported from the same file, so one place
decides which state wins rather than each screen deciding for itself. The order is listening, then
speaking, then working, then waiting, then idle. The panel
is always present - it is the product's face, not a thing that appears during a turn - and the
working state is a change inside it.
