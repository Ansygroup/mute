# Security policy

## Reporting a vulnerability

Please do not open a public issue, pull request or discussion for a security problem.

Report it privately through this repository's Security tab, "Report a vulnerability". That opens a private advisory only the maintainers can see.

Mute is a modified version of Nod (Apache-2.0, Copyright n8n GmbH). A problem in what this repository ships belongs here: Nod's maintainers do not maintain this product, so their disclosure programme is not the place for it and they cannot fix it.

A useful report says:

- the version or commit you tested
- what you did, step by step, so it can be repeated
- what you expected and what happened instead
- what an attacker could do with it, and under what conditions
- any fix you would suggest

## What to expect

We will acknowledge a report, tell you whether we could reproduce it, and say what we intend to do. We will not ask you to keep quiet about a problem we are not fixing.

If you want credit, say so and we will name you when we publish the fix. If you would rather stay anonymous, we will leave you out.

## What is in scope

- the application and its runtime
- the isolation between tasks, projects and containers
- the permission and approval model: anything that lets an action run without the owner's consent, or that widens what a task may do
- the local bridge between the app and the desktop
- the handling of secrets, keys and credentials
- anything that would let one project act on another's accounts

## What is out of scope

- vulnerabilities in the model providers and other third-party services
- problems that need the attacker to already hold the owner's machine, account or keys
- reports from automated scanners with no demonstrated impact
- builds that someone else modified and republished; a problem in this repository's own code is in scope

## Supported versions

Fixes go to the current release line. If you are on an older build, the first step is to update.

## No bug bounty

There is no payment for reports. We will still credit the work.
