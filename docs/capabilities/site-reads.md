# Site reads

A read path for sites that publish a machine-readable specification: the site and the operation
come from the installed package's own `sites/` directory, so the boundary is a list that ships with
the code rather than a prompt instruction. It reads without a browser, without a sign-in and
without cookies, and it is not a replacement for the browser on sites the list does not cover.

## Inputs

- A site name and an operation name, both matched against the specifications of the installed
  `api-anything` package: 232 specification files covering 116 sites and 355 read operations.
- The operation's declared parameters, each a string, each checked against the shape its
  specification gives.

## Outputs

- The operation's own structured fields as the tool result, and the tier the answer came from.
- A refusal that names the reason: an unknown site, an unknown operation, an operation that
  writes, an undeclared parameter, a missing required parameter, or a value that fails the
  specification's pattern.

## Rules

- Only an operation the specification marks `readOnly` runs. A site or operation the list does not
  declare is refused before anything starts.
- A value that begins with `-` is refused, so a parameter can never arrive as a flag.
- The reader runs with local-only mode on and the browserless tier only; an answer that reports a
  higher tier is refused rather than shown.
- Its state lives under the application's data directory, and the child process is given a clean
  environment, so no application secret reaches it.
- A failed answer reports its class and not the page text.

## Rejections

- A site outside the installed list, such as one the owner names from memory.
- An operation that writes, even when the site is known.
- A parameter the operation does not declare, including one that looks harmless.
- An answer that needed a browser.

## Measurement

Five sites read through the tool against the same five in a headless browser: 5,172 tokens against
9,125, counted with a local `gpt-tokenizer` (`o200k_base`), so 43% fewer in total. The reader is
not smaller on every site: amazon is 6.4 times smaller, google-flights 1.6 times, airbnb about
even, and youtube and bbc came out smaller in the browser. The browser side also moved between two
loads of the same URL (youtube 10,285 then 1,909 bytes), so only the total is stable. Wall time was
307 to 1,380 ms per read against 2,190 to 2,783 ms per page plus a 1,500 ms settle, and the reader
opens no browser at all. Every number in this section was measured on 0.10.9; the token counts are
`gpt-tokenizer` estimates, not a provider's own count.
