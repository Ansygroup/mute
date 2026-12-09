# security-audit skill

- Source: https://github.com/cloudflare/security-audit-skill
- Commit: b76cf16b6b6b9d386f37ca15dbc8b4d292c9a7f6 (2026-12-09)
- Vendored: 2026-12-09
- License: MIT (see LICENSE in this directory)

`src/runtime/skills/security-audit/` holds `skills/security-audit/` from that commit, copied
byte for byte. Nothing in it is edited here: an audit tool whose own files were changed could not be
replaced by a newer upstream release without losing the change. Any adjustment for this runtime
belongs in a layer above it, not in the copied files.

`VENDOR.json` in that directory is the only file this repository adds: it carries the provenance
into the skill catalog. `CHECKSUMS.sha256` in this directory lists the sha256 of every copied file,
and `tests/security-audit-skill.test.ts` fails when a file is missing, added or changed.

## Replacing it with a newer upstream commit

1. Pick the upstream commit and copy its `skills/security-audit/` over the directory, deleting files
   upstream deleted, and keep `VENDOR.json`.
2. Update the commit and date in `VENDOR.json` and in this NOTICE.
3. Regenerate `CHECKSUMS.sha256` from the new files.
4. Run `pnpm exec tsx --test tests/security-audit-skill.test.ts`.

## The scan baseline

`tests/skill-scan-baseline.test.ts` scans every guide for tool names the runtime does not have. The
upstream guide trips that scan 23 times, and all 23 are the same false positive: the guide writes
JSON field names and its own script filenames in backticks (`needs_validation`, `source_ref`,
`out_of_scope`, `advise.cjs`), and the scan reads a backticked word as a tool name. None of them is a
tool call.

`tests/skill-scan-baseline.json` records `security-audit: 23` for that reason. The baseline is the
mechanism the repository already uses for a guide that was installed before the scan existed, and it
only allows what was reviewed: a newer upstream commit that adds a real tool reference would raise
the count and fail the test, and the entry would have to be reviewed again.
