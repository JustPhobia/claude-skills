---
name: session-handover
description: Close a working session so a new chat can resume cold. Records decisions and lessons, updates the project's progress "Start here" block, regenerates the current-state note, commits the vault locally and prints the one line that resumes. Use when the owner says "wrap up", "handover" or ends a long session.
---

# Hand over the session

The vault path is `vault` in the vault-kit config (`~/.config/vault-kit/config.json`). If `<vault>/.vault-kit/conventions.json` exists, use its role-to-path map (projects, lessons, claude-notes, current-state, maps, ...) instead of the default folder names below; the owner's own folders win. Follow the vault's `CLAUDE.md` for approvals: draft the changes below and apply them through the `vault-change` skill (one diff, one approval).

1. **Decisions.** For each decision made this session, add an entry at the top of the project's `decisions.md`: the date and decision, what was decided, why and what it was chosen over, and what would make you revisit it. Skip anything not actually decided.
2. **Lessons.** For each correction the owner gave, add one line at the top of the entries in `90 System/Lessons.md`: date, area, what happened, **Next time:** the rule. If there were none, add none.
3. **Progress.** Rewrite the "Start here" block at the top of the project's `progress.md`: goal, status, next step, blocked on, read next. Keep it to a few lines. Add a short dated section below it for what was done, newest first. Do not paste logs.
4. **Notes touched.** If the session changed a spec or design note, update it so it matches what now exists. Update the folder `_Map.md` for any note added or moved.
5. **Claude's notes.** Only if something held up this session and will help next time, add one line to `90 System/Notes From Claude.md`. Otherwise add nothing.
6. **Current state.** Run `uv run -q --script ${CLAUDE_PLUGIN_ROOT}/tools/vault-facts.py` to regenerate `90 System/Vault Current State.md`. Do not edit it by hand.
7. **Commit locally.** If the vault is a git repository, commit exactly the files changed in steps 1-6 by explicit path (`git add -- <paths>`, then `git commit`). Never `git add -A`, never push, never add a remote.
8. **Print the resume line.** One line the owner can paste into a new chat, for example: `Resume <project>: read 40 Projects/<project>/progress.md "Start here", then <the next step>.` Use the real project path and next step.

Report what was written (a diff stat) and anything you chose not to record and why.
