# Mute UI locales

Mute is for everyone, in every language. Arabic is one locale among many;
English is the source language, not a privileged UI.

**Layout decision (Ansy, 2026-12-25): LTR layout only.** Locales change
language and formatting; they do not mirror layout. There is no RTL work
in this foundation and `dir` is always `ltr` (see `src/shared/locale.ts`).

## Shape

- One PO catalog per BCP 47 locale: `src/web/locales/<locale>/messages.po`.
  Wave 1: `en` (source), `ar`, `es`, `fr`. `en-XA` is a generated
  pseudo-locale for QA (accented, ~40% longer) and is never offered.
- `manifest.json` lists locales, the source files the extraction gate
  scans, and stylesheets counted by the report-only LTR layout audit.
- Gate: `pnpm run i18n:check` (`scripts/i18n-check.mjs`, no dependency).
  It fails on missing/stale msgids, placeholder mismatches, a hand-edited
  pseudo catalog, or a source string that no longer exists in code.
- Author rules: full sentences, no concatenation, named placeholders,
  safety strings (anything the user consents to) come from catalogs in the
  UI locale, never from the model. Identifiers, `NOD_*` env vars and
  attribution are never translated.

## Advertising gate

No locale is listed in the UI, docs or installer until its safety strings
are 100% translated and human-reviewed and the UI is at least 95%
translated. Wave-1 catalogs here are marked `fuzzy`: drafts, not shipped
claims. Today they cover the welcome step only.

## Lingui: decided, not yet added

Lingui is the chosen library (ICU MessageFormat, PO catalogs, source-text
extraction). Its LICENSE was read primary-source on 2026-12-25
(lingui/js-lingui `LICENSE` at main): MIT. No dependency is added in this
batch because adding `@lingui/*` needs a lockfile update and a macro-plugin
spike against Vite 8 / React 19 with a measured bundle delta in CI; that
spike is the next batch, and this foundation (catalogs, gate, resolver)
is exactly what it will consume. Until then the gate above is the
extraction check, as a script — no workflow file is touched.
