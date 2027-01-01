# What was drawn and what is in the app

The design work of 1 January, checked against the app rather than against the commit messages.
Every line here was verified in the tree: a component counts as in the app when a routed page
renders it, and a stylesheet rule counts as built when a component carries its class. Class names
built at runtime make the second test weaker than the first, so a selector is only called missing
when no file in the app mentions it at all.

## The design layer

| Artefact                                | State      | Proof                                                                                       |
| --------------------------------------- | ---------- | ------------------------------------------------------------------------------------------- |
| `design/mute-chat.css`                  | in the app | imported at `main.tsx:26`; 119 of its 131 classes are carried by components                 |
| `design/settings-panel.tsx` + `.css`    | in the app | rendered at `app.tsx:696`; the thirteen sections are live                                   |
| `design/menu-page.tsx`                  | in the app | rendered at `pages/chat.tsx:2548`                                                           |
| `design/browser-panel.tsx`              | in the app | rendered at `pages/chat.tsx:2554`                                                           |
| `design/workspace-desktop.tsx` + `.css` | in the app | rendered at `pages/chat.tsx:2556`; 60 of 64 classes carried                                 |
| `design/task-hue.ts`                    | in the app | imported at `design/browser-panel.tsx:6`                                                    |
| `design/mute-icons.tsx`                 | in the app | imported by the composer, the message and the chat page                                     |
| `design/onboarding.css`                 | in the app | imported at `main.tsx:31`; 12 of 17 classes carried                                         |
| `design/vault-page.css`                 | partly     | imported at `main.tsx:30`; 19 of 22 classes carried - `vault-page` and `vault-item` are not |
| `design/room.css`                       | partly     | 76 of 119 classes carried; see below for what is not                                        |

## Drawn and not in the app

Each of these is a class the design layer styles and no file in the app mentions. The pages that
would carry them render their own, older vocabulary today.

- **`memory-page`** - `room.css` styles a Memory page in the room's language. `pages/memory.tsx`
  still renders `memory-mark-*` and the older layout.
- **`schedule-page`** - `room.css` styles a Schedules page in the room's language.
  `pages/schedule.tsx` still renders `schedule-row-*`.
- **`usage-page`** - `room.css` styles a Usage page in the room's language. `pages/usage.tsx`
  still renders `usage-chart-*`.
- **`startup-shell`** - a shell for the app's first paint; nothing renders it.
- **`prepared-page`** - a page for prepared work; nothing renders it.
- **`computer-pill`** - a status pill for computer use; nothing renders it.
- **`ob-welcome-content`** - a welcome layout for the first run; the onboarding steps render
  `ob-*` classes but not this one.
- **`desktop-update-toast-recovery`** - a recovery state for the desktop update toast; the toast
  renders, the recovery state does not.
- **`vault-item`** and **`vault-page`** - the vault's page wrapper and item card were drawn; the
  page renders `vault-door*`, `vault-browser` and `vault-detail-column` instead.

## Left behind rather than unbuilt

`room.css` still carries the old Settings page: `settings-page`, `settings-sidebar`,
`settings-nav-item`, `settings-category`, `settings-section`, `settings-group`,
`settings-group-label`, `settings-group-foot`, `account-settings-body`, `account-theme-scene`.
The page those rules dressed was deleted on 2 January, so these are dead rules, not a missing
surface. They go in the next sweep rather than in this list.

## What this list does not cover

The approved design documents themselves - the chat cell, the phone, the assets index, the token
file - are in the workspace as `design-current__*.md`. Comparing those against the app screen by
screen is a separate pass and a bigger one; this file is the repository's own answer to "was it
built", not the specification's.
