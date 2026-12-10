# Capability inventory: what the assistant does, and what Mute does

Public wording only: a capability is described by what it does, never by which internal tool
implements it. States: **exists** (Mute does it today), **partial** (some of it), **missing**.

| Group                      | Capability                                                 | Mute    | The number that proves it                              |
| -------------------------- | ---------------------------------------------------------- | ------- | ------------------------------------------------------ |
| Search and browse          | Search the public web and read a page as text              | exists  | pages read per task; time to first source              |
| Search and browse          | Drive a real browser: click, type, sign in, screenshots    | exists  | flows completed without a human step                   |
| Search and browse          | Open accounts and register on platforms by itself          | missing | accounts opened end to end                             |
| Files and terminal         | Read an attached text file or a PDF from the workspace     | exists  | formats read: 1 of 5                                   |
| Files and terminal         | Read images, sheets, documents (OCR and parsers)           | partial | formats read: 1 to 5                                   |
| Files and terminal         | Run commands in an isolated box per task                   | exists  | commands run per task, box reuse                       |
| Files and terminal         | Write and hand over a file the owner can open              | exists  | files delivered with a working link                    |
| Mail and calendar          | Read and search mail, threads, attachments                 | exists  | threads read per task                                  |
| Mail and calendar          | Send mail as the owner, under a stated scope               | exists  | sends inside an approved scope                         |
| Mail and calendar          | Read and change calendars, find free time, invite          | exists  | events created or moved                                |
| Platform integrations      | Work inside a connected product (issues, docs, chat, code) | exists  | integrations reachable per account                     |
| Platform integrations      | Keep a registry of the owner's projects, read first        | missing | tokens for the index vs reading everything             |
| Building projects and code | Plan a change, write it, test it, open it for review       | exists  | pull requests opened and merged green                  |
| Building projects and code | Review and repair a whole project unattended               | partial | defects fixed before anyone asked                      |
| Running agents             | Parallel workers with a lead that decides                  | partial | wall time for three parallel jobs                      |
| Running agents             | A box and a browser per worker, isolated                   | partial | workers running at once: 1 to N                        |
| Open requests              | Keep an open request, come back to it, chase it closed     | missing | requests still open after N minutes                    |
| Reports                    | A periodic report: money first, each project by name       | missing | reports per hour, every figure measured                |
| Permissions                | Money needs the owner's approval                           | exists  | spends made without approval: 0                        |
| Permissions                | Privacy: nothing shared without prior explicit approval    | partial | disclosures without approval: 0                        |
| Permissions                | Honesty: never claim work that was not done                | exists  | false completion claims: 0                             |
| Questions and clarity      | Ask only what only the owner knows                         | exists  | questions per task                                     |
| Scheduling and reminders   | Schedule its own future work and wake on events            | exists  | wakes fired on the right condition                     |
| Buying and paying          | Pay a checkout with the owner's approval                   | exists  | checkouts completed inside the cap                     |
| Buying and paying          | Book a table, a ride, a room, a flight                     | exists  | bookings confirmed                                     |
| Money and accounts         | Track balances, spending, subscriptions, refunds           | exists  | accounts connected and read                            |
| Voice                      | Speak with a natural voice, leave voice notes              | exists  | audio delivered per request                            |
| Voice                      | Speak Arabic in the owner's dialect                        | missing | voices available: 0 to 1                               |
| Watching                   | Watch a video and summarise it from frames and sound       | missing | videos summarised with a timestamp                     |
| Watching                   | Watch a source and report changes                          | exists  | events reported per watch                              |
| Memory                     | Remember preferences and past decisions                    | partial | preferences recalled in a later session                |
| Memory                     | Remember the project it is working on and continue         | missing | sessions resumed at the right place                    |
| Skills                     | Learn a skill file with steps and when to use it           | partial | tokens saved on a task that needs no skill             |
| Self direction             | Plan alone, decide alone, act alone                        | partial | decisions taken alone per day, and how many were right |
| Speed                      | Answer at once, first token fast                           | partial | time to first token                                    |

## Files: what Mute reads

The box Mute works in already ships the libraries for every format below: LibreOffice (Writer,
Calc, Impress), the Python readers for Word, Excel and PowerPoint, an image library, an OCR
engine in eight languages, a speech-to-text engine with a model, ffmpeg, a PDF text extractor and
an archive tool. The gap in most rows is therefore a connection in the reading path, not a missing
library. A format is only **exists** when an attachment of that format comes back as text (or as an
image a model can see) without the owner asking for a separate step.

| Format             | Mute    | The number that proves it                                                                                                                       |
| ------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF, text          | exists  | characters returned from a real PDF                                                                                                             |
| Word (.docx)       | missing | characters returned from a real .docx: none yet                                                                                                 |
| Excel (.xlsx)      | missing | rows and values returned from a real .xlsx: none yet                                                                                            |
| PowerPoint (.pptx) | missing | slide text returned from a real .pptx: none yet                                                                                                 |
| Images             | partial | images seen by a vision model; characters read by OCR                                                                                           |
| Audio              | exists  | a voice note and an attached audio file both come back as text; 10 to 19 seconds of work per minute of audio, measured twice on the small model |
| Video              | missing | frames sampled at timestamps and summarised: none yet                                                                                           |
| Mail file (.eml)   | missing | headers and body returned from a real .eml: none yet                                                                                            |
| SVG, CSV, JSON     | exists  | read as text                                                                                                                                    |

## Files: what Mute produces

| Output                                    | Mute              | The number that proves it                                                                                                               |
| ----------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Word (.docx) from nothing                 | partial           | the box can write one through its own libraries; no single-step writer yet                                                              |
| Excel (.xlsx) with rows and formulas      | partial           | same                                                                                                                                    |
| PowerPoint (.pptx) with slides and images | partial           | same                                                                                                                                    |
| PDF from a document                       | partial           | the box converts one through LibreOffice or Ghostscript                                                                                 |
| An image, generated                       | missing           | decided: no image model is added                                                                                                        |
| An existing image, edited                 | partial           | the box's image library can edit one; no single-step editor yet                                                                         |
| Speech from text                          | missing, deferred | a speech engine is supported in the code, but neither the binary nor a voice is installed; a voice alone is 60 to 100 MB, so this waits |
| Video                                     | missing           | ffmpeg can cut and join; generating one from text is decided against                                                                    |
| An archive (.zip)                         | partial           | the box has an archiver and the codebase has a tar reader                                                                               |

Transcribing is not free in time. The same five-minute recording took 96 seconds on one run and 51
seconds on the next, so a five-minute recording costs somewhere between one and two minutes before
the assistant can answer. That is fine for a
file handled in the background and not fine for someone waiting in a chat. Speeding it up later
means a smaller model for short files or transcribing long ones in parallel pieces.

Every row above that says **missing** or **partial** is closed by a connection in the reading or
writing path, and each one is only done when a real attachment of that format comes back with a
measured character count in a test. A reader that returns zero characters is worse than no reader,
because it lets the assistant tell the owner it read a file it did not read.
