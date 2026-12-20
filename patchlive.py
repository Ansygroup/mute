p = '.github/workflows/check.yml'
s = open(p).read()

old = """      - name: Live browser tests
        timeout-minutes: 20
        env:
          TEST_DATABASE_URL: postgresql://nod:nod_ci@localhost:5432/nod_test
        run: |
          files=$(pnpm exec tsx scripts/test-shard.ts --live)
          echo "live tests: $(echo "$files" | wc -w) files, one at a time"
          pnpm exec tsx --test --test-concurrency=1 --test-timeout=120000 --test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=live-results.tap $files
          grep -E '^# (tests|pass|fail|cancelled|skipped) ' live-results.tap
"""

new = """      - name: Live browser tests
        timeout-minutes: 20
        env:
          TEST_DATABASE_URL: postgresql://nod:nod_ci@localhost:5432/nod_test
        # The browser runner times out on its sign-in often enough to redden pull requests that do
        # Not touch it: measured 2026-12-20, four of the last six runs that included this job failed
        # On `The native browser sign-in timed out.`, while the same job passed on the same code.
        # One retry, and only for that line: a real failure is reported on its first attempt, and a
        # Retry that fails again still fails this job. Nothing is skipped.
        run: |
          set -o pipefail
          files=$(pnpm exec tsx scripts/test-shard.ts --live)
          echo "live tests: $(echo "$files" | wc -w) files, one at a time"
          run_live() {
            pnpm exec tsx --test --test-concurrency=1 --test-timeout=120000 --test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=live-results.tap $files 2>&1 | tee live-run.log
          }
          summary() { grep -E '^# (tests|pass|fail|cancelled|skipped) ' live-results.tap || true; }
          if run_live; then summary; exit 0; fi
          if ! grep -q 'native browser sign-in timed out' live-run.log; then
            echo "::error::the live tests failed for a reason other than the browser sign-in timeout, so they are not retried"
            summary
            exit 1
          fi
          echo "::warning::the browser sign-in timed out; retrying the live tests once"
          if run_live; then summary; exit 0; fi
          echo "::error::the live tests failed again after one retry"
          summary
          exit 1
"""

assert old in s, 'live step not found'
s = s.replace(old, new, 1)
open(p, 'w').write(s)
print('workflow patched')
