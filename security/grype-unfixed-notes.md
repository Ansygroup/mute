# Tolerated unfixed vulnerabilities: the reasons

`grype-unfixed-baseline.json` is the machine's record of what the scanner found. This file is ours:
one entry per tolerated finding that has no upstream fix, saying what it is, why it cannot be fixed,
and what would unblock it.

Not an expiry date. An expiry date rots silently - it passes, nobody renews it, and the entry either
blocks everything or is deleted without the finding being looked at. A reason has to be re-read to be
disagreed with.

The check prints a warning listing every tolerated finding with no entry here, so an un-noted
tolerance is visible on every run rather than only when someone opens this file.

Format, one section per finding:

```
## CVE-0000-00000 - package-name

- **Why it cannot be fixed:** no upstream release carries a fix; the advisory is against a dependency
  of a dependency.
- **What would unblock it:** an upstream release, or replacing the package with X.
- **Where it is reachable:** which entry point, if any, or "not reachable from any code path we run".
```
