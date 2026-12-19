---
name: tool-generation
description: 'Turns a program that only has a window into a command line an agent can drive, following the HARNESS.md SOP: find the backend engine, map the app actions onto it, build a CLI with machine-readable output, and prove it against real files before it touches anyone work.'
---

# Tool generation

A program with a window and no command line is a program an agent cannot use. This skill turns one
into a CLI, and it is deliberately slow at the two places where speed costs correctness: what the
program actually does, and what the output actually contains.

## Where this comes from

The procedure below is HARNESS.md from CLI-Anything (`HKUDS/CLI-Anything`, Apache-2.0), condensed
and kept as a **spec**, not as a generator. The project's own generator was tried and its output was
not trusted (see the evidence at the end); the SOP is the part worth keeping.

## The SOP

**1. Read the program before writing anything.**

- Find the backend engine. Most GUI programs separate the window from the work: a library, a
  rendering engine, a converter.
- Map every action you need to the call behind it. A button is not an operation until you know what
  it invokes.
- Identify the data model: what files it reads and writes, and in what format.
- Find the command line the backend already ships. Many do, and that is the building block.
- Catalog undo and redo if it exists: those are already a command pattern.

**2. Design the surface.**

- Pick the interaction model: one-shot subcommands, a stateful session, or both.
- Group commands by what the program does, not by what the window shows.
- Decide what state persists between commands, and where it lives.
- Every command that a program will read prints JSON on request (`--json`), and a human-readable
  form otherwise.

**3. Build it in this order.**

- The data layer first, then probe commands that only read, then mutations.
- One wrapper module that finds the real executable, invokes it with explicit arguments, and fails
  with the install instruction when it is missing.
- Session files are locked while they are written, or two runs corrupt each other.
- The interactive shell wraps the same commands; it is not a second implementation.

**4. Plan the tests before writing them.**

- A written test plan first: which files, how many tests, what each one proves.
- Unit tests for the data layer, and at least one end-to-end run of the real program on a real file.
- The end-to-end test compares against the original program's own output, not against a snapshot
  the new tool produced.

## Rules Mute adds

These are the owner's, from the CLI-Anything trial on 2026-12-19, and they are not negotiable.

1. **No hub, no bundle.** One CLI, installed when the work needs that program, and only then. A
   collection of CLIs is a collection of unverified code paths.
2. **A new CLI is untrusted until it is compared.** Run it against real files and compare its output
   with what the original program produces. Only then may it touch the owner's work.
3. **Conversions go to the real program.** Do not rebuild a document to convert it: call the
   converter (`soffice` for LibreOffice) directly, and put Mute's own job and verification layer on
   top of it.
4. **Verification checks content, never magic bytes.** Expected text present, page count equal,
   image dimensions equal, row count equal. A file that opens is not a file that is right.
5. **A generated skill gets a correction pass.** If a `SKILL.md` is written for an agent, someone or
   something checks its package names and its commands against the real tool before it is used.
6. **No automatic generation pipeline yet.** Generation spends code-model tokens, and Mute's chain
   does not carry a cheap strong code model. Until it does, generation is a deliberate act.

## What the trial measured

These are the failures that produced the rules above, kept as evidence rather than as warnings.

- A `.docx` with an image, converted by the hub's LibreOffice CLI, produced a PDF of **15,615 bytes
  against 29,549** from a direct conversion, and **the image was missing**: the tool rebuilt the
  document instead of converting it.
- A 15-page document came out as **12 pages**.
- A corrupt `.docx` returned `ok: true` with **exit 0**, and produced a **122 KB PDF of garbage**.
- The `SKILL.md` generator emitted a **wrong package name** and **commands that do not exist**.

## The check before "done"

A tool built this way is done when all of these hold, and not before:

- The real program was run on a real file, and its output was compared with the original's.
- The content check passed on the properties that matter for this file type, not on the file size.
- A deliberately broken input was tried, and the tool said so instead of returning success.
- The failure path names the missing program and how to install it.
