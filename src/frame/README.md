# The frame

The shell every page sits in, the seven primitives, the tokens, and the seam to the server.

Files: `tokens.css`, `routes.ts`, `use-server.ts`, `shell.tsx`, `primitives.tsx`, and
`scripts/check-routes.mjs` with `scripts/route-chart.mjs`. The check is the one to wire into CI.
Published before any page is built, because two other agents build on it and the frame is the
contract between them.

## The eight rules

1. **A page renders inside the shell and owns nothing else.** No page draws a header, a sidebar, a
   footer, a toast, a dialog or a composer. The shell has four regions and they are always there:
   the mark, the page, the live region, the voice.
2. **Every number is a token.** Space, type, colour, radius, shadow and time come from
   `src/frame/tokens.css`. A raw `13px`, `18px` or `0.2s` in a page or a primitive is a bug. The only
   exceptions are structural: percentages, viewport units, and the 1px hairline.
3. **A value is read, never computed.** No page displays a number, a limit, a count or a status it
   worked out itself. It reads it from the same place the enforcement reads it: a budget or a cap
   from the module the server enforces, the way Settings imports `src/shared/agent-limits.ts`; a
   status such as "3 of 5 running" from the endpoint that knows, not from the page's own idea of the
   task list. If the number does not exist yet, the page says so in one sentence; an honest absence
   beats a dead control.
   The test: for every value the frame renders, name the endpoint or module it came from. If the
   answer is "the page worked it out", it is wrong.
4. **One composer.** The circle is supplied by the shell, on every page, and no page may render its
   own. Two composers is how a product starts feeling like two products. It hears through the app's
   own push-to-talk session, and it tells the truth about itself: a build whose transcription is off
   says so in the one line under the circle and stops inviting a hold that could send nothing.
5. **One seam.** One read (`GET /api/state`), one stream (`GET /api/events`), and the five writes
   listed below. A page never opens its own EventSource, never polls, and never invents an endpoint.
6. **The route table and the server's page set are one list, and access.ts decides.** Every route in
   `src/frame/routes.ts` must be in the `pages` set in `src/server/access.ts`, which is what makes the
   server treat a GET as a page navigation. A route missing from it loses its deep link and its chat
   link. When the two lists disagree, access.ts is authoritative and the frame is wrong; the fix is to
   add the route to that set, never to drop it from the table. `node src/frame/scripts/check-routes.mjs`
   prints both sides, names every route the server does not recognise, and exits 1 until they match.
   The same script lists the labels that are still literals, and the entries in access.ts that have no
   frame route, which are pages the server serves as files (`/trust`, `/connected.html`) or stale
   (`/settings/apps`, and a trailing-slash duplicate of `/privacy`).
7. **Every route in the table renders something.** A route in the table is a promise that the
   address resolves. A page that is listed and not built yet renders the not-built state: what it
   will be, and the way back. An empty page, a blank screen or a 404 breaks the promise; "not built
   yet" keeps it. This is the difference between a frame that can grow and a frame that lies while
   it grows.
8. **No buttons.** Where a button used to be, the replacement is named in the table below. A page
   that finds itself needing a button has found a gap in the frame: it reports it, and the frame
   grows the replacement, rather than drawing a button privately.

## The regions

| Region  | What it holds                      | Rules                                                                       |
| ------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `mark`  | The two-bar mark and the word Mute | The only persistent chrome. Opens the index. 64px tall.                     |
| `page`  | The route's content                | Centred, 880px for talk, 1184px for work. Owns scrolling.                   |
| `live`  | The machine, or three              | Empty means zero width. A page claims it while mounted, one page at a time. |
| `voice` | The circle and one line under it   | The only control. 116px tall. Never covered, never scrolled away.           |

Below 720px the live region stacks under the page and the voice bar stays at the bottom.

## The routes

The table lives in `src/frame/routes.ts` and its labels are read from `src/shared/app-pages.json`,
which is what a chat message links with. A route that is not in that file cannot be pointed at from a
message, so the frame throws rather than rendering an unlabelled page. Adding a page is one line in
`app-pages.json` and one line in `routes.ts`.

Labels the table does not carry yet go through `literal()`, which exists so the gap is countable
rather than described: `grep -c "label: literal(" src/frame/routes.ts`. Today that is ten labels, and
each becomes a `label()` call the day its key lands in `app-pages.json`. The route chart is generated,
not drawn: `node src/frame/scripts/route-chart.mjs` reads `routes.ts` and `app-pages.json` and writes
the table, so the picture cannot drift from the code.

Every settings route must also be in the `pages` set in `src/server/access.ts`, or a deep link to it
is not treated as a page navigation and both the deep link and the chat link break.

## The primitives

