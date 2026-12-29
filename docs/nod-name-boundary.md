# The old name: what stays, what becomes Mute, and what needs a migration

The counter (`scripts/nod-sweep.mjs`) counts one thing: occurrences of the old name under a rule it
writes down. That number is a ceiling, not a work queue. This page is the work queue. It classifies
every occurrence the counter still finds, so the next person does not spend a night rediscovering
that "movable" and "safe to rename" are different sets.

Measured on `main` at `9ca08d73a`, with the repository's own counters and no other method:

| measure                                   | occurrences | files |
| ----------------------------------------- | ----------- | ----- |
| the counter's total                       | 2,836       | 329   |
| of which the counter calls _required_     | 1,171       |       |
| of which the counter calls _action names_ | 436         |       |
| of which the counter calls _movable_      | 1,229       |       |

`scripts/old-name-ceiling.mjs` permits 2,865 across 332 files. Three files it still lists now hold
nothing, so the list can shrink by three. The ceiling falls freely; it only refuses to rise without a
reason, and every entry carries one.

The counter sees the word only where the source gives it a boundary. One shape escapes that: an
escape that renders as whitespace in front of the word, where the character before it is the escape's
own letter. `scripts/old-name-escaped.mjs` counts that shape on its own list, 2 of 2 permitted across
2 files, so the ceiling's number does not move when that rule widens. Neither counter can see a name
assembled at run time from data: an environment variable, a config file, a release manifest or a
database row.

## The five classes

The counter's three columns are a measurement. These five classes are the decision, and they cut
across the columns: the legal lines sit inside _required_, and the migration sits inside _movable_.

### 1. Legal, 21 occurrences: stays

`LICENSE`, `NOTICE`, `THIRD-PARTY-NOTICES.md`, and the attribution line in `README.md`. Apache-2.0
requires the notices; a fork that removes them is not a fork any more. Nothing here is a task.

The vendor's own token is a separate matter and not our old name at all: `n8n` appears 1,720 times
in 171 files, of which `desktop/CHANGELOG.md` holds 1,002 and the docs-domain and `$schema` URLs hold 33. It stays where the licence and the provenance need it and where the URLs are the vendor's.

### 2. History, 1,152 occurrences: stays

`desktop/CHANGELOG.md` alone. A changelog is a record of what shipped under the name it shipped
under. Rewriting it does not tidy the repository, it falsifies a record, and the owner decided that.
Nothing in this class is swept.

### 3. Upstream documentation links, 52 occurrences: decided one at a time

Every one is a link to the vendor's docs site. Two kinds live inside, and they are not the same
decision:

- The `$schema` URLs (`docs/public/schemas/**`, `src/shared/app-definitions.ts`) cannot move until we
  host the schema ourselves. Repointing them at a page that does not exist yet breaks validation for
  every app that carries one. This is the last piece of work on this page, and it is separate.
- The prose links in `docs/` convert where they explain _our_ product, and stay where they say where
  this came from. There is no blanket rule in either direction, and a find-and-replace here turns a
  correct document into a false one.

### 4. Migration, 598 occurrences: not a rename

Each of these is a value something outside this repository already holds, or a row this product
already wrote. A rename without a migration breaks it, and the break is silent.

| occurrences | what it is                                                                                                                    | what breaks without a migration                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 436         | Stored action names. An approval or a standing rule is filed under the action name as it was written when the owner said yes. | Every standing grant stops applying, and the owner is asked again for what they already allowed. For an excluded action, a rule could cover a payment. |
| 162         | Stored identities: vault cache and lock keys, analytics keys, database table names, container identity, and the data path.    | Vault entries and app grants read as misses, consent state reads as unset, and an existing install's data becomes invisible.                           |

**How a stored action name migrates.** Writes use the new spelling; every comparison of a stored name
to a live one accepts either. `src/shared/action-name.ts` is the only file that knows the previous
prefix, and the lookups that match a stored row ask it: the approval store, the rule matcher, the
command-bearing action check, the memory-save check and the vault sign-in check. That half comes
first, and it is what makes the rename itself safe.

**The rename of the action names is one batch and cannot be split.** `src/server/composition.ts`
builds the names, and `gates.ts`, `trust-basis.ts`, `trust-jev.ts` and `action-presentation.ts`
classify them. Flip the builder without the classifiers in the same patch and the money gate stops
recognising the action it exists to stop: a standing allow rule could cover a payment. That batch
carries its own test.

