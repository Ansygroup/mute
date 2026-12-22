# Upstream

Mute is a modified fork of **n8n-io/nod** (https://github.com/n8n-io/nod), licensed
Apache-2.0, Copyright 2026 n8n GmbH.

|                               |                                                                         |
| ----------------------------- | ----------------------------------------------------------------------- |
| Upstream repository           | https://github.com/n8n-io/nod                                           |
| Commit this fork started from | `4178ac0f7e712dd3c1e392e0161aec81af8beb64`                              |
| That commit's date            | 2026-11-27 19:38:26 +0100                                               |
| That commit's subject         | fix(chat): drop the New messages line when every message is new (#1611) |
| Fork tag in this repository   | `upstream-fork-point`                                                   |
| First commit of this fork     | `754e39a3ed670f0547bae97e95a69b6c78420c1c`, 2026-11-29                  |

The tag `upstream-fork-point` marks the last upstream commit before this fork's own
history begins, so `git log upstream-fork-point..HEAD` is exactly what this fork changed.

## What changed

The license and the copyright lines are kept as they were: `LICENSES/Apache-2.0.txt` is the upstream
Apache-2.0 text and `THIRD-PARTY-NOTICES.md` carries the upstream notice plus one line recording that
this is a modified version and what was removed (the GPL-3.0 local-speech folder).
Every file this fork edits keeps its upstream header.

The visible product is Mute. The upstream product's name and marks are not used in the
interface, the documentation or the product name, which is the part of the licence that
is not ours to use. Internal file names, environment variable prefixes inside the code
and the data directory keep the upstream spelling where renaming them would collide with
every future upstream change; where a name is part of the installation surface it is
being renamed with a migration, and `THIRD-PARTY-NOTICES.md` records the modification either way.

## Keeping a copy

Apache-2.0 does not require a copy, but a fork that depends on upstream staying online
should not depend on it. A complete bundle of this repository, history included, can be
made and verified with:

    git bundle create mute-mirror.bundle --all
    git bundle verify mute-mirror.bundle

That file restores a full clone with `git clone mute-mirror.bundle mute`.
