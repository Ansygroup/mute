# Sandbox measurements

Measured results for the workspace-sandbox targets from the practices plan
(bubblewrap first, lightest option first). Measured 2026-12-05 on x86_64
Linux (2 GB sandbox host), bubblewrap 0.x, `src/server/sandbox/sandbox-run.sh`.
These are this machine's numbers; re-measure on target hardware before
publishing them as commitments.

| Target (plan)                            | Measured                                                         | Verdict           |
| ---------------------------------------- | ---------------------------------------------------------------- | ----------------- |
| Cold start < 1 s                         | ~3.5 ms per sandbox + command (50 runs: 173 ms)                  | pass, ~280x under |
| Warm command latency < 50 ms over native | ~3.5 ms vs ~0.02 ms native (`true`)                              | pass, ~14x under  |
| Memory per sandbox < 30 MB               | ~1.9 MB peak RSS (VmHWM of a shell in the sandbox)               | pass, ~15x under  |
| Image size < 300 MB                      | 0 MB: bubblewrap bind-mounts the host rootfs read-only, no image | pass              |

Isolation checks (all live, same run):

- Write outside the workspace (`/usr/nope.txt`): blocked (read-only file system).
- Network (`curl https://example.com`, 3 s timeout): blocked.
- Process visibility: only the sandbox's own namespace processes.
- Persistence: a file written to `/workspace` is on the host disk after exit.
- Tool root: optional pinned root is mounted read-only at `/opt/tools` and
  prepended to PATH; nothing installs at runtime.

bubblewrap is the lightest option that meets every target. gVisor and
Firecracker stay as escalation paths if a threat model needs a kernel boundary;
their cost (tens of MB and hundreds of ms) is not justified by these numbers.
