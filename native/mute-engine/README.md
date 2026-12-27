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
