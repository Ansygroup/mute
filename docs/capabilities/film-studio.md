# Film studio

Turning a written script into the plan a video needs: scenes with their frame counts, subtitle cues
that stay inside their scene, an export list, and a free video provider to generate the footage.

Nothing here renders a frame, and nothing calls a video provider. The output is a plan, marked
`rendered: false`. A paid provider is refused, and a free provider's quota stays `unverified` until
the owner measures it.

## Inputs

- A title, a ratio from `16:9`, `9:16`, `1:1` and `4:5`, and a frame rate as a whole number from 1
  to 60.
- Scenes: an id, the narration, a length in seconds, and an optional shot note.
- A provider list: name, whether it is free, whether it needs a key, the quota text, and the page
  that documents the free tier.
- A subtitle line length, 20 to 200 characters, default 84.

## Outputs

- Each scene with its shot, its start and end in seconds, and its frame count at the given rate.
- Subtitle cues numbered from 1, each with a scene id, a start and an end in milliseconds, and its
  text.
- An export list: the video file, the subtitle file, and a poster, each with a note on how it is
  produced.
- The chosen provider, or null when no provider was offered.
- The total duration, the total frame count, and `rendered: false`.

## Rules

- Scenes keep the order they were given, and each start is the end of the one before it.
- Frames per scene are the scene length times the rate, rounded, so the numbers always add up to the
  whole film.
- A cue never crosses a scene boundary, and a scene's last cue ends exactly at the scene's end.
- Narration is split at word boundaries, never inside a word, and a cue shorter than 700 ms is
  refused instead of written.
- A free provider is used only when the page that documents its free tier is named, and only when
  its key is available. A provider marked paid is never chosen.
- Nothing in this capability claims a render or a generated frame.

## Rejections

- `A script needs at least one scene.`
- `Every scene needs an id.`
- `Each scene needs a positive length in seconds.`
- `Each scene needs narration.`
- `The frame rate must be a whole number between 1 and 60.`
- `The ratio must be one of 16:9, 9:16, 1:1 or 4:5.`
- `A subtitle line must be between 20 and 200 characters.`
- `Scene <id> has more narration than <n>s allows: a cue would run under 700 ms.`
- `No video provider is configured.`
- `A free provider needs the page that documents its free tier: <name>.`
- `No free video provider with an available key, so nothing is generated.`

## Measurement

Measured on this change, `tsx --test tests/film-studio.test.ts`: 0 tests before, 7 after, all passing.
The sample script of 3 scenes at 30 fps plans to 15 s and 480 frames, and produces 3 cues, the last
ending at 15,000 ms. At 25 fps the same script is 375 frames. Refusals covered: 5 for scenes and the
frame rate, 2 for subtitle density, 4 for the provider, 1 for the ratio.

Not measured, and not claimed: whether any free video provider's quota holds, how long a render
takes, and how good the generated footage is. No provider was called.