| Primitive                | What it is                                                                                                  | What it replaces                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `Voice` (in `shell.tsx`) | The circle, the transcript, and the one composer                                                            | The composer, the send button, the mic button            |
| `Say`                    | A message, yours or Mute's                                                                                  | The message bubble with avatar, name and timestamp       |
| `Steps`                  | The work, as lines that appear as they start                                                                | The progress bar, the task card, the plan list           |
| `Line` / `Lines`         | One row in any list                                                                                         | Table rows, cards, tiles, chips                          |
| `Live`                   | One machine: a screen, a pointer, one line above                                                            | The browser panel, the screenshot card, the handoff pill |
| `Ask`                    | The gate: question, what it touches, hold to say yes; answered, it stays as one line saying where it got to | The approval card with Allow and Deny                    |
| `Empty`                  | A page with nothing in it yet                                                                               | The empty-state illustration, the tour, the arrows       |
| `Quiet`                  | Loading, reconnecting, failed                                                                               | The spinner, the error dialog, the toast                 |

Seven plus the voice. The list is short on purpose: every primitive is a thing a page cannot change,
so the list is the frame's whole surface area. A panel is deliberately absent: there is no panel, and
a page that wants one uses `Lines` under a group heading.

A choice card is `Lines` of `Line`s, not a shape of its own: a row is the only shape a list has, and a
row that acts is a row with a link role. A card is drawn in every state it can be in, including the one
it was answered in, because the question and what it touched are the record of the turn. A message whose
whole content is a card is still a row on the page: a card that draws nothing is a bug in the page, not
something for a test to bless.

## A button was here

| A button used to be             | What replaces it                                                             |
| ------------------------------- | ---------------------------------------------------------------------------- |
| Sidebar with eight destinations | The mark opens the index; ⌘K does the same; saying a page name works too     |
| Send                            | Releasing the circle                                                         |
| Stop                            | Hold the circle while the bar says Working; the same hold that talks stops   |
| Suggestion chips under a reply  | The `Empty` state's three sentences, said aloud                              |
| Allow / Deny on an approval     | `Ask`: hold the circle and say yes; letting go is no                         |
| Take over the browser           | Saying "let me drive"                                                        |
| Retry, regenerate, copy         | Saying "again"; selecting the text                                           |
| Filter and sort chips on a list | The list is ordered by time; filters are spoken                              |
| Theme toggle                    | The system's appearance; there is no toggle                                  |
| Continue in onboarding          | Speaking, or pressing anywhere on the page                                   |
| Leave / Stay on unsaved changes | The bar states what will be lost; "leave" or "stay" answers it, Escape stays |
| Close on a dialog               | There are no dialogs; `Quiet` states the problem in place                    |

`role="button"` appears in the code for the mark, the circle and the hold. That is ARIA: it tells a
screen reader the thing can be pressed. It is not a button on the page, and it draws nothing.

## The seam

| Kind   | Endpoint                            | Used for                                                                                                     |
| ------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Read   | `GET /api/state`                    | The thread, its messages, turns, activity, pending questions and configuration                               |
| Stream | `GET /api/events`                   | `refresh`, `activity`, `delta`, `trace`, `ack`, `trimmed`; keepalive every 15s; `refresh` is sent on connect |
| Write  | `POST /api/messages`                | A message, and an approval answer (`approvalAnswer: { approvalId, approved }`)                               |
| Write  | `POST /api/interactions/:id/select` | A choice answer (`optionIds: string[]`)                                                                      |
| Write  | `POST /api/thread/stop`             | Stop the turn                                                                                                |
| Write  | `POST /api/browser-handoff/*`       | Take the browser, give it back, save a login                                                                 |
| Write  | `POST /api/conversation/reset`      | Start the conversation again                                                                                 |

Rules the frame enforces: one `EventSource`, owned by the shell; `refresh` triggers one coalesced
re-read (a read in flight absorbs the next); `delta` appends by `streamId` and closes on `done`;
`trimmed` re-reads; every failure surfaces through `Quiet`, never a dialog.

One stream, not two. A browser allows six connections per host on HTTP/1.1 and a long-lived stream
holds one for the life of the page, so a second stream is not free. `Shell` therefore takes an
optional `transport`: a function that hands the shell a subscription and returns its release. The
frame opens its own `EventSource` when it is given nothing, which keeps it standalone; a
composition root that already reads this endpoint - the app does, for the same events - passes its
own subscription instead, and the page holds one connection.

Two things that do not change. The read stays the frame's: `GET /api/state` is a plain request
that holds no connection, and the shell still makes it on mount. And the seam sees no events
before sign-in, because a stream that belongs to an account only exists while there is one; the
shell's first read is what the surface draws from until then.

## What the frame does not decide

The engine, the loop and the tool policy. The routes stay as they are; the loop is being rewritten
behind them by another owner. The frame calls the routes as they exist.
