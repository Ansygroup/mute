# Design references

Ten images, each with the one thing to copy from it. They are here so every lane looks at the
same picture instead of arguing from memory. Apple's pages are kept as fair use for internal
design reference: they are Apple's screenshots of their own documentation, not redistributed with
the product. Nothing here ships in the app bundle; `docs/` is not part of any build.

| File                          | What it is                                                                        | Where it came from                                                | What to copy from it                                                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hig-alerts.jpg`              | Apple HIG, Alerts                                                                 | developer.apple.com/design/human-interface-guidelines/alerts      | The alert in the hero image: the safe action sits leading and quiet, the committing action sits trailing and filled. Two buttons, never three, for one decision.                         |
| `hig-buttons.jpg`             | Apple HIG, Buttons                                                                | developer.apple.com/design/human-interface-guidelines/buttons     | The roles: primary takes the accent, destructive takes system red, and a destructive action never gets the primary role even when it is the likeliest choice.                            |
| `hig-sheets.jpg`              | Apple HIG, Sheets                                                                 | developer.apple.com/design/human-interface-guidelines/sheets      | When a decision is irreversible and narrowly scoped, it gets its own sheet with an obvious dismiss, rather than living inline in a long scroll.                                          |
| `hig-modality.jpg`            | Apple HIG, Modality                                                               | developer.apple.com/design/human-interface-guidelines/modality    | Modality only when it buys focus. A step that can be reviewed in place stays in place; only the commitment interrupts.                                                                   |
| `hig-split-views.jpg`         | Apple HIG, Split views                                                            | developer.apple.com/design/human-interface-guidelines/split-views | A pane is a pane: minimum and maximum sizes that keep the divider usable, a divider people can drag, and the ability to hide the pane.                                                   |
| `hig-layout.jpg`              | Apple HIG, Layout                                                                 | developer.apple.com/design/human-interface-guidelines/layout      | Alignment and indentation carry the hierarchy. Aligned items read as related, indented items read as subordinate, so the step rows share one left edge and one right column.             |
| `agent-elements.jpg`          | The agent-elements registry, the library chosen for the step list                 | agent-elements.21st.dev                                           | One line per tool call, the duration on the right, the detail folded behind the line instead of always open.                                                                             |
| `affectui-tool-call-card.jpg` | affectUI's tool call card, the closest free alternative                           | affectui.com/components/tool-call-card                            | The live timer on the step that is running, and the group line that sums a run ("Used 3 tools, 2.4s").                                                                                   |
| `assistant-ui.jpg`            | assistant-ui, the strongest chat library, rejected for this screen                | assistant-ui.com                                                  | What not to copy: the thread runtime. Mute already owns the thread on the server; only the look of a tool call is worth borrowing.                                                       |
| `screen-step-list.jpg`        | The screen this patch builds, rendered from the real tokens and the real card CSS | this patch, `preview/index.html`                                  | The target: a white surface, the answer as text, the run as a ledger of steps with tabular durations in one right column, and the approval card as the only framed object on the screen. |

## Decisions in this screen and the reference each one cites

| Decision                                                                                  | Reference                                       |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Steps are one line each with the duration in a fixed right column                         | `agent-elements.jpg`, `hig-layout.jpg`          |
| The running step carries a live timer instead of a rotating phrase                        | `affectui-tool-call-card.jpg`                   |
| The approval card keeps the safe action leading and quiet, the committing action trailing | `hig-alerts.jpg`                                |
| The card is not given the destructive style unless the action destroys data               | `hig-buttons.jpg`                               |
| The card stays inline for reviewable steps; a sheet is for the irreversible commitment    | `hig-sheets.jpg`, `hig-modality.jpg`            |
| The live screen pane stays a supporting pane with min and max widths and a hide           | `hig-split-views.jpg`                           |
| The surface is white and the work sits on it, with no card around the run                 | `screen-step-list.jpg`                          |
| The type is the platform's own, figures tabular in both the ledger and the card           | no reference in this folder, see the note below |

## Where there is no reference

These are invented here, and they are the honest list of places to argue with:

- The duration format (`2.4s`, `12s`, `1m 04s`) and its right-hand column. No reference image shows
  a per-step duration in a chat surface; agent-elements and affectUI both do it inside a card.
- Dropping the downloaded typeface for the platform stack. The HIG says to use the system font and
  the owner asked for it, but no image here shows Mute's own text in SF Pro.
- The white surface itself. Mute's tokens call `#f5f5f7` "white", so the app's background is grey.
  The owner's rule says white, and the screen here is white, but there is no picture of the app
  with a white background to compare against.
