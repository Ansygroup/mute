---
name: motion-graphics
description: The house motion spec for every video Mute makes. Vertical 1080x1920 at 30fps, beat lengths, text timing, the live-frame rule, the no-fade ending, supersampling and render checks, all taken from measured reference builds. Use this skill whenever a video, reel, short, story, promo, explainer, motion graphic, animated title, b-roll sequence, caption animation or any moving-image deliverable is requested, planned, storyboarded, rendered, reviewed or changed, even when the request never says "motion graphics" and even when only a script or a set of frames is asked for. Read references/MOTION-SPEC.md before planning or rendering; it holds the numbers this skill enforces.
---

# Motion graphics

Every video Mute produces follows `references/MOTION-SPEC.md`. It is not a mood board: each number in it came from a reference build that was rendered and measured on decoded frames. Read it before you plan a video, and check the result against it before you deliver.

## The rules that decide most of the work

- **Canvas:** 1080x1920 vertical, 30fps fixed, 76px safe margin for text, supersample at 2x and downscale with LANCZOS.
- **Ending:** no fade, no dim, no vignette. The picture stays lit to the last frame.
- **Live frame:** nothing is ever still. Every element drifts 5-15px per second or turns slightly. A held static frame is a dead video.
- **One idea per beat**, one large hero element, space around it.
- **Beat length:** 1.8-2.0s. Text holds about 2s after it settles. A pause of 0.5s follows any result so the viewer can read it.
- **Short videos** get more stations, not slower stations.
- **Audio:** a phrase starts 0.2-0.4s after the one before it ends, and audio is never sped up to fit a length. The real length decides.

## How to use it

1. Read `references/MOTION-SPEC.md` in full before writing a script, a storyboard or a render command.
2. Plan in beats, with a duration per beat that matches the spec.
3. After rendering, check the output against the spec: frame size, frame rate, the safe margin, the last frame still lit, and no static stretch.
4. If a rule has to be broken for a real reason, say which rule and why in the delivery, so the choice is visible instead of silent.