**The data path** ships in the same series as the action-name half: the desktop moves its
profile from the folder it used to name to the one it names now, once, and the three model trees move
with it by rename rather than by copy, so no existing install re-downloads a multi-gigabyte tree or
opens on an empty profile.

### 5. Becomes Mute, 1,229 occurrences: the sweep

The counter's _movable_ column, and the number the sweep exists to lower. The allowlist already
files 936 of them as "copy: can be renamed". The rest are identifiers, fixture strings, temporary
directory prefixes and local constants.

Sweep it in batches small enough that a reviewer can hold one in their head, and put the counter's
before and after in each patch. A single 1,229-occurrence patch will be reviewed by nobody and merged
on faith, and that is the failure mode for this kind of change. The three largest files
(`desktop/test/runtime-assets.test.mjs`, `desktop/test/settings.test.mjs`, `tests/approvals.test.ts`)
are test files whose fixtures mirror the runtime's own names, so each needs its suite run rather than
a blind substitution: a fixture that stops matching the code it stands in for turns a passing test
into a test of nothing.

## The residue

After a full sweep, what is left is the sum of four rows on this page and nothing else:

| class         | occurrences |
| ------------- | ----------- |
| history       | 1,152       |
| migration     | 598         |
| upstream URLs | 52          |
| legal         | 21          |
| **residue**   | **1,823**   |

Only the 598 is the old name as identity, each occurrence staying because something is filed under
it. The rest is a record of what shipped, a link to someone else's site, and a licence. If a row
above moves, this total moves with it: it is the sum of the table, never a figure of its own.

## Telling copy from a key

A copy occurrence is safe when nothing outside its own file reads it and no person is meant to believe
it. Attribution sentences and upstream URLs fail the second test; keys, paths and fixtures fail the
first. When a line is both - a fixture that mirrors a runtime constant - it moves with the constant or
it stops testing anything.

## The Windows update path: what the names cost, and what checks the bytes

This one had already gone wrong once. The updater looked for the installer under the old name while
every release published `mute-Setup-x64.exe`, so no published release could be staged; both names now
come from `src/shared/windows-release.mjs`, and so does the executable the updater starts after
installing. That last one was a live defect: it installed `mute.exe` and then started the executable
under the old name, in a detached PowerShell nobody watches, so a successful update closed the app and
never opened it again.

Every published Windows build is also unsigned. `desktop/scripts/build-windows.mjs` signs only when
`MUTE_RELEASE_BUILD=true`, and nothing in `windows-build.yml`, the package scripts or the release path
sets it, so the manifest each release publishes carries `"signing": { "mode": "unsigned" }`. The
updater used to require a signature by `n8n GmbH` regardless, which rejected every release this
project has ever published: staging deleted the verified installer and threw, and the app offered an
update it could never install.

The manifest now says how a release is signed and the updater follows it. `artifact-signing` means the
installer must carry the publisher certificate and is checked as before. `unsigned` means there is no
publisher to check, and what integrity rests on is exactly this: the installer's sha256 and size must
match the manifest, and that manifest arrived over TLS from the release in the pinned repository,
`Ansygroup/mute`. Nothing binds those bytes to a publisher, so a compromised release account can
publish anything. A build that says neither is refused rather than falling through to a check that can
never pass.

## The order of work

1. The migration: stored action names matched under either spelling, and the data path moved once.
   Landed before anything else, because a path rename without it is a re-download.
2. This page, so the numbers are legible to whoever picks the work up next.
3. The movable sweep, in batches, so a failure names one batch.
4. The doc prose links, decided line by line.
5. The action-name rename as one atomic batch, with its test.
6. `$schema` last and separate, once a Mute-hosted schema exists.

## How this was classified

Every occurrence was sorted by the token that matched and the line it sat on: required file, upstream
reference, upstream domain, wire name, stored key, path, container, artifact, operating-system
identity, external service, comment, or none of those. The largest buckets were then read line by
line. The counts above are what the rule produced; the reasons are what the lines say.

One thing the counter's rule does not say out loud: it matches action names case-insensitively when it
counts occurrences but case-sensitively when it sorts them, so the 436 in the action-name column are
all uppercase. A lowercase `nod_*` identifier matches the same pattern and is counted as movable -
`nod_locks`, `nod_ci`, `nod_vault` - and those are stored keys and wire names, not copy. They appear
in the migration rows above, which is where a reader looking for work should find them rather than in
the sweep bucket.
