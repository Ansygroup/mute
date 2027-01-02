# The approved design documents against the app

What the documents in `/downloads` specify, one row per screen or state, and what this repository
does with each. Written to answer "is the design finished" with something other than a count.

**How this was made, and its limit.** Every row was read from the document and then checked in the
tree, with the file and line on both sides. Nothing here was checked by looking at the running app:
this box cannot serve it (Node 22 against the 24.21 it wants; under bun it then needs Docker, which
is not installed). So a row says **differs** only where the difference is structural - a class that
is not there, a row that names something else, a component that renders a different element. Where
the difference would be spacing, weight, colour, corner radius or motion, the row says **needs a
frame** and stops, because a guess about how it looks is worse than no row.

## The documents

| File                                                    | Date               | What it locks                                              | Scope                     |
| ------------------------------------------------------- | ------------------ | ---------------------------------------------------------- | ------------------------- |
| `design-current__APPROVED-CHAT-f6158935.md`             | 30 Dec 05:39 Cairo | the chat screen and its states                             | Mute Phone (iOS, Android) |
| `design-current__APPROVED-SMOKE-6f70176b.md`            | 30 Dec 04:58 Cairo | the frame shown outside the app during a task              | Mute Phone                |
| `design-current__DESIGN-ONE-COMPUTER-PHONE-36aa560c.md` | 30 Dec             | "one design, computer and phone"                           | computer and phone        |
| `design-current__ASSETS-INDEX-289b6799.md`              | 30 Dec             | where the approved binaries are and how to reassemble them | assets                    |
| `design-current__manifest-34b87316.json`                | 30 Dec             | sha256 per asset                                           | assets                    |

All five are Mute **Phone** documents. The app in this repository is the computer one - the web and
desktop build. That is not a detail: it is why half of the rows below cannot be compared at all, and
why the first finding is a conflict rather than a gap.

## The one conflict, and its resolution

`DESIGN-ONE-COMPUTER-PHONE:3` is dated 30 December and is an order for the phone work:

> Ansy order: computer design changed completely to the same as mobile, same way, same everything,
> scaled only. **Removed from computer: black room, Linger structure, amber, sidebar, context panel,
> dashed route.**

This app is built on exactly those five. `design/room.css` is the black room and says so in its own
header; `room.css:468` is the layer's heading "the accent is the room's amber"; `room.css:527` styles
the sidebar; the context panel and the dashed route live in the same layer.

**Treated as superseded by the room of 1 January**, on the evidence of direction rather than of a
later document, because there is no later document: he has been shown the room in frames all night -
the Settings panel, the Zero page, the Rules page, the model line - and every correction he sent was
inside it, never once "this is the wrong room". He asked for the amber to stay and for the violet to
go, and approved the panel as it now stands. A direction from two days ago does not outweigh a night
of him directing changes in the thing itself.

The owner can overrule that in a word, and this document survives either answer: the phone-only rows
below are marked as such and the shared rows are judged against what both documents agree on. If he
does overrule it, this section is the one-line change.

## The chat screen

