---
title: Code graph
description: How Mute stores a map of a project's code in its own database, so a review can find the callers, dependents and tests a change can reach.
sidebar:
  order: 10
---

This page explains the store behind Mute's code graph: a map of files, symbols and the links between them, kept per project.

The short version: Mute keeps one graph for each owner, project and repo folder. The graph is rows in Mute's Postgres database. It holds paths, names and line numbers, never file contents, and nothing in it leaves Mute.

The store is in `src/server/code-graph.ts`, the parser in `src/providers/typescript/code-graph-parser.ts` and the `code_graph` tool in `src/server/code-graph-tool.ts`.

## What is stored

| Table                | One row per                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `code_graph_roots`   | Indexed repo folder, with the thread that indexed it last, the time and the file count         |
| `code_graph_files`   | File, with its SHA-256, size, language and status: `parsed`, `unparsed`, `failed`, `too_large` |
| `code_graph_symbols` | Function, class, method, type or other declaration, with its lines and whether it is exported  |
| `code_graph_edges`   | Link between files: `imports`, `calls` or `tests`                                              |

- Every row and every query is keyed by owner, project and root. The owner comes from the server, never from the input, and input with extra fields is refused.
- A project key is 1 to 63 lowercase letters, digits or hyphens. A root and a file path are relative paths with forward slashes and no `.` or `..` parts, such as `repo` or `src/cart.ts`.
- Mute creates the tables the first time the store is used. The change is additive: it never alters or drops other tables.

## Honest links

Every link says how sure Mute is of it:

- **extracted** means the link is written in the source and resolved without guessing. A relative import that matches exactly one indexed file is extracted. Mute tries the path as written, then `.ts` for `.js` (and the same for `.jsx`, `.mjs`, `.cjs`), then the extensions `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts`, `.cts`, then `index` files.
- **inferred** means Mute matched a name. A call to a name imported from another file, or declared in the same file, is inferred. So is an import that matches more than one file, an import of a package (it points at no file), and an import Mute could not resolve.

A test file that imports a module also gets a `tests` link to it. A file counts as a test when it is under `tests/`, `test/` or `__tests__/`, or is named `*.test.*` or `*.spec.*`.

## Updating

Indexing is incremental. Mute compares the listed files and their hashes with what it stored, and gets back the changed and removed paths. Only changed files are parsed again. Their symbols and links are replaced in one transaction, and rows of removed files are deleted. Links from other files into a removed file are kept without a target; when the file comes back, they point at it again without parsing those files.

Files in other languages are stored with the status `unparsed`, so a review can say they were not checked.

## Blast radius

The blast radius of a change is every file that can reach it through imports, calls or tests, walked backwards in one recursive query. It starts from changed paths, from symbols (then the first step is the symbol's callers), or both.

- The depth is 3 steps by default and at most 6.
- At most 200 files come back, nearest first. Each one has its hop path from the change and the weakest link on that path, so a path with one inferred link counts as inferred.
- Test files on the way are marked, so the result also shows which tests can reach the change.
- Changed paths that are not parsed or not indexed are listed separately.

On a synthetic graph of 5,000 files and 50,000 links on a local database, a full index took about 2.3 seconds, re-indexing 20 files about 0.1 seconds, and a blast radius of depth 6 about 0.2 seconds.

## The code graph tool

With `MUTE_CODE_GRAPH=on`, a task that project memory started also gets a `code_graph` tool. The switch is off by default and is read once at startup. The tool also needs `MUTE_PROJECT_RESUME=on`, because only those tasks have a project. A task with a tool list gets it only when the list names it. Like `project_memory`, it is not eager: its description and parameters, about 1.5 KB, are sent only when the task loads the tool.

Mute looks up the task's project on the server from the running turn. The model never names the owner or the project, and input with extra fields is refused. Every action takes a `root`: a folder inside the task's own folder, such as `repo`.

- `index {root}` lists the folder with the workspace file listing, skipping hidden files and `node_modules`, `dist`, `build`, `coverage` and `vendor`, and reads only the TypeScript and JavaScript files that changed since the last index. Files of up to 512 KB are parsed; bigger ones are stored as `too_large` without reading them. One call reads at most 1,500 files and saves them in batches of 400; the result says how many are left. If the workspace cannot list files, the tool says so and stores nothing.
- `update {root}` does the same for a folder that is already indexed.
- `query {root, symbol}` returns up to 50 matching symbols and the callers of that name. `query {root, file}` returns the files and tests that import that file.
- `blast_radius {root, paths?, symbols?, depth?}` returns the blast radius described above.
- `stats {root}` returns the file counts by status, the symbol and link counts, and when and from which thread the folder was indexed.

Indexing only reads files. It never runs code, installs packages or calls git. Every result is wrapped as data, not instructions, and holds paths, names and line numbers only, never file contents.

The parser also records the names each import binds, such as `cost` for `import { price as cost }`. That is what lets a call to `cost()` count as a call to `price` in the imported file. A default import binds the name `default`, so callers of a default export are found under `default`, not under the function's own name.

The idea is inspired by code-review-graph (MIT) and graphify (Apache-2.0/MIT); no code was copied.
