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

Nothing is drawn and unrendered any more. Five classes were listed here and each one had a
different answer, which is the useful part of this section.

**Three are worn or arriving, and their rules stay:**

- **`startup-shell`** is worn: `index.html:21` puts `app-shell startup-shell` on the inline
  first-paint shell, which is exactly what the room's `:not(.startup-shell)` exists for.
- **`computer-pill`** is being built in #1864, a status pill with a dialog. The rule is its style,
  not a leftover; deleting it would delete the ground under work in flight.
- **`desktop-update-toast-recovery`** is #1865, the failed update's recovery line, same reason.

**Two went, by the precedent `room.css` sets:**

- **`ob-welcome-content`** dressed the older structure of the welcome card. The step renders
  `.ob-welcome-panel` and `.ob-welcome-copy` (`steps/welcome.tsx:74` and `:76`), and nothing has
  carried `ob-welcome-content` since the welcome was rebuilt, so the rule was removed from
  `room.css` with a note where it stood.
- **`prepared-page`** was already gone from the stylesheet for the same reason, and this file was
  the last place still naming it.

### The three that were listed here and are not missing

- **Memory** is not a page: it is a section of the settings panel, rendered at
  `design/settings-panel.tsx:483`, so it is in the room's language by construction. `pages/memory.tsx`
  is the section's body.
- **Schedules** is not a page either: `pages/schedule.tsx` exports the row and run components
  (`ScheduleRow` at `pages/tasks.tsx:393`), and they are rendered on the Tasks page, which carries
  `.content-page.secondary-page` (`pages/tasks.tsx:341`).
- **Usage** is a routed page and already wears the room's own container:
  `.content-page.secondary-page` at `pages/usage.tsx:909` and `.page-heading.secondary-heading` at
  `pages/usage.tsx:910`.

`room.css` says the same thing in its own words at line 521: `.usage-page`, `.memory-page`,
`.schedule-page` and `.prepared-page` "were names nothing wore, and they are gone rather than kept as
a hope".

### The vault's two

Both are worn: `pages/vault.tsx:246` carries `content-page secondary-page vault-page` on the page's
root, and `pages/vault.tsx:184` carries `vault-item` on each item's button.

### The vault's two

Both are worn: `pages/vault.tsx:246` carries `content-page secondary-page vault-page` on the page's
root, and `pages/vault.tsx:184` carries `vault-item` on each item's button.

## Left behind rather than unbuilt

Nothing is left behind in `room.css` any more. This section listed ten rules the old Settings page
had left in the design layer - `settings-page`, `settings-sidebar`, `settings-nav-item`,
`settings-category`, `settings-section`, `settings-group`, `settings-group-label`,
`settings-group-foot`, `account-settings-body`, `account-theme-scene` - and nine of them are gone
from the stylesheet. The tenth, `settings-page`, survives only inside the comment at `room.css:511`
that explains why the page containers are named what they are; the live class is
`mute-settings-page`, worn by `design/settings-panel.tsx:608`.

`settings-group` and `settings-group-label` are live, but not here: they belong to the panel and its
own stylesheet, which is where a section's rows are grouped now.

## What this list does not cover

The approved design documents themselves - the chat cell, the phone, the assets index, the token
file - are in the workspace as `design-current__*.md`. Comparing those against the app screen by
screen is a separate pass and a bigger one; this file is the repository's own answer to "was it
built", not the specification's.
