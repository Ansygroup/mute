---
title: Receptionist demo
description: Try a voice receptionist that answers only from one sample business's facts and hands off when it isn't sure.
sidebar:
  order: 12
---

The receptionist demo shows how a Mute voice agent can answer callers for a business. It uses one fictional business, **Sample Harbor Dental**, and answers only from that business's facts: its hours, services and prices, address and a few owner-written answers. When the facts don't cover a question, it says so and passes the question to the team.

The demo is off by default. It doesn't call anyone, publish anything or use a phone number.

## Turn it on

Start Mute with `MUTE_RECEPTIONIST_DEMO=on` in its environment, then open **Settings → Voice** and choose **Try sample** next to **Receptionist demo**. The demo opens in a small panel and loads only when you open it.

You can type a question or tap a suggestion. **Talk** records a question with your microphone when voice input is set up. **Speak replies aloud** plays each answer when a voice is set up. Free voices in **Settings → Voice** run on your computer: whisper.cpp turns speech into text and Piper speaks the answer.

## What it will and won't do

The receptionist:

- says first that it's an automated assistant;
- answers in one or two short sentences, only from the business facts;
- hands off when you ask for a person, want to leave a message or book, or when the facts don't answer the question.

It never invents facts. The model must name the facts it used. Mute hands off instead of answering when the model names no facts, names facts that don't exist or gives a number, such as a price or an hour, that isn't in those facts. It also hands off for medical, legal, financial or emergency questions, payments, and anything other than answering. If the model can't be reached, it hands off too.

Speak replies aloud only plays answers the receptionist gave in this session.
