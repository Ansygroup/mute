---
name: explainer-video
description: Render a short explainer video from code, with no model call and no API key. Frames are drawn deterministically by a vendored MIT runtime (doorlessai/explainer-video), captured from headless Chrome, and muxed to H.264 by ffmpeg. Use this skill whenever the user asks for an explainer video, a motion-graphics clip, an animated title, a data or process animation, a faceless YouTube segment, a launch trailer, a loop for a landing page, or a vertical cut for a story, or asks what a rendered minute costs in time. It is the right tool when the answer should be a file rather than a description.
---

# Explainer video

A rendered minute costs about **19.5 minutes of wall clock** on the machine this was measured on
(4.000 s of 1920x1080 at 30 fps in 78.164 s, 120 frames, style `3d-globe-network`). That number is
the reason this skill runs as a background job: a 30-second clip is roughly ten minutes of CPU.

## Run it

```sh
node skills/explainer-video/render.mjs --style globe --seconds 4 --out /tmp/clip
```

The wrapper writes `status.json` in the output directory and moves it through `queued` → `running` →
`done` (or `failed`), so a caller can poll a file instead of holding a turn open. It prints one line
when it finishes:

```
render done: 4.000s of video in 78.164s (19.5s per second, 1172s per minute), 120 frames, 1920x1080
```

Then look at the result before you claim it worked: pull a frame with ffmpeg and read it.

```sh
ffmpeg -ss 2 -i /tmp/clip/clip.mp4 -frames:v 1 /tmp/clip/frame.png
```

## What is vendored, and what that means

`engine/` is doorlessai/explainer-video at commit 47369c4, MIT, unedited. `engine/NOTICE` records
what was copied and what was not. Two consequences:

- **Do not edit anything under `engine/`.** A change there is lost at the next vendor. Put the change
  in `render.mjs` or in a style of ours.
- The upstream guardrails still hold: a scene is a pure function of `t` (no `Math.random`, no
  `Date.now`), every scene adapts to 16:9 and 9:16, and `engine/core/render/readcheck.mjs` plus the
  upstream tests run after any change to the runtime.

## Requirements

Node, `three` and `playwright-core` (the only two dependencies), a Chromium the renderer can find
(`CHROME_PATH`, then the usual paths including `/usr/bin/google-chrome`), and `ffmpeg`. No key, no
account, no network call: the video is drawn, not generated.

## Limits worth knowing before promising anything

- It is CPU-bound and single-machine. Ten clips are not ten times slower, they are ten jobs.
- The renderer is deterministic, so a re-render of the same style and duration produces the same
  frames. That is what makes it testable, and it is also why a "make it different" request means
  changing the style, not re-running it.
- The catalogue of 132 upstream styles is not vendored. One style is in `engine/styles-globe/`;
  another arrives by copying its directory and recording it in `NOTICE`.
