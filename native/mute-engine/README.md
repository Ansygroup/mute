# native/mute-engine

The Mute kernel: a std-only Rust process, zero dependencies, one JSON object
per line in and one per line out. `src/main.rs` is the protocol server; the
modules under `src/` are the router, the bounded cache, the reference index,
the durable ledger, the instant-reply layer, the provider registry and the
HTTP driver. The TypeScript side reaches it through
`src/server/engine-connect.ts`, behind `MUTE_NEW_ENGINE=1`.

## The known lane, and where its data lives

`instant.rs` classifies a message as Known only when it asks for status:
"كم ملف", "وين وصلت", "حالة", "status", "how many files". That lane answers
without a model, which is the whole point of it: a deterministic hit costs
nothing and cannot hallucinate.

Three facts decide how it is fed.

1. **The matcher has no precision floor.** `index.rs` scores a line by how
   many query tokens it shares, with no IDF and no minimum, so one shared
   token is a hit. "what is my status" matches every line containing "my".
2. **A miss used to answer for the person.** The kernel replied
   "Not in known memory yet." on a known-lane miss, and the adapter showed it
   as the answer, so a miss replaced a model answer with a fixed sentence and
   the person could not tell the difference.
3. **The index is built once, at boot.** `main.rs` builds it with
   `Index::build(vec![])` and the line protocol has no command to load or
   update one. Any corpus therefore needs an export to a file the kernel reads
   at startup, plus a restart when it changes. That is the real cost of every
   candidate corpus, not the search: a query is a handful of hash lookups.

So the kernel does not hold the record. On a known-lane miss it reports
`abstained` with no text, and the server answers the question from the corpus
it already keeps and already searches without a model: `memory_episodes`,
ranked full text over the owner's own turns, with its own budget and its own
retention. Only a real word match answers; the recency fallback is not an
answer to a question. When the record has nothing, `engine-connect.ts`
returns null and the existing path answers, which is where the person was
before this lane existed.

### Corpora considered, and why the kernel holds none of them

- **Memory notes** (`memory.ts`, five areas, 256 KB cap). The only corpus that
  already produces `Doc{source, lines}` through `indexLines()`, and it is
  small. Ruled out as a kernel index because it is prose about the person and
  the matcher would answer a status question with a preference.
- **Vault** (`vault.ts`). Ruled out, permanently and not for cost: values are
  sealed and opened only through a grant and an audit path. An in-memory token
  map in a second process, matched on one shared token, would put a login or a
  card into a reply.
- **Skills** (`skills/`, three shipped, up to forty learned). Small and
  curated, but it answers "can you make a video", which this lane is never
  asked.
- **Documents the person gave it** (`artifacts`). Metadata only in the
  database; contents are files with no extraction into any index. The most
  expensive option and the least reliable.
- **Schedules** (`schedules`, `schedule_runs`). Tiny and its lines look like
  the answers this lane is asked for, but `next_run_at` changes on every run,
  so a boot-time snapshot is wrong within a day.
- **Episodes** (`memory_episodes`). Live, ranked, already model-free, and in
  Postgres where the kernel cannot reach it. This is the one the server uses.

## The design: the room, not the Windows and Linux uploads

Two branches, `muse/windows-design-20261227` at e51f653 and
`muse/linux-design-20261227` at 908d244, both one commit off db7d511, each
add a self-contained directory (`mute-windows/`, `mute-linux/`, 53 and 54
files) holding the local trial verbatim, a std-only Rust crate that serves a
single page on loopback, and that page, `source/src/ui.html`, 229 lines.

That page is not the approved surface, and the decision here is that it is
not adopted. It carries none of it: a grep across both branches for
`room.css`, `GlassSurface`, `glass-scrim`, `data-surface`, `room-base`,
`brand-glyph`, `Geist` and `orbit__band` returns zero files. What it has
instead:

- A lit ground: three coloured radials over a navy ramp, `#08111f` to
  `#071423`, with blue `rgba(47,110,220,.42)` and teal
  `rgba(20,150,140,.34)`. This crate's surface is `#08090b` with no sun and
  no default light source.
- Its own palette: `--glass:rgba(18,28,44,.58)`, `--edge:rgba(190,216,248,.28)`,
  `--blue:#5ea8ff`, `--teal:#3fd6c0`, `--amber:#ffb648`. The system has no teal,
  and its one warm light is the Orbit at `#ffb055`.
- `font-family:"Segoe UI",system-ui,...`, where the system is one typeface and
  this repository's is Geist.
- A three-card scene, `grid-template-columns:1fr 1.65fr 1fr` with side cards
  at `translateY(44px) scale(.965)` and a blue dashed connector across them.
- The mark redrawn as five coloured CSS bars (`--blue`, `#7cc0ff`, `--teal`,
  `#ffd08a`, `--amber`) instead of the artwork's own path data.
- The engine's own debug line still printed under every answer,
  `outcome=… · route=… · instant=…`, and a background image dimmed once
  globally rather than derived per surface.

Two designs exist for this product. The room is the one being built: the
approved files are `room.css`, `glass-surface.tsx`, `brand-liquid.tsx` and
`glass-scrim.ts`, and every screen is judged against those and nothing else.
Nothing from either branch is in this base; the engine half of both is this
crate with its module paths rewritten (`crate::engine::x` for `crate::x`),
which the base already has.

## Building a single binary without a toolchain (a method, not adopted code)

The Windows upload produces an `x86_64-pc-windows-gnu` binary on a Linux
machine with no mingw and no toolchain install, and the method is worth
keeping even though the code it builds is a trial harness rather than this
product. `source/build-windows.sh`:

1. Generate import libraries with `llvm-dlltool -m i386:x86-64` from five
   `.def` files covering only the symbols the linker asked for: kernel32,
   ntdll, ws2_32, synchronization, msvcrt.
2. Create empty archives for the libraries Rust expects but does not use
   here: dbghelp, gcc, mingwex, pthread, user32, userenv.
3. Compile a minimal CRT startup (`crt.c`) and an unwind stub (`unwind.c`)
   with `clang --target=x86_64-pc-windows-gnu`, archive them as
   `libmingw32.a` and `libgcc_eh.a`, and build with panic set to abort.
4. Link with `rust-lld`, found under `~/.rustup`, as
   `CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER`.

**The unverified part, named:** the resulting executable was never run. There
was no Windows and no Wine on the machine that built it, so it was verified
only as `PE32+ executable (console) x86-64`, with system DLL imports and the
expected strings inside. The minimal CRT startup is the risk: it is the first
thing that would fail, and it would fail on a real Windows machine rather
than here. Any use of this method for a shipping artifact starts by running
the binary on Windows.
