# Design notes

What is in this file: decisions Ahmed set, the records behind them, and the build requirements that
follow. Where a line is mine rather than his, it says so: "(inference)" marks a conclusion I drew,
and "(my judgement)" marks an aesthetic call of mine that he has not ruled on. He reads these, so the
two are kept apart from what he actually said.

## The onboarding ground: the doodle field

Status: **the app's own artwork**, traced to clean edges. No third-party asset ships.

The ground carries a sparse field of hand-drawn marks, coloured with one diagonal run
(accent violet #7c5cff -> azure #3f8ff0 -> teal #2fb8a6 -> rose #c0639f). (the run is my judgement;
the ground being his own wallpaper file is his instruction)

### Why not a licensed pattern

An internet search was authorised for this. Sources checked, on 2026-12-31 (a record of what I
looked at, not a decision of his):

- FreeSVG.org (CC0, "commercial use allowed") — the seamless patterns there are
  geometric (swirls, argyle, dots, triangles), not hand-drawn object doodles.
  <https://freesvg.org/tag/tileable>
- Open Doodles, Pablo Stanley — **CC0 1.0**, vector sketch illustrations.
  <https://www.opendoodles.com/> Rendered as a wallpaper field to check: the drawings
  are figures and scenes, not small objects, so at wallpaper scale they read as large
  figures rather than a pattern. Rejected on appearance, not licence. (my judgement)
- PublicDomainVectors.org — public domain, but the seamless results are mostly AI/EPS
  and per-item provenance is unclear.
  <https://publicdomainvectors.org/en/free-seamless-vector-patterns>
- Pixabay — Pixabay Content License (free for commercial use, no attribution), but the
  pages could not be retrieved for verification from here.

Nothing from Telegram or any other product's wallpaper is used, and nothing with an
unclear licence.

### What we ship

`public/mute/doodle.png` — the app's own tile. The ground takes its marks, traces each
one to a clean edge (upsample, re-threshold, re-render at 2x) and lays them sparse on a
wide grid, then colours them with the diagonal run. The build script lives beside the
onboarding renders, not in the app.

If a licensed object-doodle pattern is adopted later, record here: the URL, the licence
name, and the date it was added.

## Model step: what the profiler measures (spec, never on screen)

He set the profiler's spec on 31 Dec 2026, then ruled the enumeration off the screen in the same
exchange: the promise line says Mute reads all of this computer's resources, not a list. The list
lives here, as the thing the profiler has to read before it recommends anything.

1. CPU
2. GPU
3. RAM
4. Storage, including its kind (SSD, HDD or NVMe), its size and its speed
5. The connection

The screen never names a model before the profile has run. State line sequence: measuring this
computer, then choosing the model, then downloading <the name the run returns>. (inference: he ruled
the enumeration off the screen and fixed the "instant first reply" line; the three-state sequence is
my reading of what the screen then has to say)

## Naming rule: one user-facing name, Zero

He settled this on 31 Dec 2026, after three corrections. It is a rule, not a preference.

The model that downloads is called Zero. Zero is also the layer hidden inside it that trains from
it. There is exactly one user-facing name, Zero, for the downloaded model and for what runs. The
base model's identity is an internal detail and never appears anywhere a user can see: not on a
screen, not in a status line, not in an error.

Magnitude is the engine. It profiles the device and pulls the base model that suits it. The
profiling and the download are not Zero's job, and Zero is not what picks the base. Zero is sized
per machine through that profile, so the size a screen shows is the one the profile chose for that
computer, never a fixed number.

Onboarding copy follows: the model step is headed "Start with Zero." and that heading is correct
as it stands, not a compromise. Its promise line says Mute reads all of this computer's resources,
runs Zero, our own model, on them here, and stays light and fast, with nothing leaving the machine
and nothing downloaded until it has picked. (the copy is mine; he approved this line and the heading,
and ruled out naming the base model anywhere in it)

### Build requirement that follows from the naming rule

When a user asks the chat what model it is, the answer is Zero. The base model is never named in
any reply, status line, error message or log line the user can read. This is a build requirement,
not a copy rule: the identity answer is a fixed string that says Zero, and nothing in the
model-selection or download path may surface the base model's name to the user.

Places in the tree that currently do surface it, from the state on 31 Dec 2026:

- `src/providers/local-model/registry.ts` sets `name: 'Qwen3 4B Instruct'`, which is the string a
  models page would print. That name becomes Zero.
- The served id `mute-local-4b` and the port contract in `ports/local-model.ts` are what a status
  line or a provider list can echo, so the id a user can see carries Zero too.
- `desktop/ui/setup.tsx` and `steps/brain.tsx` print the provider name where the old copy named
  the model; they inherit whatever the registry says, so the registry is the one place to fix.
- Any download progress or failure message built from the model file's own name must be rewritten
  to the neutral form, since the file name contains the base model's identity.

### The performance contract behind "light and fast"

He named this as the most important requirement on 31 Dec 2026, and it is a build requirement, not
a copy one. The promise line on the model step is only true if all four hold. Clauses 1 to 3 are
(inference): they are what "light and fast" has to mean for the line to be honest, and he has not
stated them in these words. Clause 4 is his, in his own two words.

1. The model is sized to the device by the profile. A machine that cannot carry a model well gets a
   smaller one; nothing is picked by a fixed default.
2. The GPU is held only while a turn is running and released after it. No idle residency, no card
   busy behind a window that is not working.
3. Memory is capped rather than left to grow. The cap is enforced, not advisory, and the app stays
   inside it across a long session.
4. Instant first reply. He decided it on 31 Dec 2026, in two words: instant reply. The phase note
   on the model step says the first reply is instant, and the rest continues once Zero has arrived.
   No countdown, and nothing on that screen promises a wait.

   (inference, and the reason this file exists) For that to be true, something has to answer before
   the model lands, and it is not the model. It
   is a small local responder that ships inside the app: it runs in-process with no download, it
   answers the first turn in the app's own words, it never presents itself as Zero, it never claims
   anything Zero will do, and it hands over to Zero for everything once the model has arrived. It is
   never described to the user as the model.

   Nothing in the tree does this today. It is a build item, and this note exists so that nobody
   later reads the promise and claims the model answered before it existed.
