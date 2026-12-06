# Logo design

A senior identity designer's workflow, shipped as a skill: discovery and the brief, concept
generation, choosing the mark type, building clean geometric SVG, optical refinement, colour and
typography, the 16 px and one-colour tests, presentation, and the delivery variants.

The skill carries no logo images. The upstream project it comes from bundles 1,432 real-world marks
as study material; those are third-party trademarks and its MIT license does not cover them, so they
are not vendored here and the scripts that index them are left out.

## Inputs

- A brief: the name, what the company does, the audience, adjectives, and any must-haves or
  exclusions.
- An optional reference set the owner collects under `references/owned-marks/`.
- An SVG the owner wants audited, previewed, exported or turned into a presentation.

## Outputs

- A written brief and 8 to 12 one-sentence concepts, narrowed to three built marks.
- SVG logos plus the black, white, brand-mono, square, favicon and app-icon variants, and PNG sizes
  on request.
- Test sheets (size ladder, 16/32 px, one-colour, squint, contexts, shelf), a concept sheet, and a
  presentation board exported as slides.
- An audit of an existing SVG: live text, rasters, filters, colour count, gradients, strokes,
  near-miss angles, tiny details, centring and complexity.

## Rules

- Every script runs from the skill directory with `python3 <skill-dir>/scripts/<name>.py`.
- `SKILL.md` names each reference and script it expects; a name that does not resolve is a broken
  skill, not a missing nicety.
- No image assets ship with the skill. Reference marks are the owner's own, and a mark that looks
  like someone else's is refused rather than traced.
- Rendering uses whatever is installed (cairosvg, rsvg-convert, Inkscape, headless Chrome); the
  skill says so instead of pretending a renderer is guaranteed.

## Rejections

- A request to copy, trace or slightly modify an existing logo is refused.
- A brief with no name and no described business is refused; the skill asks for the missing half.
- A reference library is never implied: `search_library.py` and `build_catalog.py` are not shipped,
  and the skill says the library is external.

## Measurement

`tsx --test tests/logo-design.test.ts`: 1 skill package, 13 references, 7 scripts and 2 templates
checked, 0 image files under the skill, and every script compiled with `python3 -m py_compile`.
Before this change the repository had no design skill at all.
