# Our motion spec — MOTION-SPEC

Extracted from two repositories (MIT) that were read in full:

- `mostafaibrahem847-sudo/motion-skill` — calm-motion-world, saas-motion-promo, card-montage-shape-morph, motion-reference-teardown
- `Barty-Bart/motion-graphics` — explainer-default, explainer-engaging, motion-broll (the engine `engine/motion.js`)

Every number here came from a build that was rendered and measured on decoded frames, not an opinion. Their numbers are at 60fps; we render at 30fps, so every duration in seconds is the reference, and frames are converted (×0.5).

---

## 1. The canvas and the fixed rules

| Item           | Value                                                                      | Source              |
| -------------- | -------------------------------------------------------------------------- | ------------------- |
| Size           | 1080×1920 vertical                                                         | calm-motion-world   |
| Frame rate     | 30fps fixed (theirs is 60 — ours is 30, so slow motion needs frames)       | card-montage + ours |
| Text safe edge | 76px from every edge                                                       | calm-motion-world   |
| Supersample    | 2× (2160) then downscale with LANCZOS                                      | card-montage        |
| Video ending   | **No fade, no dim, no vignette** — the picture stays lit to the last frame | all three           |

**The live-frame rule:** nothing is still. Every element drifts 5–15px per second or turns slightly. In the reference that was checked, only 3 frames of 675 had a mean change under 0.5. A static hold = a dead video.

---

## 2. Pacing

| Rule                                   | Number                                                                   | Source               |
| -------------------------------------- | ------------------------------------------------------------------------ | -------------------- |
| Beat length (the small scene)          | **1.8–2.0 seconds** (12 beats in 22.5 seconds; 21 beats in 37.6 seconds) | case-glossy-22s-gulf |
| One idea per beat                      | one large hero element in the text, with space around it                 | case-glossy          |
| Text after it settles                  | holds **~2 seconds** before it moves                                     | explainer-default    |
| Pause after any result                 | **0.5 seconds** so the viewer can read                                   | explainer-default    |
| On-screen typing speed                 | **25 characters/second**                                                 | explainer-default    |
| Long scenes (inside 45–90 seconds)     | 8–15 seconds per scene, 9–12 seconds per feature                         | explainer-default    |
| The short (10–30 seconds)              | longer = more stations, **not** slower stations                          | explainer-engaging   |
| Audio against picture                  | a phrase starts at the end of the one before + **0.2–0.4 seconds**       | calm-motion-world    |
| Never speed audio up to fit the length | the real length is what decides                                          | calm-motion-world    |

**The short rule:** 30 seconds = about 12–16 beats. If a beat takes more than 2.5 seconds, there is too much talking.

---

## 3. Text motion

**Structure:** always two layers — a small caption above + a **huge keyword** that fills most of the frame width. A short is watched on a phone: the big word is what lands.

| Item                         | Number                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| Text in                      | opacity 0→1, blur **14px→0**, rise **34px→0**, in **0.6 seconds** ease-out             |
| Keyword delay                | **0.1–0.2 seconds** after the caption                                                  |
| Text out                     | the same motion reversed, faster (**0.3 seconds**), leaving upward                     |
| Caption opacity              | **85%** (the keyword dominates)                                                        |
| Appearance timing            | the text appears **50ms before** its sentence, and leaves before the sentence after it |
| Gap between caption and word | **70–90px** (a fixed ink gap)                                                          |

**Arabic against Latin (very important):**

- **Arabic: the word moves as one unit, never letter by letter.** Separate letter motion breaks the joins between letters.
- Latin: a baseline-rise per letter is allowed — stagger **37ms**, rise **130ms** with `power2.out`, from an offset of **0.36 × the font size**, and the colour from 60% grey to 100% black.
- **Arabic elongation is with kashida, not by stretching the letter:** `u = eio(t/0.5s)` and then **a hold, no return**. The amplitude is **0.08 of the font size** per join. Scaling or pulling the letters is banned — it destroys the letter's drawing and its stroke weight.
- Latin elongation = smooth tracking (letter spacing).

**Font size as a share of the frame height**, not an absolute pixel value: the keyword is **~18–24% of the frame height** in vertical.

---

## 4. Transitions

**The calm style — no cut and no wipe at all:**

- The character/element travels, and the camera walks behind it. One world.
- Character travel: **0.55 seconds** cosine in-out (`eio`), on a side arc of **120px** (up to 230px on large jumps).
- The camera starts **+0.03 seconds** after it and takes **0.82 seconds** with quint in-out (`16x⁵` in the first text).
- **Lead push 150–200px** in the direction of travel, reaching its peak at the text and returning to zero.
- The character tilts in the direction of travel, **at most 9 degrees**.

**When a transition is allowed (explainer):**

- Instead of a cut: **blur-dissolve 0.3–0.4 seconds**, and the incoming scene is **already moving** as it enters.
- The camera is the editor: push in / pull back / glide, with an ease of **0.6–1.2 seconds** or a damped spring (`z ≥ 0.95`). No bounce.

