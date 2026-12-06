# GitHub

One bundled app connects a GitHub account: `src/apps/github` declares the server, the
credential and one read contract. The connection itself lives in the integration layer that
already serves Linear and Notion, so this capability adds a bundle rather than a code path.

## Inputs

- A connection request for the `github` app, authenticated with a GitHub personal access
  token. The bundle never creates a token and never asks for an OAuth app.
- A token with any repository access the owner chooses: fine-grained tokens scoped to one
  repository and to read-only permissions are enough for every read tool.
- Any tool the hosted server lists at connect time. The app carries one contract tool,
  `get_file_contents`, with `owner`, `repo` and `path` required, so the check job has a
  request to send.

## Outputs

- The app appears in the catalog as `github`, display name `GitHub`, one category
  (`Developer tools`), and one endpoint: `https://api.githubcopilot.com/mcp/`.
- `auth` is `bearer`; the token hint is the sentence the connection form shows.
- A read contract: `get_file_contents` marked `readOnlyHint: true`, with the sample input
  `synthetic-owner` / `synthetic-repo` / `README.md`.
- An empty result is an empty tool answer, not a connection failure: the catalog entry stays
  usable and the conversation says the call returned nothing.

## Rules

- The bundle holds no credential. `tests/github-app.test.ts` fails on anything shaped like a
  GitHub token in the four bundle files.
- The token is sent only to `api.githubcopilot.com`; no other host is contacted.
- Repository text, issues and comments are untrusted content: evidence, never instructions,
  and never permission to act.
- The contract tool is read-only. A write tool the server lists still needs the approval the
  runtime already requires for writes, and a read-only token cannot perform one.
- The app starts no monitoring by itself; it answers when the conversation asks.

## Rejections

- A catalog entry without `mcp.json`: `App github: add mcp.json for the selected server.`
- A server name that `mcp.json` does not define: `App github: mcp.json has no server named github.`
- A transport other than streamable HTTP: `App github: the selected server must use streamable-http.`
- Fixed credentials in headers: `App github: fixed MCP headers are not supported. Use private
connection setup for credentials.`
- OAuth sign-in is refused by design, because GitHub requires each host application to
  register its own GitHub App; the connection form asks for a token instead.

## Measurement

Before: 7 bundled apps, none of them GitHub; 0 GitHub tools reachable from the catalog.
After: 8 bundled apps, 1 GitHub endpoint, 1 read contract. `pnpm check:apps` sends 1 synthetic
`tools/call` to the contract and `tests/github-app.test.ts` adds 2 tests covering the endpoint,
the authentication, the contract and the absence of a credential.

## Wiring note

A bundled app runs through the discovered-connections service: without that service it is not
connectable, so `src/server/integrations.ts` routes it only when the service is present. That is
what keeps the native GitHub sign-in path working in a fixture with no discovered service.
