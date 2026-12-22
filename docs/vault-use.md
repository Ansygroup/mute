# Using a saved secret on a website

This page describes how a saved secret should be used to sign in on a site: what
types it, what is recorded, when the owner is asked first, and which rule decides
whether the use is allowed at all. It is a design. Nothing here is implemented,
and no cost is measured because no code exists to measure.

## What exists today

- Values are sealed with AES-256-GCM, a random 12-byte nonce per value, a 16-byte
  authentication tag, and associated data binding the value to its owner, origin
  and row id (`src/server/vault-crypto.ts:3-15`, `src/server/vault.ts:371-376`).
- The 32-byte key comes from `MUTE_VAULT_KEY`, else the macOS Keychain entry
  `master-key-v1`, else a `master-key` file under the data root whose directory
  must be mode 0700 (`src/server/composition.ts:390-394`,
  `src/providers/keychain/key-store.ts:23`, `src/providers/filesystem/key-store.ts:15-30`).
- A sealed key-check row makes a wrong key fail loudly rather than decrypt garbage
  (`src/server/vault.ts:190,231`).
- A secret can be captured from a message (`src/server/vault-use.ts:18`), and a
  card can be used to pay (`createVaultUses`, table `vault_payments`).

The gap is the hand: there is no tool that opens a site and types a saved secret,
no approval step, and no rule saying which secret may be used where. Measured on
the running instance: `vault_entries` 0, `vault_cards` 0, `permission_rules` 0,
`app_connections` 0, `vault_app_grants` 2, `vault_uses` 0.

The encryption is not part of this work. It stays as it is.

## 1. The tool that types the secret

One action, `fill`, with two inputs: the entry id and the browser tab id.

The value is read inside the browser adapter, typed into the focused field, and
dropped. It never enters the model context, the tool result, the transcript, the
tool event, or the server log.

What is recorded, and where:

| Fact                                   | Recorded | Where                                              |
| -------------------------------------- | -------- | -------------------------------------------------- |
| entry id, origin, field count, outcome | yes      | `vault_uses` row, one per attempt                  |
| the typed value                        | never    | not written anywhere                               |
| the value in the tool result           | never    | the result carries `{ok, fields, origin}`          |
| the value in the model's prompt        | never    | the tool result is what the model sees             |
| the value in a log line                | never    | the adapter logs the entry id and origin only      |
| the value in an error message          | never    | errors name the field and the reason, not the text |

Rules the implementation must hold to, each of which a test can check:

- The tool result type has no field that can carry the secret.
- A log assertion fails the build if the sealed plaintext appears in a log line,
  a transcript row or a tool event during the fill test.
- A fill on a page served over plain HTTP outside the local network is refused,
  and so is a field that asks for another site's secret.
- The buffer that held the value is overwritten after typing, not merely dropped.

## 2. The approval gate

An entry records the sites it is for. A fill on one of those sites needs no new
approval. A fill anywhere else stops before typing and asks the owner.

- The request is stored with the entry id and the exact origin, and nothing else.
- The answer is bound to that pair. Approving one site does not approve another,
  and does not approve a different entry on the same site.
- The approval expires: single use by default, with a time-boxed option.
- The tool returns an approval link and does nothing else. A second attempt
  re-checks the stored answer rather than trusting the caller's claim that it
  was approved.

The ask appears in two places, and the split is deliberate:

- A message in the conversation names the site and what is being asked for, and
  carries one link.
- The link opens a decision page in the app, and the decision is made there.

The decision is written to the database against the entry id and the origin. It
is never read from the text of a message, so nothing typed in a conversation can
count as an approval, and a decision already given can be withdrawn from the same
page.

## 3. The permission rule

One row per (owner, entry, origin) that permits the `fill` action, default deny.
The check is the intersection of that row with the entry's own site list, so a
rule cannot widen an entry beyond the sites it declares.

Rules are read at the moment of use, not cached at start, so revoking a row takes
effect on the next fill. A fill with no matching row is refused with the same
message an unknown entry gets, so the reply does not reveal which secrets exist.

## What this does not cover

- Nothing here creates an account, accepts terms, or pays.
- A site that asks for a one-time code is out of scope for this page; the code
  path is a separate decision.
- Multi-step sign-ins (username on one page, password on the next) are handled by
  the same action if the tab is on the same origin, and refused otherwise.
