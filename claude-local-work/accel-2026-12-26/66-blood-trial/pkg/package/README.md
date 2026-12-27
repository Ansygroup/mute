# Blood Browser

A whole browser in one file, built for scraping, automation and AI agents. Written from scratch in
[Blood](https://blood-lang.org) by [Context.dev](https://www.context.dev). No Chromium inside.

```sh
npx -y @context-dot-dev/blood-browser html example.com
npx -y @context-dot-dev/blood-browser screenshot example.com -o page.png
npx -y @context-dot-dev/blood-browser serve --cdp        # for Playwright and Puppeteer
```

As an MCP server for Claude Code, Codex or Cursor:

```sh
claude mcp add blood-browser -- npx -y @context-dot-dev/blood-browser mcp
```

Or install the command once: `npm install -g @context-dot-dev/blood-browser`, then `blood-browser --help`.

## Systems

- Linux on x86-64 (with AVX2) and Arm64 (Armv8.2 with dot product), glibc 2.28 or later:
  Ubuntu 20.04, Debian 10, RHEL 8, Amazon Linux 2023 or newer.
- macOS 15 or later on Apple silicon.

Windows, Intel Macs and musl (Alpine) have no program: use WSL or the Docker image
`ghcr.io/context-dot-dev/blood-browser`.

npm installs the program for your system as an optional package (`@context-dot-dev/blood-browser-linux-x64`,
`-linux-arm64` or `-darwin-arm64`). Nothing is downloaded when it runs and there are no install scripts.
If optional packages are turned off (`--omit=optional`), the command says so.

[Docs](https://bloodbrowser.context.dev) · [Source](https://github.com/context-dot-dev/blood-browser) ·
MIT licence; fonts and other third-party parts keep their own terms (NOTICES.txt).
