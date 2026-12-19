# Windows client in Rust: the plan (item 6)

Status: plan only. No code is written before this is read. Written 2026-12-19.

## What it is

The hands on a Windows machine: it sees the screen and clicks and types on it. It is the Windows
counterpart of the Linux hand that already exists (DeskDive, Rust, MCP over stdio, §23 of the code
map). It is not a second brain and it holds no memory: it is a process the brain starts, asks for
one observation or one action, and stops.

The owner's rule stands: the desktop hand stays behind the `MUTE_DESKTOP_HAND` flag, off by
default, and the flag stays off until the owner turns it on.

## Scope

In scope, in the order the code gets written:

1. **The transport.** An MCP server over stdio, protocol `2025-06-18`, answering `initialize` and
   `tools/list`, and refusing every other method by name. This is the piece that proves the client
   talks to the brain at all, and it needs no screen.
2. **Seeing.** `desktop_observe`: one screenshot of the whole screen or of one window, downscaled to
   a fixed width, returned as an image content block plus the window title and rectangle. Windows
   Graphics Capture, not GDI, because GDI returns black for hardware-accelerated windows.
3. **Acting.** `desktop_act`: `click` at a point, `type` text, `press` a key combination, `scroll`.
   Input through `SendInput` with absolute coordinates, which is what a real mouse produces. No
   driver, no injection library, no elevation.
4. **Targeting.** `overlay_annotate` draws numbered boxes on the observation before it is returned,
   and `desktop_act` accepts a box number as well as a point, so the model points at a number
   instead of estimating coordinates. A box number that is not in the last observation is refused.
5. **Lifecycle.** `session_status`, `session_resume`, `session_stop`, with the same meanings as the
   Linux hand: status says whether a session is live and what it holds; resume re-attaches after a
   pause; stop is idempotent and escalates to kill after two seconds. Beside the tools, the process
   owns a tray icon that changes colour while a session is live, and a global hotkey that stops the
   session at once.
6. **The real check.** A script, not a test, that starts the binary against a real Windows desktop
   and proves the three things a fake cannot: a screenshot comes back non-black, a computed click
   lands on the window under the point, and typed text appears in a control.

Out of scope for the first client: audio, file transfer, clipboard read, multi-monitor (v1 refuses a
machine with more than one screen rather than guess), and anything that needs an installer or a
service. It ships as one signed-capable `.exe` the owner
runs, and it is not installed as a service.

## The interface between it and the brain

There is exactly one interface, and it already exists: MCP over stdio, the same six tool names the
Linux hand declares. The brain does not learn a second protocol and does not branch on the platform.

- **Names are the contract.** `desktop_observe`, `desktop_act`, `overlay_annotate`,
  `session_status`, `session_resume`, `session_stop`. `src/runtime/desktop-tools.ts` builds the tool
  list by name, and `src/shared/autonomy.ts` classifies each name for the approval gate. A client
  that invents a seventh name is invisible to the runtime, which is the intended failure: unknown
  tools are not offered to the model.
- **One child per turn.** The brain starts the process, sends `initialize`, `tools/list` and the one
  `tools/call` it needs, then stops it. Nothing outlives the turn, so a crashed client cannot hold a
  lock on the desktop.
- **The gate is not in the client.** `runTool` in `src/runtime/index.ts` sends every declared tool
  through `decideToolCall` before the call goes out. The client does not decide whether an action is
  allowed, and it cannot be the place where a destructive action slips through. The client's own
  confirmation dialog, if any, is not a gate and is not relied on.
- **Timeouts are the brain's.** A call that does not answer inside its timeout ends the child and
  fails the call, so a hung click cannot stall a turn. The client may impose a shorter internal
  timeout, never a longer one.
- **What crosses the wire is small.** A screenshot crosses as an image block at a fixed width; a
  click crosses as a point or a box number; text crosses as text. No paths, no file contents, no
  window handles are required to be stable between calls: a handle that dies is reported as a
  failure, not retried silently.
- **Platform selection is one place.** `composition.ts` picks the binary the same way it picks
  `DESKDIVE_BINARY` today, and on Windows the default is the client's own path. One flag, one
  choice, and the runtime above it is unchanged.

## What gets written first, and what proves each step

| Step | What is written                                                             | What proves it                                                                                                                          |
| ---- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | The MCP skeleton: `initialize`, `tools/list`, refusal of every other method | The strict fake from `tests/deskdive-session.test.ts` runs against it and gets the six names; an unknown method gets `Method not found` |
| 2    | `desktop_observe` with Windows Graphics Capture, downscaled                 | On a real window: the image is not black, its width is the fixed width, and the title matches the window                                |
| 3    | `desktop_act` click, type, press, scroll through `SendInput`                | A click at a computed point makes a test window record the click; typed text appears in its edit control                                |
| 4    | `overlay_annotate` and box-number targeting                                 | The same observation drawn twice carries the same numbers; an unknown box number is refused                                             |
| 5    | `session_status`, `session_resume`, `session_stop`                          | Stop is idempotent; a killed child is reported, not retried                                                                             |
| 6    | The real check script and the numbers                                       | Three runs on a real desktop, each reporting observe and act latency in ms                                                              |

Each step is its own change with its own test, in that order. Nothing is called done on a step
without the proof named beside it.

## Decisions the owner took (2026-12-19)

1. **SendInput first, UI Automation later.** SendInput clicks a point and works on anything drawn on
   screen; UI Automation clicks a named control and survives a moved window but fails on custom-drawn
   apps. UI Automation arrives later as a second targeting mode behind the same tool name, and no
   tool name is added for it.
2. **A tray icon, and nothing else on the owner's screen.** No window, no overlay. The icon changes
   colour while a session is actually live, so the owner can see at a glance that the machine is in
   use, and a global hotkey stops the session instantly from anywhere, so stopping it never means
   hunting through menus.
3. **One screen in v1.** A machine with more than one screen is a loud failure: the client says so
   and refuses, and never guesses coordinates on the wrong screen. Multi-monitor comes later as its
   own change, with its own proof.
4. **Not signed now.** The same decision as the two installers: the first internal release is
   unsigned, and signing waits until Mute has a signing identity. Windows SmartScreen will warn on
   the unsigned build, and that warning is accepted on the owner's own machine only. It is not
   acceptable wording for anyone else's machine.

## What is not claimed

Nothing here is measured on Windows yet: no run of this client exists, and the numbers in step 6
are the first ones. The Linux hand's numbers (§23: 0.47 s first call, 0.15 s after, under Xvfb) are
the Linux hand's own and are not a Windows figure.
