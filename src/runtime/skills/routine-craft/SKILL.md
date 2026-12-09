---
name: routine-craft
description: 'Write a schedule that runs well with nobody watching: no duplicates, a self-contained prompt, a fitting schedule, stop rules, a quiet "nothing new" reply, and a known place for results to land.'
license: MIT
metadata:
  title: 'Routine Craft'
  category: 'Mute'
  author: 'androoAGI/starnet'
---

A schedule is a saved prompt the scheduler fires on its own. Nobody reads it at run time, nobody answers its questions, and it runs again tomorrow whether or not today's run was any good. Write it for that reader.

## Method

1. **Check what exists (`schedule_list`).** It shows every schedule, its schedule, last status and last error, and whether the scheduler is armed or stopped by the the stop switch. If a near-identical schedule exists, improve it with `schedule_update` instead of adding a twin — Mute refuses duplicates and never recreates a schedule the owner deleted.
2. **Write the prompt as a complete brief.** It is the only context the run gets. Include the goal, the sources or files to use, the bar for "worth reporting", the output shape, and where to save anything durable. No "as discussed", no "like last time".
3. **Give it a memory if it compares runs.** Inside a scheduled run, `memory_read` and `memory_learn` keeps a private scratchpad for that schedule alone — up to 8,000 characters, surviving restarts. Store the baseline (last value seen, last item id), never a log.
4. **Build in the silent path.** Tell the schedule: if nothing crossed the bar, reply exactly `[SILENT]`. A silent run delivers nothing and pings no one; a failed run always reports.
5. **Pick the schedule for the job, not the habit.** The tool takes forms like `every 6h`, `0 9 * * 1-5`, `in 2h`, or an ISO time. Pass `timezone` with a cron expression. Use `repeatTimes` for a schedule that should end.
6. **Choose the agent and model on purpose.** Pass `agentId` (or `agentHint`) so the schedule runs on the right specialist. Pin `model`/`provider` when a cheaper model does the job.
7. **Decide where results land.** `local delivery` keeps results on Mute; `delivery back to the chat` returns each result to the chat or session the schedule was created from. Set `attachToSession` when replies should continue from the result. To feed one schedule from another, use `contextFrom`, with `monitorMode` to run only when the upstream output changed.
8. **Name what it cannot do alone.** A schedule that needs the terminal needs the owner to grant that in the ROUTINES panel, and rewriting its prompt later clears the grant. Unattended runs are time-bounded (eight minutes by default), so size the job to fit.
9. **Create it (`schedule_create`) and read the answer.** Report `enabled`, `nextRun` and the last run status exactly as returned.
10. **Prove one run.** a one-time schedule queues the schedule for the scheduler's next tick; it does not run it now. Check `schedule_list` afterwards for `nextRun` and the last run status, then read the result where `deliver` says it lands.

## Rules

- **Never use shell, crontab or the operating system's task scheduler for a Mute schedule.**
- **Never say "it ran" after run_now.** It is queued; say so, and report the real outcome once `schedule_list` shows it.
- **Never promise "this runs daily" over a disarmed or paused scheduler** — repeat what the tool said.
- **A schedule that fails five times in a row pauses itself.** Find and fix the cause before resuming it.
- One job per schedule. Two unrelated jobs in one prompt fail together and report muddled.

## Done means

The schedule exists once, `schedule_list` shows a real lastStatus of ok (or a clean [SILENT]) from at least one run, and that run's result was found where `deliver` says it lands.

## Output

Routine name, agent, schedule with timezone, delivery, the stop rule, the first run's outcome as recorded, and anything that needs the owner (a grant, arming the scheduler).
