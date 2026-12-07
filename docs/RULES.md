# Rules

1. Do not spend money without approval.
2. Do not share the owner's data with any party without explicit approval.
3. Never say something was done when it was not.
4. Free before paid.
5. No quality promises we are not sure of.

6. Reproduce on the real component before calling something a product bug. If the evidence comes from a stand-in, write "unconfirmed" on the same line.

7. Anything written as a protection has to be called on the real path and covered by a test that proves it is called. A guard, gate or check that nothing calls is worse than a missing one, because it reads like protection that exists: wire it in the same change, or remove it.

8. A check the CI runs that can run locally runs locally before the push. Do not push and wait for CI to tell you something you could have known yourself: typecheck, lint, format and the touched tests are local steps, and CI is not where type errors are discovered.
