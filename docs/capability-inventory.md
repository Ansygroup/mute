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
