# Every page the app routes to

The list the automation pass drives, recomputed from the wiring rather than remembered:
`node scripts/pages-list.mjs`. A page counts as in the room when its own root carries the room
language's container, which is the same test the design layer uses.

| Route           | Page                         | Root container                               | Room container | APIs it reads |
| --------------- | ---------------------------- | -------------------------------------------- | -------------- | ------------- |
| `/`             | `pages/chat.tsx`             | `chat-page`                                  | its own shell  | 10            |
| `/usage`        | `pages/usage.tsx`            | `content-page secondary-page`                | yes            | 5             |
| `/vault`        | `pages/vault.tsx`            | `content-page secondary-page vault-page`     | yes            | 1             |
| `/apps`         | `pages/apps.tsx`             | `content-page secondary-page apps-page`      | yes            | 2             |
| `/channels`     | `pages/channels.tsx`         | `content-page secondary-page channels-page`  | yes            | 0             |
| `/templates`    | `pages/templates.tsx`        | `content-page secondary-page templates-page` | yes            | 0             |
| `/tasks`        | `pages/tasks.tsx`            | `content-page secondary-page tasks-page`     | yes            | 2             |
| `/browser`      | `pages/browser.tsx`          | `browser-window`                             | its own shell  | 0             |
| `/payments/:id` | `pages/payment.tsx`          | `credential-page`                            | its own shell  | 0             |
| `/settings/*`   | `design/settings-panel.tsx`  | `mute-settings`                              | yes            | 2             |
| `/onboarding`   | `pages/onboarding/index.tsx` | `-`                                          | its own shell  | 2             |

## What each page reads

The stub list for driving a page: every endpoint its own source names, so the pass answers what
the page actually asks for.

### `/`

- `/api/account/welcome`
- `/api/apps`
- `/api/conversation/restart-context`
- `/api/messages`
- `/api/messages/audio`
- `/api/models`
- `/api/models/selection`
- `/api/thread/stop`
- `/api/transcription/status`
- `/api/trust`

### `/usage`

- `/api/models`
- `/api/trust`
- `/api/trust/limit`
- `/api/vault`
- `/api/vault/activity`

### `/vault`

- `/api/vault`

### `/apps`

- `/api/apps`
- `/api/apps/catalog`

### `/channels`

- reads nothing directly

### `/templates`

- reads nothing directly

### `/tasks`

- `/api/schedules`
- `/api/tasks`

### `/browser`

- reads nothing directly

### `/payments/:id`

- reads nothing directly

### `/settings/*`

- `/api/computer-use/self-surface`
- `/api/widen-requests`

### `/onboarding`

- `/api/models`
- `/api/onboarding/suggestions`

## What the list found

- Every route has a page.
- `/` paints its own shell (`chat-page`), which the pass drives on its own terms.
- `/browser` paints its own shell (`browser-window`), which the pass drives on its own terms.
- `/payments/:id` paints its own shell (`credential-page`), which the pass drives on its own terms.
- `/onboarding` paints its own shell, which the pass drives on its own terms.
