---
name: delegate-work
description: Hand work to subagents the way this vault does it. Finds the vault's own delegation rules and agents first, routes each job to a runner, a writer or an executor, writes a brief from a template, and verifies the result before calling anything done. Use when about to dispatch an agent, or when the owner says "delegate", "use agents", "split this up", or hands over a job that is repetitive, run-heavy or broad to read.
---

# Delegate work

The orchestrator is the session talking to the owner. It keeps judgement, approval and the final claim. Agents run, read and write. An agent's "done" is a claim, not evidence.

## 0. Find this vault's own rules first

The vault's rules win. This skill only fills gaps.

1. Read the router `CLAUDE.md` (and `AGENTS.md` if present) for a delegation or orchestrator section. Follow any note it points to.
2. List `.claude/agents/` and `.claude/skills/` in the vault. If an `orchestrate` or similar skill exists, use its briefs and add only what is missing here.
3. Note which agent names exist. Map the roles below to them; fall back to `general-purpose` with an explicit `model` only when no named agent fits. Always set `model`: an unset one inherits the most expensive.
4. Note the vault's stop rules (data it must never read, jobs that must never be delegated, places agents must never write). They go into every brief.

## 1. Decide whether to delegate

- **Do it yourself:** a handful of tool calls, a lookup with a known target, anything needing the conversation's context (use a fork instead), anything that needs the owner back and forth.
- **Delegate:** broad or uncertain reading, repetitive or long runs, a settled spec that only needs typing, an independent review.
- **Never delegate:** decisions, approval, classifying data, security or permission calls, the "unclear, stop" call, the final report.

## 2. Route by role

| Role | Does | Never |
|---|---|---|
| **Runner** (cheapest model) | Runs a given command (build, test, query), reads logs or files, locates, counts, returns a fixed schema verbatim | Edits files, decides, starts agents |
| **Writer** (cheapest model) | Writes a settled note from a brief that carries every fact and path | Fills gaps, writes rules |
| **Executor** (mid model) | Writes code, tests or rules from a settled spec; investigates across files; reviews a diff. May start runners for runs inside its own unit | Re-decides the brief, starts other executors |
| **Orchestrator** | Plans, briefs, reviews the diff, verifies, decides, reports | Routine execution |

Order for one build job: executor writes, runner runs, orchestrator verifies. Independent jobs go out in parallel in one message (three to five is the useful range). Two agents on one repo need their own file ownership, a worktree, or to run in sequence.

**Unclear, stop.** If the job row is ambiguous, a step maps to nothing real, or expected behaviour is not written down, the orchestrator stops and asks. An executor never guesses a case into existence.

**Not delegable even when routine:** anything the vault says the orchestrator or the owner must start (a live run against a real system is a common one). Put the exact command in front of the owner instead.

## 3. Write the brief

A subagent knows only the brief. Put it in the session scratchpad as `<task>-brief.md` and point the agent at it.

```
# Brief: <task>
Job ID:             <row, ticket or case id>
Pack / area:        <the group this belongs to>
Repo and branch:    <remote and local path>, branch <name>. Read that repo's own
                    CLAUDE.md first; it wins over this brief if they conflict.
Goal and reason:    <what, and what the answer is for>
Settled decisions:  <exact values; the agent decides nothing>
Write only:         <explicit paths; anything else, stop and report in one line>
Read first:         <files in order>
Bound by:           <recorded decisions that apply, or "none checked">
Hard rules:
  - No credentials, tokens, .env, keys or connection strings: do not read, print,
    paste or write them. If a step needs one, stop and say which step.
  - No git commit, push, branch change, reset, clean or stash unless named here.
  - No installs, no new dependencies, no edits outside the named paths.
  - <the vault's stop rules from step 0>
  - Confirm each change in `git diff` before reporting it done.
  - Run long commands in the foreground with a timeout.
Checks:             <exact commands and the result line to report; the project's
                    own gate, once, whole; give the test count>
Return:             <fixed schema, counts and path:line, no pasted file contents>
                    Full report to <scratchpad>/<task>-report.md; reply with the path
                    and a summary under 25 lines.
                    End with "Could fail again": what you could not do or verify and
                    what you expect to hit again, one line each with evidence, or "none".
```

No credentials appear in the brief itself. Ask for the conclusion plus what is needed to check it (the answer, `file:line`, the exact quote where wording matters), never whole files back.

## 4. Verify before accepting

Delegated output is unverified until you have checked it yourself.

1. Read the full `git diff`. Check each load-bearing point of the brief against it. A fix listed as done but missing from the diff is the commonest failure.
2. Re-run the check yourself or through a second runner. Do not accept a pasted result.
3. **Test or scenario work: two green runs in a row**, from clean. A second run that differs is flaky, not done.
4. A new test is shown failing once, against the old behaviour or with the assertion broken on purpose, so it is proven to test something.
5. Re-derive any count that goes into a note or ticket. Spot-check surprising claims; an agent that disagrees with your number is worth checking, not correcting.
6. A report with no test count is refused. An agent still running is not done.

## 5. Close

- Read each "Could fail again". Anything seen twice becomes a lesson in the vault's lessons log, through the vault's own writer. A cheap mitigation goes into the next brief.
- Stop strays agents left (dev servers, browsers, test drivers): `pgrep -af`.
- Commit by explicit path yourself, only if the vault's rules allow. Agents do not commit. Nothing is pushed without the owner.
- Final report: what went to whom, what you checked yourself (commands and counts), what still stands as a claim, assumptions, anything stopped as unclear.
