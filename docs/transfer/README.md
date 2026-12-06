# Transfer pack

What someone taking over Mute needs that is not in the code: how each capability is proven, the
rules that decide what Mute may do, the decisions behind the runtime, and what is still missing
for unattended operation. Each file names the code and the tests it describes, so nothing here
has to be trusted on its own.

| File                                     | What it holds                                                    |
| ---------------------------------------- | ---------------------------------------------------------------- |
| [capabilities.md](capabilities.md)       | One line per capability: a binary acceptance check and its test  |
| [operating-rules.md](operating-rules.md) | Money, identity, privacy, and when Mute asks instead of deciding |
| [decisions.md](decisions.md)             | Decisions with their reasons, and mistakes that were fixed       |
| [plan-24-7.md](plan-24-7.md)             | The ranked plan for running unattended, with what is left        |

The catalogue of record is `docs/capabilities/catalog.json`: it holds status, path, test and a
measured number per capability, and `scripts/capability-check.mjs` fails the build when a row
names a test that does not exist or a capability marked working has no number. This pack does not
repeat those numbers; it states the check that has to pass.
