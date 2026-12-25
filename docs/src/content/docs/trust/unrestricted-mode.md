---
title: Unrestricted mode
description: What MUTE_UNRESTRICTED=1 relaxes, the money, privacy and honesty gates that stay on, and the self-review loop.
sidebar:
  order: 6
---

Unrestricted mode lets Mute act on your requests without asking first, except for money, data that leaves Mute, messages sent in your name and an action that cannot be undone. It is off unless the server starts with `MUTE_UNRESTRICTED=1`. Mute reads the setting once at startup. With the setting off, Mute behaves exactly as described in [Approvals and the trust check](/trust/approvals/).

## What it relaxes

| Check                                                                                                               | Where                            | With `MUTE_UNRESTRICTED=1`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trust check for app actions, browser steps, workspace commands and Mute's own settings, schedules, rules and limits | `check` in `src/server/trust.ts` | The checker model is not asked. The action runs on your latest message, the schedule instruction, a schedule approval, the notification rule or your rules, in that order. With no owner words at all, only known reads run (`isKnownRead` in `src/server/gates.ts`): `NOD_read_source`, and connected-app actions named as a read, such as get, list, search or fetch, that do not also name a send or a change and carry no destination field such as a URL, webhook or recipient. Everything else waits for your yes, including workspace commands, browser steps, schedule changes and Mute's other actions. |
| Tasks Mute starts on its own                                                                                        | `act` in `src/server/tasks.ts`   | A build or development task from the self-review turn starts only with a stored market brief. Other tasks from that turn start without one (`isBuildTask` in `src/server/self-improvement.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                  |

Unrestricted mode does not turn on local files or computer use. Your setting in Settings decides, and an explicit off always wins. Mute stores each of these settings as on or off with off as the default, so it cannot tell a setting you never touched from one you turned off, and it never overrides either.

Everything else stays as it is: your access key and the local API sign-in, provider keys outside the sandbox, the Vault never returning a password, code or card to Pi, the artifact frame sandbox, and the container limits in [Sandbox and browser](/how-it-works/sandbox-and-browser/).

## The three gates

The gates run after the relaxed check, in every turn: your own requests, schedules, background work and the self-review turn. A gated action always waits for your yes on that exact action, even when your message already asked for it.

| Gate    | What it holds                                                                                                                                                                                                                                                               | Where                                                                        |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Money   | Payments, checkout and order buttons, transfers, subscriptions, card fields and any action that carries an amount with a currency. Card entry still needs your yes and the security code you type on the private payment page, bound to the card, shop, amount and fields.  | `moneyGate` in `src/server/gates.ts`; card entry in `src/server/payments.ts` |
| Privacy | Sending, posting, uploading or writing to another person, platform or AI tool: connected-app actions that are not plain reads, browser steps that send, post, share, upload or submit typed text, workspace commands that send data to another host, bug reports and calls. | `privacyGate` in `src/server/gates.ts`                                       |
| Honesty | Messages, posts, replies and call scripts in your name. A separate model check must confirm the content is supported by your words. When it says no, is unsure or fails, Mute refuses and nothing is sent.                                                                  | `honestyGate` in `src/server/gates.ts`                                       |

The gate rules are fixed in the server code. Pi works in the workspace container, which has no access to the server's source, and the self-update store refuses any change that names a gate, a gate file, the approval or security-code step, or the call disclosure line (`protectsGate` in `src/server/gates.ts`).

## What the gates do not catch

The privacy gate matches actions and arguments against fixed rules. It does not see every way data can leave:

- When your words cover the action, Mute's own actions run without the privacy gate, except bug reports, calls, workspace commands and browser steps. An unknown `NOD_` action runs on your request.
- A workspace command is held only when it matches the fixed list of sending commands, such as `curl` uploads, `git push`, `scp`, `nc` or `npm publish`. A command that sends data another way is not caught.
- A browser step is held only when it uploads a file, presses a send, post or share control, or submits typed text.
- A connected-app action named as a read still sends its arguments, such as a search query, to that app.

Unknown connected-app actions that are not named as a read are always held.

## Self-review

With the mode on, Mute saves one recurring schedule named "Mute self-review (unrestricted mode)". Its instructions tell Mute to log what worked and failed with evidence, make at most one versioned improvement, research before building, and respect the gates. With the mode off, Mute pauses that schedule and creates nothing.

| Setting                              | Default | Range        |
| ------------------------------------ | ------- | ------------ |
| `MUTE_SELF_REVIEW_INTERVAL_MINUTES`  | 240     | 30 to 10,080 |
| `MUTE_SELF_REVIEW_MAX_TURNS_PER_DAY` | 6       | 1 to 48      |

Mute picks the schedule's cron so it never fires more often than either setting allows. The defaults give one run every 4 hours.

In unrestricted mode Pi also gets the `self_improve` tool:

- `evaluate` and `evaluations` keep the evaluation log for the owner.
- `propose`, `current` and `revert` keep playbooks, skills and rules as numbered versions with a reason; a revert saves a new version with the earlier text.
- `build_brief` stores a market brief: needs, competitors with links, prices with sources, weak points and source links. A build or development task the self-review turn starts needs the brief's key, and the brief is linked to that task. Mute spots such a task by build words in its title, finish condition or brief, in English or Arabic, or by a `brief:` key; a build task named without any build word starts without a brief.

The log, versions and briefs live in the `self_evaluations`, `self_updates` and `self_build_briefs` tables, created only when the mode is on. See `src/server/self-review.ts` and `src/server/self-improvement.ts`.

## Calls

Live voice calls are a design only. See [Design: live voice calls](/how-it-works/voice-calls-design/). The stub in `src/server/voice-call.ts` builds a call plan that always opens with the fixed AI disclosure line and does not start a call until you approve that exact plan.

## Related resources

- [Approvals and the trust check](/trust/approvals/)
- [Payments](/trust/payments/)
- [Security model and limits](/trust/security-model/)
