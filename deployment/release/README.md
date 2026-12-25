# n8n workflows

This folder maintains five of Mute's workflows on the internal n8n instance. Each script here generates or embeds the exact workflow source, and each has synthetic contract tests.

| Workflow                | Source                           | What it does                                                                                       |
| ----------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| Mute Desktop Releases   | `desktop-releases.mjs`           | Serves published desktop releases, runtime packs and update feeds without exposing a GitHub token  |
| Mute Install            | `install-workflow.mjs`           | Serves `install.sh` for Mac Terminal and `install.ps1` for Windows PowerShell                      |
| Mute Feedback           | `feedback.mjs`                   | Turns in-app feedback into a Linear issue with its reports attached                                |
| Mute Traces             | `traces.mjs`                     | Forwards opted-in, scrubbed conversation traces to the `nod` LangSmith project in the EU           |
| Mute onboarding updates | `onboarding-updates.workflow.ts` | Records an unverified email signup and fixed About you choices in Customer.io Labs; sends no email |

```sh
node --test deployment/release/*.test.mjs
```

- The release broker only serves published `mute-v*` releases from this repository, pins each asset by release and asset ID, and never streams archives through n8n.
- The traces broker refuses requests without the `x-mute-traces-token` header from the n8n credential `mute traces webhook`, answers the rest with 202, validates each trace, forwards about 600 per clock minute in total (a best-effort cost cap: a burst across a minute boundary or simultaneous runs can pass a few more), pins each to that project by its ID as one `llm` run and keeps no execution data. Official desktop builds get the token from the `MUTE_TRACES_TOKEN` release secret; anyone who unpacks the app can read it, so it keeps out scanners, not a determined sender. Its LangSmith service key lives only in the n8n credential `mute LangSmith traces`, never in Mute.
- The onboarding updates workflow exposes a public n8n webhook, accepts only versioned email submissions with a consent-checkbox claim and fixed About you choices, and rejects bodies over 2 KB after n8n parses them. Anyone can call the webhook, so the claim does not verify control of the address. The workflow stamps the receipt time on the server and identifies the person by normalized email in Customer.io Labs, where email is enabled as an identifier. Customer.io updates the existing profile or creates one if the address is new. Keep email identification enabled in Labs; otherwise the address can become a separate ID. The workflow uses the Track API credential `mute onboarding updates` (recreate it in your own instance; do not reuse the legacy waitlist credential), preserves unsubscribe state, and sends no message. Apply the retention settings in `onboarding-updates.settings.json` before publication. Do not send update emails until the double opt-in confirmation flow is ready.
- Feedback requests are versioned in `src/ports/feedback.ts`. The workflow checks every hash before it touches Linear, and repeated submissions with the same ID can't create a second issue. Execution data retention stays off. It reaches Linear as the **Mute Feedback** Linear app through the n8n credential `Mute Feedback Linear app` (Linear OAuth2 API, Actor: Application), so issues are not created in a person's name.
- Older private builds use the release broker. Publish it before an installer that depends on it, and export the current workflow version before replacing it so you can roll back.
- Public builds and installers fetch GitHub Releases directly. Check that their installer, runtime pack, and update assets resolve before publishing a release. The n8n broker remains available for older private builds.

## Recreating these workflows under Mute names

The definitions in this folder carry Mute workflow, credential and webhook names
(`mute-desktop-releases`, `mute-install`, `mute-feedback`, `mute-traces`,
`mute-onboarding-updates`; webhook paths under `mute/`). Renaming a definition does not
rename anything in a live instance, so publishing is a recreation, done by the operator:

1. In your own n8n instance, create fresh credentials under the Mute names above (GitHub
   for releases, header auth and LangSmith for traces, Linear OAuth2 for feedback,
   Customer.io Track API for onboarding). Never import a credential id from another
   instance: the release workflow takes its credential id from
   `MUTE_RELEASE_GITHUB_CREDENTIAL_ID` and its address from `MUTE_RELEASE_BASE`, and
   refuses to generate without either.
2. Generate and publish each workflow, then point the client environment at the new
   webhook paths: `MUTE_FEEDBACK_URL`, `MUTE_TRACES_URL` and `MUTE_ONBOARDING_EMAIL_URL`.
   With no address configured each client stays off; nothing falls back to a legacy path.
3. Verify each workflow end to end, then delete the legacy workflows and credentials in
   the instance and revoke their tokens at the source (the traces header token and
   `MUTE_TRACES_TOKEN`, the LangSmith service key, the Linear OAuth grant, the
   Customer.io Track key and the GitHub token). Deleting a credential in n8n does not
   revoke the token behind it.
4. Names stored in other systems are not renamed here and stay until migrated there:
   the feedback receipt marker in existing Linear issues, the consent attribute names
   on Customer.io profiles, and the LangSmith project and Linear project, team and
   label ids pinned in `traces.mjs` and `feedback.mjs`.

User-facing behaviour is documented in [Install the desktop app](../../docs/src/content/docs/get-started/install-desktop.mdx) and [Your data and privacy](../../docs/src/content/docs/trust/privacy.md).
