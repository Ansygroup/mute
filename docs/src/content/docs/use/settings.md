---
title: Settings
description: The twelve sections of Settings, what each one holds, and how a change is saved.
sidebar:
  order: 9
---

Settings opens over the app. The sections are listed down the left, and choosing one shows that section alone, so you never scroll past settings you were not looking for. Every change you make is held until you select **Save changes**; leaving with a change still held asks **Save your changes?** and offers to save or discard it. The unsaved changes are listed there by name.

| Section        | What it holds                                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Agents         | How many parts of a task run at once, the spend cap for one run, browser windows, what is running now, and what an agent may use   |
| Skills         | The task guides Mute can follow, and where each one came from                                                                      |
| General        | Font size, theme, date and time format, time zone, and on the desktop app whether Mute opens at login and keeps the computer awake |
| Notifications  | Notifications and their sound, browser notifications, and quiet hours                                                              |
| Models         | Model connections, and which model answers                                                                                         |
| Voice & audio  | The voice for spoken replies, free voice downloads, and the speech services behind them                                            |
| Memory         | What Mute remembers about you and your work, by how sure it is                                                                     |
| Rules          | Which actions run without asking, and which always ask first                                                                       |
| Computer use   | Whether Mute may control apps on the desktop app's computer                                                                        |
| Connections    | Chat apps, apps, and model providers                                                                                               |
| Privacy & data | Sharing usage data, sharing conversation traces, and removing all data                                                             |
| About          | The version, the keyboard shortcuts, and where the community is                                                                    |

## Agents

**Parts at once** sets how much of one task Mute may work on at the same time, **Spend cap for one run** stops a run that costs more than the number you set, and **Browser windows** limits how many browsers one task may open. **Running now** lists the work in flight. Under **What an agent may use**, each row names the setting that decides it: **Rules** for the actions it may run, **Computer use** for apps on this computer, and your approval for the files it can read.

## Skills

A skill is a task guide Mute loads when a task needs it. This section lists the guides that ship with Mute and any you added, shows where each came from, and lets you remove one. See [Skills](/how-it-works/skills/) for what a guide contains and how Mute chooses one.

## General

Font size, theme, the date and time format, and the time zone all apply to the whole app. On the desktop app, **Open at login** starts Mute when you sign in, and **Keep this computer awake when plugged in** keeps scheduled work running while the machine is on.

## Notifications

Notifications are silent unless you turn on **Play a sound**. On the desktop app the switch is the app's own; in a browser it is the browser's permission, and turning it off there cannot be undone from inside Mute. **Quiet hours** hold notifications back overnight; see [Quiet hours](/use/schedules/#quiet-hours) for the default window and what still gets through.

## Models

Model connections, the model that answers, and the free-tier choice. See [Models](/connect/models/) for each provider, what it costs, and how a connection is checked.

## Voice & audio

**Voice input** is off by default. Nothing listens, records, or downloads voice files until you turn it on here, and setup never listens. Mute does not ask again; change the switch here any time. The rest of this section is the voice for spoken replies, a one-time download for the free voices, and the speech services a connection brings in. See [Listen to audio](/use/chat/#listen-to-audio).

## Memory

What Mute has learned about you and your work, grouped by how sure it is. See [Memory](/use/memory/).

## Rules

A rule names one action, optionally one command, and says whether it may run without asking or must always ask first. A rule that always asks wins over one that allows. An action that cannot be undone always asks, whatever your rules say: a rule can require a question, but it cannot lift one. See [Approvals](/trust/approvals/) for what the model checks before an action runs.

## Computer use

Whether Mute may control apps on the computer the desktop app runs on. Computer use needs the desktop app: the web app has no screen to control, and the Flatpak build's sandbox cannot reach other apps.

## Connections

**Chat apps** for Telegram and WhatsApp, **Apps** for the services Mute connects to, and **Model providers** for the accounts behind a model connection. See [Channels](/use/channels/) and [Apps](/connect/apps/).

## Privacy & data

**Share usage data** and **Share conversation traces** are separate switches, both off until you turn them on. **Remove all data** deletes this installation's data, including what Mute remembers. See [Privacy](/trust/privacy/) for what leaves the machine and who decides it.

## About

The version, the keyboard shortcuts, and links to where other people using Mute are. **Replay onboarding** is in the menu at the top of Settings, and it walks through setup again without changing your connections.
