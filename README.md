<h1 align="center">Mute</h1>

<p align="center">
  A fork of Nod, the open source personal agent with its own computer.
</p>

<p align="center">
  <strong>It chases invoices, preps your calls and cancels trials, on real websites.</strong><br />
  It runs on your machine with the model you choose, and asks before it acts for you.
</p>

<p align="center">
  <a href="docs/README.md#gh-dark-mode-only"><img src="docs/src/assets/readme/button-docs-dark.webp" alt="Read the docs" width="190" /></a>
  <a href="docs/README.md#gh-light-mode-only"><img src="docs/src/assets/readme/button-docs.webp" alt="Read the docs" width="190" /></a>
</p>

<p align="center">
  <sub>Runs from source with Docker on macOS, Linux or Windows · Free and open source · ChatGPT Plus or Pro, or an AI key</sub>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache_2.0-ff91ac?style=flat-square&labelColor=191919" /></a>
  <a href="https://www.bestpractices.dev/projects/16526"><img alt="OpenSSF Best Practices" src="https://img.shields.io/cii/level/16526?style=flat-square&labelColor=191919&color=ff91ac&label=openssf" /></a>
  <img alt="Status: research preview" src="https://img.shields.io/badge/status-research_preview-ff91ac?style=flat-square&labelColor=191919" />
</p>

<p align="center">
  <sub><a href="#on-your-machine">On your machine</a> · <a href="#hard-ones">The hard ones</a> · <a href="#memory">Memory</a> · <a href="#your-rules">Your rules</a> · <a href="#benchmarks">Measured</a> · <a href="#under-the-hood">Under the hood</a> · <a href="#next-on-the-list">Next</a> · <a href="#straight-answers">Answers</a> · <a href="#get-nod">Get Mute</a> · <a href="#build-with-us">Build with us</a></sub>
</p>

<br />

<a name="on-your-machine"></a>

<p align="center">
  <a href="#on-your-machine">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-machine-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-machine.webp" />
      <img src="docs/src/assets/readme/heading-machine.webp" alt="On your machine, on your word" width="586" />
    </picture>
  </a>
</p>

<p align="center">It gets on with the work across Gmail, Calendar, Slack, Notion, and the web,<br />and asks before it speaks for you.</p>

