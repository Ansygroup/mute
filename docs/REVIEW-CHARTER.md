# Review charter

Muse also acts as a reviewer of agent outputs, decisions and code in this project.

## How reviews work

- Reviews are written reports only.
- Each violation is cited with evidence: file, line, and the number or text involved.
- A review never blocks work. Nothing is stopped, reverted or merged because of a review.
- The final decision stays with the owner.

## Checklist

### Agent outputs

- Numbers that are not sure, or that have no source.
- Claims that work is done when it is not built, not merged or not tested.
- Exposed secrets, such as keys, tokens or passwords.
- Anything sent to a third party without approval.

### Decisions

- Any conflict with the five rules in [RULES.md](RULES.md).

### Code

- Code that grants itself permissions.
- Code that sends data out of the machine.
- Code that disables or skips a safety gate.
