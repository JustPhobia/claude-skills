---
name: ado-log-work-hours
description: Record hours worked on an Azure DevOps work item using its built-in Completed Work and Remaining Work fields, with an optional history note. Use when the user says "log 2 hours on 1234", "add time to the work item", "update completed work" or "I spent 90 minutes on ...". Not for the paid Time Log extensions, which store time elsewhere.
---

# Log hours on a work item

Azure DevOps Tasks, Bugs and similar items carry **Completed Work** and **Remaining Work** in hours. `${CLAUDE_PLUGIN_ROOT}/scripts/ado.py log-hours` adds to Completed Work, takes the same hours off Remaining Work (never below zero), and can add a note to the item's history.

First time, or after an authentication error: use the `setup-ado-connection` skill. The token needs **Work Items: Read & write**.

## What it does not do
- It keeps running totals only. There is no per-day entry, so it does not replace a timesheet.
- Time-tracking extensions (for example "Time Log") store their data in their own places, and some have no public interface. If the organisation uses one, this skill will not update it: say so and leave that part to the person.
- Some work item types have no hours fields. The server then refuses the change and the script prints its message.

## Steps
1. Get the work item id, the time, and a short note on what was done. Do not guess any of them. The time can be `1.5`, `1.5h`, `90m` or `1h30m`; a bare number is hours.
2. Dry run, which reads the item and prints the change without writing:
   ```
   python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py log-hours ID TIME --note "NOTE"
   ```
   Add `--remaining-to N` to set Remaining Work to N hours instead of subtracting.
3. Show the person the line `change: Completed work A -> B; Remaining work C -> D` and wait for a yes. This changes shared project data.
4. Write it by running the same command with `--apply`. The write is guarded by the item's revision, so it is refused if someone edited the item in between: run the dry run again.
5. Report what was written. Never log the same hours twice: if unsure whether an earlier call went through, read the item with `ado.py get ID` first.

On Windows use `py -3` for `python3`.
