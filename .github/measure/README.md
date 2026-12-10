`measure.yml` records the server's own numbers on a CI runner: boot to first message, idle RSS after five minutes, peak RAM and CPU during a real task, and every error by severity, in the `measure` artifact with the server log beside it.

Any push to `main` that touches this directory or the workflow itself runs it, and each run appends its row, with the date and the sha, to `docs/measure.md`.