**Card fly-in:** it starts from **2.6×** the final offset, `power4.out` in **1.05 seconds**, scale 0.92→1.00, stagger **2 frames**, and a **non-spatial** entry order (3,0,4,1,5,2…). A card that arrives at its final size with a fade looks "placed", not "thrown".

**The seam rule:** the last frame of a scene = the first frame of the one after it. If it is not, there is a dead frame or a hold.

---

## 5. Easing

Every motion must have a **name**; linear is banned, and so is a tween with no easing.

| Name                                  | Use                                                            |
| ------------------------------------- | -------------------------------------------------------------- |
| `eio` / smootherstep (`x³(6x−15)+10`) | general motion, character travel, kashida                      |
| `easeOut` cubic (`1−(1−x)³`)          | small elements entering                                        |
| quint in-out                          | the camera                                                     |
| Expo Out                              | cards and large objects arriving (26 frames theirs = ~13 ours) |
| Back Out (c1 = 1.70158)               | pops — a slight overshoot                                      |
| Quart Out                             | rise for answer words                                          |

**Banned:** any curve with no name, an overshoot above 1.3, or bounce in the calm style.

**Ready springs (the motion-graphics engine):** `MORPH [15, 0.84]` · `FAST [27, 0.86]` · `SLOW [12.5, 0.9]` · `SOFT [10, 0.95]` · `CAM [7.5, 1]` · `INSTANT [∞, 1]`.

**Swapping content inside a shape:** a fast blur out + a delayed in — `din 0.07s`, `lin 0.26s`, `lout 0.12s`, blur **12px**.

---

## 6. Continuous motion (what keeps the video from being slides)

- One hero element **travels** from scene to scene, and the camera follows it. The eye tracks one thing.
- The line/trace: recorded 60 times per second, fixed width **~10px**, hidden behind the element, and **never crossing the text** (the text mask is expanded 25–30px and removed from the line layer).
- The order: background → baked scene → shapes → the line → images and cards → corner elements → text → the character last.
- Corner elements (cut-outs): entry `distance = size·e^(−t/0.2)` — fast arrival and a hard brake. **100ms** between one element and the next. Exit 1.5–2 seconds. 2–3 per scene, opposite corners, sizes **280–500px**, thrown **15–25px** past the corner. **Never any rotation.**
- Small pops: `scale = 0.27 + 0.73·easeOut(t/0.6)`, exit by shrinking to zero in **0.33 seconds**. 3–4 at most.

---

## 7. Audio

- **One sound per event type**, the same every time. Not a different sound for every motion. What increases is the number of ticks, not the volume.
- The voice is the reference: **−16 dBFS RMS** per phrase. Effects are clear in the gaps, peak around **−8 dBFS**. The dip under speech is only **3.5 dB**, with an **80ms** fade.
- Music: **−30 dBFS RMS**, a **6 dB** dip under speech, and a **55%** dip for **0.5 seconds** before every change. 1.5 seconds fade in, and it stops before the final second with a 1.2 second fade.
- In the calm style: whoosh/riser/stock are **banned**, and so is any sound whose pitch rises or falls.
- In the promo style: whooshes and risers are **allowed** — but **never mix the two worlds in one video**.
- The balance is measured in numbers for every phrase, not by ear.

---

## 8. The check before delivery (mandatory)

1. **One still per beat** + **4 frames per motion**, looked at with your own eyes before any full render. A wrong still is cheap; a wrong render is expensive.
2. Decode the final video and run a **pixel-diff between every two consecutive frames** on every seam. Any jump, dead frame or creeping hold = failure.
3. The moving element is **inside the frame** and at least **30px** from every edge.
4. The text is not covered by anything, the line does not cross the text, and no text is cut at the edge.
5. The frame count and the length are exactly what was asked for.
6. Every number in the video is **seen on screen** or **measured** — no number from our heads. No invented client numbers, ratings or testimonials.

---

## 9. Applied to our channel's shorts (30 seconds, 1080×1920, 30fps)

A suggested structure built on the rules above:

| Time    | What happens                                                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 0.0–1.5 | Hook: a huge keyword, 0.6s blur-in, the camera pushing in                                                                     |
| 1.5–4.0 | The problem/question: a caption + a word, and the element enters (Expo Out)                                                   |
| 4.0–24  | 3–5 stations, each 3–5 seconds: the text appears 50ms before its sentence, the action happens on screen, and the camera moves |
| 24–28   | The result: a number/final state, a moving hold (drift, not stillness)                                                        |
| 28–30   | The close: the name + one line. **No fade to black**                                                                          |

**What we ban in our shorts:** static slides, cards that appear with a fade, a direct cut between two scenes, small text, more than one idea in a beat, and any number not seen on screen.

---

## 10. Rights

The two repositories are **MIT** (`Copyright (c) 2026 Mostafa` and `Copyright (c) 2026 Bart`). We may use, modify and build on them, provided we keep the licence notice if we copy code from them. The numbers and the rules themselves need no attribution in the video, but if we use files of theirs (the Geist font, the sound effects in `motion-broll/sfx/`) we have to check each file's licence on its own — the Geist font is under OFL.
