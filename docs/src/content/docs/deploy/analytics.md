---
title: Analytics
description: What usage data a deployment can collect, who receives it, and how to turn it off.
sidebar:
  order: 4
---

Mute collects nothing by default. Usage analytics exist for an operator who wants to see how a deployment is used, and they stay off until that operator turns them on and decides where the events go.

This page describes the switch, the recipient, and exactly what an event may contain. It does not promise anything about a service you point Mute at: that service's own terms, region, and retention are the operator's choice and the operator's responsibility.

## Turning analytics on

Server and source installs send no analytics unless the deployment sets `MUTE_ANALYTICS_ENABLED=true`. Unset, empty, or any other value sends nothing.

| Variable                     | Effect                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `MUTE_ANALYTICS_ENABLED`     | `true` allows analytics events. Unset or any other value sends none from server and source installs. |
| `MUTE_ANALYTICS_ENVIRONMENT` | Labels events `production` or `development`; it doesn't enable collection.                           |
| `MUTE_ANALYTICS_ID`          | Supplies a fixed installation ID instead of the generated one. Must be a UUID.                       |
| `MUTE_FEEDBACK_ENABLED`      | Controls the separate feedback collector. `false` turns it off independently of analytics.           |

Restart Mute after changing any of them.

The owner's **Share usage data** setting in **Settings → Privacy & data** applies on top of the deployment switch. Both must allow collection before anything is sent, and turning the owner setting off stops new events immediately.

## Where events go

The recipient is compiled into the build: `src/shared/posthog-host.json` holds a host and an ingestion key. There is no runtime setting for a different project.

This build ships with an **empty key**, so it has no analytics project at all. Earlier builds carried the n8n project key inherited from the project Mute grew out of; it is no longer in this file, and the empty key is what replaced it. The empty key is a switch, not a warning: with no key Mute never creates the analytics provider, `MUTE_ANALYTICS_ENABLED=true` on its own changes nothing, and no event is built, queued or sent.

Whoever builds or deploys this repository is responsible for that file:

- A deployment that wants its own analytics fills in the key for its own PostHog project (or another compatible endpoint) and owns what that project stores.
- A deployment that wants nothing to leave leaves the key empty and `MUTE_ANALYTICS_ENABLED` unset. That is the default in `.env.example`.

## What an event may contain

Events are bounded product signals: which feature ran, how a turn ended, timings, counts, and fixed categories from Mute's own catalogs. They exist to answer questions like "how often does a scheduled run fail" and "which model provider was used", not "what did the owner say".

These never leave in an analytics event:

- Messages, replies, task titles, summaries, quotes, and answer text.
- Tool arguments and results, app records, web pages, file contents, file names, and paths.
- Names, contact details, account names, and private owner, thread, turn, and message IDs.
- Website domains, URLs, endpoint addresses, private hostnames, and IP addresses.
- Vault values and login inventories, payment amounts and currencies, card details, codes, keys, and order details.
- Raw errors, console output, and network headers or bodies.
- Owner-configured model names and endpoints. These report bounded categories such as `compatible` and `custom`.

Mute disables IP geolocation on its own events and does not create person profiles for ordinary events.

## Identity

Analytics group events by a pseudonymous ID (`local:<UUID>`) stored beside the server data root at `<MUTE_DATA_ROOT>/analytics-id`. A local desktop keeps its own ID; clients connected to one server share that server's ID. The ID survives updates while its data root exists, and removing that data creates a new one.

## Email addresses

This repository collects no email address. The onboarding step that asks for one appears only when the deployment sets `MUTE_ONBOARDING_EMAIL_URL` and configures an analytics provider; neither is set in `.env.example`. A deployment that turns it on must write its own consent text, name its own service, and handle deletion requests itself.

## Turning it off

Turning **Share usage data** off, or unsetting `MUTE_ANALYTICS_ENABLED`, stops new events. It does not recall events already sent, and it does not delete them from the project that received them: ask whoever operates that project. Opting out drops unsent events, and turning sharing back on does not revive them.

## Related pages

- [Privacy](/trust/privacy/) for the full list of what leaves the machine and who decides it.
- [Configuration](/deploy/configuration/) for the rest of the environment settings.
- [Feedback](/trust/privacy/#feedback) for the separate report path.
