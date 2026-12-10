# Design language

Reading a reference site's design system, measured on three of our own demo sites.
The reader is `designlang` (npm `designlang@13.4.1`, MIT, no account, no API key). It reaches the
conversation as a bundled CLI app at `src/apps/designlang`, the same shape as every other app in
the catalog: `plugin.json`, `io.mute.mute/app.json`, a read-only JSON contract and an icon. The
catalog required at least one environment variable for a CLI app until this change, which no
unauthenticated CLI can honestly declare, so an empty environment is now accepted only when the
contract declares `credentials: "none"`, and a contract that declares none beside a declared
variable is refused.

## Inputs

- One public URL. Three were measured: `https://law-cinematic.pages.dev/`,
  `https://dental-cinematic.pages.dev/`, `https://salon-kade.ansy-sites.pages.dev`.
- Flags used: `--system-chrome` (the bundled Chromium is a 150 MB download; the system Chrome is
  already installed), default viewport 1280x800, `--depth 0` (one page), no `--dark`.
- No credential, no cookie, no signed-in session. A page behind a sign-in is out of reach.

## Outputs

- 17+ files per run under `--out`, including `*-design-tokens.json` (W3C DTCG, `primitive` and
  `semantic` layers), `*-DESIGN.md`, `*-tailwind.config.js`, `*-shadcn-theme.css`,
  `*-figma-variables.json`, `*-motion-tokens.json` and `*-anatomy.tsx`.
- A token count per site, counted as every node carrying a value in the DTCG file.
- A primary colour: `semantic.color.action.primary`, which points at
  `primitive.color.brand.primary`.

## Rules

- The tool is used as-is under its MIT licence, as a developer-time CLI and its MCP server. We do
  not vendor its code and do not reimplement it: the DOM walk, the value clustering and the
  emitters are the whole product, and rebuilding them would cost weeks for output we would then
  have to keep matching.
- Its output is a starting point a person reviews, never a build gate. On our own sites it missed
  the declared brand colour once out of three, so a mismatch is a signal to look, not a failure.
- The tokens it writes are compared against the colour the page declares for its own brand
  variable, because that declaration is what a reader sees, not our guess about it.
- Style Dictionary builds our theme from tokens we accept. `designlang` only proposes them.
- Nothing about the run is sent anywhere except the request for the page itself.

## Rejections

- No usable browser: the CLI stops before extracting. We did not test that path, so this document
  makes no claim about its message.
- A private or signed-in page: not reachable, and not attempted.
- A token file whose `$metadata.version` disagrees with the CLI: reported, not silently accepted.
  Measured runs wrote `version: 7.0.0` while the CLI was `13.4.1`; the metadata is the generator's
  own field and it lags the package version.

## Measurement

Measured 2026-12-05, each site one run, wall clock around the process:

| Site             | Tokens | Run      | designlang primary | Page's own brand colour | Match                              |
| ---------------- | ------ | -------- | ------------------ | ----------------------- | ---------------------------------- |
| law-cinematic    | 91     | 2,845 ms | `#C08A4E`          | `--brass: #C08A4E`      | exact                              |
| dental-cinematic | 125    | 2,775 ms | `#3C7266`          | `--green: #2F5D53`      | no, it picked `--green-2: #3C7266` |
| salon-kade       | 128    | 2,776 ms | `#96461A`          | `--accent: #96461A`     | exact                              |

2 of 3 exact. The miss is the one page that declares two greens: the tool chose the lighter
variant as the action colour. That is a known limit of the extraction, not an error in the
measurement: `dental-cinematic` declares `--green: #2F5D53` and `--green-2: #3C7266`, and the
tool reported `--green-2` as the primary. Recorded so a future run that reads `--green` is
recognised as a change in the tool, not as our own drift. Before: 0 measured runs. After: 3 runs, 344 tokens, 2 exact
primary colours, median run 2,776 ms.