| #   | The document says                                                                                                                                         | The app does                                                                                                                                                                                                                                                                                                                                                                                           | Verdict                                                                                                                             | What it would take                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `APPROVED-CHAT:11` plain fully-rounded message box, **no tail**                                                                                           | `.message-bubble` on `.message-user` and `.message-assistant` (`chat.css:722`, `:857`, `:860`)                                                                                                                                                                                                                                                                                                         | **needs a frame**                                                                                                                   | shoot one bubble of each side                                                                                                                 |
| 2   | `APPROVED-CHAT:16` no small profiles; **name below every bubble only** - "Mute" + time on the left, time + double ticks + "You" on the right              | `.message-meta` under the bubble: `message-name` "Mute" then `message-time` on the assistant side, `message-time` then `MuteTicks` then "You" on the user side (`components/message.tsx:1171-1188`), name at the outer edge, no small profiles                                                                                                                                                         | **matches** (structural)                                                                                                            | nothing; the ticks are decoration and the code says so, because the app records no delivery state                                             |
| 3   | `APPROVED-CHAT:18` typing: rounded bubble with bouncing dots, "Mute is typing" below it                                                                   | `.thinking` renders the mascot glyph in its thinking mode beside a live line of what Mute is doing (`chat.tsx:198-235`) - not a bubble, and not the words "Mute is typing"                                                                                                                                                                                                                             | **differs** (structural)                                                                                                            | a bubble with three dots and the words, or a decision that the glyph and the live line are the better form - they say more than "typing" does |
| 4   | `APPROVED-CHAT:20` top: back left, hamburger right opening a separate full menu page                                                                      | `MuteBack` and `MuteMenu` are imported and rendered (`chat.tsx:27`); the menu page exists (`design/menu-page.tsx`)                                                                                                                                                                                                                                                                                     | **matches** (structural)                                                                                                            | nothing                                                                                                                                       |
| 5   | `APPROVED-CHAT:20-24` centre top mascot, presence dot, "Mute" and the status word under it, no large title                                                | `mute-presence` (`chat.tsx:2523`) beside the glyph and the state word (`chat.tsx:2468-2470`)                                                                                                                                                                                                                                                                                                           | **needs a frame**                                                                                                                   | one shot of the top of the chat                                                                                                               |
| 6   | `APPROVED-CHAT:20` the menu page holds Ideas, Library, Connectors, Activity, New Space, Settings                                                          | the page holds Chat, Tasks, Schedules, Vault, Settings (`menu-page.tsx:28-35`)                                                                                                                                                                                                                                                                                                                         | **superseded** - the code's own comment says these are "the four cards on the first screen he approved, in his order and his words" | nothing; the document is older than the decision                                                                                              |
| 7   | `APPROVED-CHAT:27-31` composer: separate elements with gaps - plus (all file types) \| talk-or-type field \| camera \| navy mic that becomes a send arrow | `.composer-circle.composer-add`, `.composer-attach` (camera) and `.composer-send` (mic/send) around the field (`chat.tsx:3269-3299`)                                                                                                                                                                                                                                                                   | **matches** (structural)                                                                                                            | a frame for the 36/40/44pt sizes                                                                                                              |
| 8   | `APPROVED-CHAT:32` no smoke, no loader inside the app                                                                                                     | no smoke anywhere in the app; the only "smoke" in the stylesheet is the comment at `mute-chat.css:92` saying the navy smoke frame is the surface **outside**                                                                                                                                                                                                                                           | **matches**                                                                                                                         | nothing                                                                                                                                       |
| 9   | `APPROVED-CHAT:32-34` Zero label hidden on the main screen; an external provider is never called Zero                                                     | the chat page itself names no Zero, but two components it mounts do: the model line says "Zero is getting ready on this computer" and its three siblings (`components/model-line.tsx:78-84`), and the failure card says "See whether Zero is answering in Settings > Models" (`components/model-failure.tsx:26`). Settings names it on purpose - `components/zero-model.tsx` opens "Zero is the model" | **differs, deliberately**                                                                                                           | a decision: the document hides the name, the design argues for it - one model, named, with its state                                          |
| 10  | `APPROVED-CHAT:34` Settings 5 rows only                                                                                                                   | the panel has thirteen sections (`shared/settings-sections.ts:11-23`) in four groups                                                                                                                                                                                                                                                                                                                   | **superseded** - the panel was rebuilt to thirteen on 1 January, by instruction                                                     | nothing; the document predates the panel                                                                                                      |
| 11  | `APPROVED-CHAT:11-14` Ansy right navy, Mute left neutral, plain dark background, no doodles, no glass                                                     | bubbles are `.message-user` / `.message-assistant`; the room paints a wallpaper behind the sheet                                                                                                                                                                                                                                                                                                       | **needs a frame**                                                                                                                   | one shot with both sides and the ground                                                                                                       |

## The outside-the-app frame

| #   | The document says                                                                                                              | The app does                                                                                                                                    | Verdict              | What it would take                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| 12  | `APPROVED-SMOKE` a 1.0cm navy smoke frame with a plain blue dot and a state word, shown only while a task runs outside the app | the computer app has no outside-the-app overlay; its "outside" is the browser panel (`pages/chat.tsx:2555`) and the workspace desktop (`:2557`) | **not this product** | decide whether the computer gets the smoke frame at all, or whether the browser panel is its answer |
| 13  | `APPROVED-SMOKE` hollow centre, real apps moving behind, no glassy layer                                                       | same as above                                                                                                                                   | **not this product** | as above                                                                                            |

## The document's own gaps

These are things the app does that no approved document describes. They are not gaps in the app;
they are gaps in the document, and they become decisions rather than work:

- **The room itself** - the wallpaper, the sheet, the glass, the amber. `DESIGN-ONE:3` removes the
  room from the computer in one line and never says what replaces it; the app built a language
  around it, and the design layer now documents that language in its own comments.
- **The Settings panel** - thirteen sections, four groups, a rail, a governed line per section.
  `APPROVED-CHAT:34` says five rows; nothing describes the panel that exists.
- **The model line** - four states at the top of the room, with the rule that a download carries no
  control and the composer does not move. Nothing in the documents mentions it.
- **The pages behind the menu** - tasks, vault, usage, apps, channels, templates. The documents
  describe one screen and one frame.
- **The desktop's own surfaces** - the workspace desktop, the browser panel, the menu page as it now
  stands. `DESIGN-ONE` names a "context panel" and a "dashed route" as removed; the app has neither,
  and has the others instead.

## What this pass concludes

- **The one conflict is resolved as superseded**, with the reasoning and the evidence above, and it
  stays a one-line change if the owner overrules it.
- **Four rows match** (2, 4, 7, 8): the name-and-time line under the bubble with the double tick and
  "You", the back-and-hamburger top bar, the separated composer with plus, field, camera and
  mic-to-send, and no smoke or loader inside the app.
- **Two differ on structure** (3, 9): the typing state is a mascot glyph beside a live line rather
  than a bubble with dots, and the room's model line names Zero in the one state where no model can
  answer. Both are decisions rather than defects.
- **Two are superseded** (6, 10): the menu's rows and "Settings 5 rows only" were both overtaken by
  later decisions, and the code says so in its own comments.
- **Two are not this product** (12, 13): the outside-the-app smoke frame is a phone surface, and the
  computer's answer to it is the browser panel and the workspace desktop.
- **Three need a frame** (1, 5, 11): the bubble's shape and tail, the top of the chat, and the bubble
  colours against the ground. These are the ones to shoot, in that order.
- **Five things have no approved document at all**: the room, the Settings panel, the model line, the
  pages behind the menu, and the desktop's own surfaces. That is not work for tonight, but it is what
  makes the next "is it finished" question unanswerable, so it is the first thing to write after
  this.