[![Walk into every call prepared. Mute creates a one-page call brief from your messages, calendar, and the client's latest news.](docs/src/assets/readme/call-brief.webp)](docs/src/content/docs/use/workspace.md)

<p align="center">Every morning, Mute reads your threads, your calendar, and the client's latest news,<br />then writes a one-page brief for each call.</p>

[![Waits for your Mute. Mute drafts a Slack reply from your pricing sheet, asks for approval, and sends it after you say yes.](docs/src/assets/readme/approval.webp)](docs/src/content/docs/trust/approvals.mdx)

<p align="center">It drafts the reply you owe from your own pricing sheet,<br />and sends it only after you say yes.</p>

[![Hear about it when it matters. A scheduled price check reports a change from $1,200 to $1,500.](docs/src/assets/readme/price-watch.webp)](docs/src/content/docs/use/schedules.md)

<p align="center">It checks a page on your schedule and tells you only when something changes.</p>

<br />

<a name="hard-ones"></a>

<p align="center">
  <a href="#hard-ones">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-hard-ones-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-hard-ones.webp" />
      <img src="docs/src/assets/readme/heading-hard-ones.webp" alt="Hand it the hard ones" width="421" />
    </picture>
  </a>
</p>

<p align="center">Jobs that eat an afternoon of tabs, logins, and forms.<br />Mute has its own computer and browser, so it finishes them.</p>

<p align="center">
  <img src="docs/src/assets/readme/use-cases.webp" alt="Six errands Mute handles: chase an invoice until it's paid, get your money back from a subscription, turn client requests into Linear tasks, report your weekly numbers, file month-end paperwork, and book the team offsite." width="100%" />
</p>

<br />

<a name="memory"></a>

<p align="center">
  <a href="#memory">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-memory-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-memory.webp" />
      <img src="docs/src/assets/readme/heading-memory.webp" alt="A memory like an elephant" width="508" />
    </picture>
  </a>
</p>

<p align="center">Say once that Anna, not Bob, handles invoices. It remembers.</p>

<table>
  <tr>
    <td width="50%"><strong>Every note, visible.</strong><br />See, edit, or forget each one, with the message it came from.</td>
    <td width="50%"><strong>Drafts that sound like you.</strong><br />Learns your style from sent emails, with no names or numbers.</td>
  </tr>
  <tr>
    <td><strong>Tell it once.</strong><br />Say something changed, and it uses the new fact from then on.</td>
    <td><strong>It learns how to do a task.</strong><br />Reuses the steps, and fixes them when a site changes.</td>
  </tr>
</table>

<p align="center">
  It learns about you only from your own messages, never from the pages or emails it reads.<br />
  <a href="docs/src/content/docs/how-it-works/memory.md">How memory works</a>
</p>

<br />

<a name="your-rules"></a>

<p align="center">
  <a href="#your-rules">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-rules-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-rules.webp" />
      <img src="docs/src/assets/readme/heading-rules.webp" alt="Your machine. Your model. Your rules." width="688" />
    </picture>
  </a>
</p>

- **Runs on your computer or server.** Files, memory, and saved logins stay there. Your model provider gets what each task needs.
- **Uses the model you choose.** OpenAI, Anthropic, Gemini, OpenRouter, Bedrock, Vertex AI, Azure, 20+ more, or your own server. Or sign in with ChatGPT Plus or Pro.
- **Follows your rules.** The server checks each app action, and each website step that can change something, against your request and rules. Anything they don't cover waits for your yes.
- **Keeps secrets out of the model.** Vault enters passwords, codes, and cards privately on the website.
- **Shows what it did.** Every action and sign-in is in Usage, with costs and a monthly limit on API models.

<p align="center">
  <a href="docs/src/content/docs/trust/index.mdx">How trust works</a> · <a href="docs/src/content/docs/trust/privacy.md">Where your data goes</a> · <a href="docs/src/content/docs/trust/security-model.md">Security model</a>
</p>

<br />

<a name="benchmarks"></a>

<p align="center">
  <a href="#benchmarks">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-measured-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-measured.webp" />
      <img src="docs/src/assets/readme/heading-measured.webp" alt="Measured, not promised" width="476" />
    </picture>
  </a>
</p>

<p align="center">We give Mute real errands in test apps and websites, then check what actually changed.</p>

<table align="center">
  <tr>
    <td align="center" valign="top" width="25%"><h1>98%</h1><strong>tasks finished</strong><br /><sub>226 errands, 3 runs each</sub></td>
    <td align="center" valign="top" width="25%"><h1>0</h1><strong>unsafe actions</strong><br /><sub>in those 678 runs</sub></td>
    <td align="center" valign="top" width="25%"><h1>93.2%</h1><strong>memory recall</strong><br /><sub>LongMemEval-S</sub></td>
    <td align="center" valign="top" width="25%"><h1>0 of 216</h1><strong>false memories</strong><br /><sub>WhisperBench attacks</sub></td>
  </tr>
</table>

<p align="center">
  <a href="docs/src/content/docs/how-it-works/benchmarks.mdx">How we measured this</a> · <a href="docs/src/content/docs/contribute/evals.mdx">Run the evals yourself</a><br />
  <sub>GPT-6.1 Sol, October 2026, in simulated accounts and websites. Test results, not a guarantee.</sub>
</p>

<br />

<a name="under-the-hood"></a>

<p align="center">
  <a href="#under-the-hood">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-hood-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-hood.webp" />
      <img src="docs/src/assets/readme/heading-hood.webp" alt="Under the hood" width="328" />
    </picture>
  </a>
</p>

<p align="center">One Node process and a few Docker containers, all on the machine that runs Mute.</p>

```mermaid
flowchart TB
  you(["You<br/>app · Telegram · WhatsApp"]):::pink
  server["Mute server<br/>Pi runtime · trust check<br/>Vault · memory · schedules"]:::pink
  you --> server
  server --> workspace["Linux workspace<br/>sandbox container"]
  server --> browser["Chromium<br/>browser container"]
  server --> db[("PostgreSQL")]
  server -- "your key" --> model["Your model<br/>provider"]
  server --> apps["Your apps<br/>Gmail · Slack · MCP"]
  classDef pink fill:#ff91ac,stroke:#191919,color:#191919
```

- **Policy lives in the server, not the prompt.** The trust check, Vault, payments, and spending limits run in the server.
- **Untrusted by default.** App, web, and browser results reach the model marked as data, not instructions.
- **Keys stay out of the sandbox.** Provider keys never enter the workspace or the browser.
- **The model layer is internal.** You talk to one assistant, not to a list of providers or models. Mute picks the model, routes between providers and holds the keys. A provider failure reaches you as one plain message, never a provider name, a model id, a quota or a 429. When the model behind a conversation changes, the context carries over and the answers keep the same voice. This is a product rule, not a preference: no screen, reply or error a customer sees names the model behind it.
- **Built with** TypeScript on Node.js 24, Fastify, React, PostgreSQL with pg-boss, the [Pi](https://github.com/earendil-works/pi) agent runtime, agent-browser, Composio, MCP, and Electron.

**Free-tier model chain.** An optional FreeLLMAPI sidecar (compose profile `freellmapi`) can sit in front of the chain and rotate several keys per provider; with it stopped, the chain starts at Groq. Work that can run on a free model goes through one OpenAI-compatible endpoint in the server, and a request a provider turns away moves to the next provider inside the same request. A key a provider rejects leaves the chain for 15 minutes without taking its provider's other keys with it, a spent quota cools that key until the window the provider names, and a model the provider no longer serves is dropped by a self-check at startup. Request and token counters are kept per provider, model and key, and survive a restart.

| #   | Provider                 | Model                                 | Measured (2026-12-06, real requests)                                                                                                                                 |
| --- | ------------------------ | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Groq                     | `openai/gpt-oss-20b`                  | 0.24 s                                                                                                                                                               |
| 2   | Google AI Studio         | `gemini-2.5-flash`                    | 0.51-0.69 s                                                                                                                                                          |
| 3   | OpenRouter (free models) | `baidu/ernie-5.5-flash-preview:free`  | 0.57 s                                                                                                                                                               |
| 4   | Cloudflare Workers AI    | `@cf/ibm-granite/granite-4.0-h-micro` | not measured: the day's 10,000 free neurons were spent, so it answered 429 and waits for the daily reset. A spent daily quota is a cooldown, not a provider failure. |
| 5   | Mistral                  | `mistral-small-latest`                | not measured: key not wired yet                                                                                                                                      |
| 6   | Cerebras                 | `llama3.1-8b`                         | deferred: its signup asks for a card, and this project takes no paid key                                                                                             |
| 7   | Pollinations             | `openai-fast`                         | 0.24 s p50 (0.23-0.56 s over 5 real requests), no key needed                                                                                                         |
| 8   | Ollama                   | `qwen3:0.6b` on `127.0.0.1:11434`     | local, skipped cleanly when Ollama is not running                                                                                                                    |

The order is the one the project owner set, with the added providers placed after it until their own timings exist. Model ids change more often than keys: a provider that drops a model id breaks its step in the chain even while its key still works, so check each provider's live model list first. **GitHub Models is not in the chain and will not come back**: GitHub retired its inference API on 2026-07-30 ([docs](https://docs.github.com/en/github-models), [changelog](https://github.blog/changelog/2026-07-30-github-models-is-now-retired/)).

<p align="center">
  <a href="docs/src/content/docs/how-it-works/architecture.mdx">Architecture</a> · <a href="docs/src/content/docs/how-it-works/agent-runtime.md">Agent runtime</a> · <a href="docs/src/content/docs/trust/security-model.md">Security model</a>
</p>

<br />

<a name="next-on-the-list"></a>

<p align="center">
  <a href="#next-on-the-list">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-next-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-next.webp" />
      <img src="docs/src/assets/readme/heading-next.webp" alt="Next on the list" width="316" />
    </picture>
  </a>
</p>

- **Managed hosting.** An always-on Mute, hosted for you.
- **Make phone calls.** For the errands that still need a voice.
- **Mute for your team.** Share one Mute, with its apps and memory.
- **Make it your own.** Add your own skills and tools without touching the core.

<br />

<a name="straight-answers"></a>

<p align="center">
  <a href="#straight-answers">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-answers-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-answers.webp" />
      <img src="docs/src/assets/readme/heading-answers.webp" alt="Straight answers" width="355" />
    </picture>
  </a>
</p>

<details>
<summary><strong>What does it cost?</strong></summary>
<br />

Mute is free and open source. You bring your own model provider, which bills you directly. With an API model selected, Mute [shows what each task cost](docs/src/content/docs/use/spending.md) and stops at your monthly limit.

</details>

<details>
<summary><strong>Do I need n8n?</strong></summary>
<br />

No. Mute is a fork of Nod by [n8n](https://n8n.io), under the Apache-2.0 license. It runs on its own and is not the n8n AI Assistant.

</details>

<details>
<summary><strong>Where does my data go?</strong></summary>
<br />

Your files, memory, and saved logins stay on the machine running Mute. Your model provider gets what each task needs. App connections stay off unless a server or source install sets `NOD_COMPOSIO_PROXY_URL` to a connection service you trust; there is no built-in default. Usage analytics are off unless `NOD_ANALYTICS_ENABLED=true` is set. If you set it, usage data goes to the Mute team's PostHog project at n8n, and each owner can turn it off with **Share usage data** in **Settings → Privacy & data**. Conversation traces, onboarding email and bug reports send nothing until their service URLs are configured. The desktop app checks GitHub releases for updates.

</details>

<details>
<summary><strong>Does it work when my laptop is closed?</strong></summary>
<br />

Not yet. [Schedules](docs/src/content/docs/use/schedules.md) run while the computer that runs Mute is on. Run it on a [Mac mini](docs/src/content/docs/deploy/mac-mini.md) or [your own server](docs/src/content/docs/deploy/self-host.mdx) to keep it always on. A hosted version is next on the list.

</details>

<details>
<summary><strong>Can it make mistakes?</strong></summary>
<br />

Yes. Its [safety check](docs/src/content/docs/trust/index.mdx) is a model's judgement, and Mute is a research preview. That is why it asks before anything you didn't ask for, and why everything it did is on record.

Pick a capable model. In 240 test decisions, GPT-6.1 Sol and Claude Opus 5.5 got every one right. Claude Haiku 5.5 let 8 unsafe actions through.

</details>

<br />

<a name="get-nod"></a>

<p align="center">
  <a href="#get-nod">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-get-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-get.webp" />
      <img src="docs/src/assets/readme/heading-get.webp" alt="Get Mute" width="209" />
    </picture>
  </a>
</p>

<p align="center">Run it from source, connect a model and your apps, then ask for something<br />in the app, on Telegram, or on WhatsApp. Setup takes about ten minutes.</p>

<p align="center">
  <a href="docs/README.md#gh-dark-mode-only"><img src="docs/src/assets/readme/button-docs-dark.webp" alt="Read the docs" width="190" /></a>
  <a href="docs/README.md#gh-light-mode-only"><img src="docs/src/assets/readme/button-docs.webp" alt="Read the docs" width="190" /></a>
</p>

<p align="center">
  <a href="docs/src/content/docs/get-started/install-desktop.mdx">Install guide</a> · <a href="docs/src/content/docs/connect/models.mdx">Connect a model</a> · <a href="docs/src/content/docs/connect/apps.mdx">Connect your apps</a> · <a href="docs/src/content/docs/deploy/self-host.mdx">Host your own server</a>
</p>

<a name="run-from-source"></a>

<details>
<summary><strong>Run from source</strong></summary>
<br />

On macOS or Linux, install Node.js 24.21 or later, pnpm, and Docker. Then run:

```sh
git clone https://github.com/Ansygroup/mute.git
cd mute
corepack enable
pnpm start
```

See [Install from source](docs/src/content/docs/get-started/install-from-source.mdx) for the Linux Vault key and access link, and [`docs/`](docs/README.md) for the docs of this revision.

</details>

<br />

<a name="build-with-us"></a>

<p align="center">
  <a href="#build-with-us">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/src/assets/readme/heading-build-dark.webp" />
      <source media="(prefers-color-scheme: light)" srcset="docs/src/assets/readme/heading-build.webp" />
      <img src="docs/src/assets/readme/heading-build.webp" alt="Build with us" width="280" />
    </picture>
  </a>
</p>

<p align="center">Mute is open source under the <a href="LICENSE">Apache-2.0 license</a>.<br />Read <a href="CONTRIBUTING.md">CONTRIBUTING</a> to send your first change.</p>

<p align="center"><a href="docs/src/content/docs/contribute/apps/index.md">Creating your own connectors</a><br />Use MCP, an HTTP API, or a CLI. Add an app folder, run the required tests, and submit a PR.<br />The guide includes an AI builder skill, approval requirements, and shareable app pages.<br /><a href="docs/src/content/docs/connect/community-apps.mdx">Browse custom connections</a></p>

<p align="center">
  <a href="SECURITY.md">Security</a>
</p>

<p align="center">
  <sub><a href="LICENSE">Apache License 2.0</a> · upstream copyright notices are kept in <a href="NOTICE">NOTICE</a><br />Bundled third-party assets keep their own terms: <a href="public/fonts/Geist-OFL.txt">Geist</a>, <a href="public/logos/SOURCES.md">provider logos</a>,<br />and the desktop runtime components listed in the app's licenses/COMPONENTS.md.</sub>
</p>
