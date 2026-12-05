---
title: Live transcription
description: Turn speech into text while you talk, and keep the result as a Markdown note.
sidebar:
  order: 13
---

Live transcription writes down what it hears while you are still speaking. Open **Transcribe** in the sidebar, press **Start listening**, and lines appear as they are recognized. **Stop and save** ends the session, and **Download note** saves the whole transcript as Markdown.

## What it needs

A speech service, set up in **Settings → Voice & audio**. Two kinds work:

- **On your computer.** whisper.cpp, with `NOD_WHISPER_CPP_BIN` pointing at the binary and `NOD_WHISPER_MODEL` at a model file. Audio never leaves the machine.
- **A connected service.** The cloud speech providers Mute already offers. The audio for each window is sent to that service.

Without either, starting a session says that live transcription needs a speech service and nothing is recorded.

## How it hears you

The microphone is captured in windows of about four seconds, with one second of overlap. The overlap is there so a word split between two windows is still recognized, and it is removed before the line is shown, so you never read the same words twice. Lines are timed from the start of the session.

## What it saves

The downloaded note is Markdown with frontmatter (`title`, `started`, `ended`, `source`, `tags`), so it opens as a note in an Obsidian vault or any editor that reads frontmatter. The body is a heading, then one bullet per line with its timestamp.

Sessions live in the running app only. Stopping ends the recording, nothing is written to disk until you download the note, and a session that is never downloaded is gone when Mute restarts.

## Limits

- A session stops accepting audio once it is stopped; a later window is refused rather than added.
- Only a few sessions are kept in memory at once, so start a new one for a new conversation.
- The transcript is what the speech service heard. Names and unusual words can come out wrong, and this page does not correct them.

Live transcription is separate from the [receptionist demo](/use/receptionist-demo/), which answers callers from one sample business's facts. Both use the same voice setup.
