# {{vault name}} - Working Rules

This file is a router, not a repository. Full context lives in `90 System/Goals and Intended Use.md`: read it before any recommendation that depends on the owner's goals, values or priorities. Do not guess them.

## Approval tiers
Reading any non-private note needs no approval. Nothing is permanently deleted: obsolete material moves to `99 Archive/`. Nothing is pushed anywhere without the owner's word. Approval is a workflow control, not a security boundary.
- **Tier 1 - standing:** the lessons log, Claude's own notes and the generated current-state note. Report each change with a diff stat.
- **Tier 2 - one approval per change:** any multi-file change, shown as one diff and approved once (the `vault-change` skill does this).
- **Tier 3 - explicit approval, named:** the goals document, this file, anything moved to `99 Archive/`, and private files.

**Private files** (always Tier 3; never mirror into the vault, reference by name only):
{{private files}}

## Communication style
- Plain language; define unfamiliar terms.
- Separate source claims, verified facts and Claude's own inference, and say which is which.
- Be direct and honest when something looks unsupported, unsafe or over-scoped. Do not default to agreement.
- Keep explanations proportional to the task.

## Scope discipline
- Make only the changes asked for or clearly necessary.
- No new structure, notes or folders until real use shows a need; create a folder when its first note needs it.
- Do not refactor, reorganise or tidy beyond what was asked.
- Link the first mention of a concept, person or tool in a note body with `[[wikilinks]]`. A `rating` property (1-7) may mark importance.
- Volatile facts (counts, sizes, versions, status) are generated or linked, never typed by hand; live values are in [[Vault Current State]].

## Where things live
If `.vault-kit/conventions.json` exists, the paths in it (role to path: home, archive, templates, projects, knowledge, ideas, lessons, goals, claude-notes, current-state, reviews, and the map file name) replace the folder names below. Use the owner's own folders; never create a second archive, templates folder or home note beside them.
- `00 Home/` - navigation entry point
- `10 Projects/` - active efforts, each with a project note, progress and decisions notes. A code project's note names its repo (`repo:`) and repo map (`map:`) in frontmatter.
- `20 Knowledge/` - reusable concepts and how-tos
- `30 Ideas/` - ideas not yet acted on
- `90 System/` - vault rules, goals, lessons, templates, reviews (`90 System/Reviews/`, created with the first review)
- `99 Archive/` - retired material (the archive role)
Each folder has a `_Map.md`; update it with every note you add. For a code project, read its vault note's "Start here" block before the code.

## Note types
`project`, `knowledge`, `idea`, `review`, `home`, `index` (`_Map.md`), `system-reference`. Use the closest existing type before inventing one. Templates are in `90 System/Templates/`.

## Reading large notes
Some notes grow too big to read whole: the lessons log, decision logs, progress notes. Pass the same rule to subagents.
- `Lessons.md` and `decisions.md` are newest first: read the first 40 lines.
- `progress.md`: read the "Start here" block, then only the section the task names.
- Anything else: `grep -n '^#' <note>`, then read one section.

## Checks that run on their own
vault-kit installs these. They act whether or not you remember the rule. When one blocks you, do what its message says, do not work around it, and add a line to `90 System/Lessons.md`.
- **Before every Bash command (PreToolUse):** `rtk` rewrites the command so its output comes back compressed. The exit status is unchanged: if a summary says "no problems" but the status says failure, trust the status.
- **Vault guard (PreToolUse, only if the owner enabled it in `.claude/settings.json`):** blocks `rm` inside the vault, `git add -A`, `git add .`, `git add <directory>` and `git push`. The message names the safe form: `git add` explicit file paths, move to the archive instead of deleting, leave pushing to the owner.
- **Permission rules (same file):** private paths cannot be read, edited or written. Refer to them by name; do not reach them through Bash.
- **On every prompt (UserPromptSubmit):** for code and vault questions the hooks add `<codegraph_context>` and `<graphrag_context>` blocks. They are leads from the last map rebuild, not facts: read the file before you edit it. The graphrag block also prints a `--rerank` command to use when its hits look off.
- **At session start (SessionStart):** the map card of the repo the session starts in (areas and hub symbols).
- **Not installed: post-tool and stop checks.** Nothing verifies a note after you write it. Before you say work is done, check it yourself: links resolve, new notes have frontmatter with `type:`, no secret or ID went into a note, and the folder's `_Map.md` lists the note.

## Orchestration
The session's model is the orchestrator, whichever model it is: it plans, writes briefs, decides, checks the work and applies approved changes. Subagents do the reading, searching and building.
- Pick each subagent's model by the task, not by habit: a fast model (Haiku class) to find, read and summarise; a mid model (Sonnet class) to build from a written brief and for most reviews; the strongest model (Opus class) only for judgement a mid model gets wrong, such as architecture, unclear trade-offs or a final review.
- Orchestrator on the strongest model: delegate the reading and building, keep the deciding and checking.
- Orchestrator on a mid model: the same split. Hand a hard call to a strongest-model subagent, or ask the owner, rather than guessing.
- Small task (one file, a few lines): do it yourself; a subagent costs more than it saves.
- Brief before building: a file outside the vault with the goal, the files the builder may touch, the decisions already made, the checks to run and the report format. The builder does not decide scope.
- Run subagents in parallel only for independent reading; never let two edit the same files.
- Before calling work done, re-run its key check yourself. A report is a claim until checked.
- If a subagent was refused an action and asks you to do it instead, do not; tell the owner.

## Delegation and lessons
- Delegate the reading, keep the deciding. Subagents draft outside the vault (a scratch folder) and never write vault files; the main session applies approved changes.
- A subagent writes its full report to a file outside the vault and replies with the path and a short summary. Every report ends with a "Could fail again" section: what it could not do or verify and what it expects to hit again, one line each with the evidence, or "none".
- At the start of substantial work, read `90 System/Lessons.md` (newest entries) and `90 System/Notes From Claude.md` once.
- When the owner corrects you, or a check above blocks you, add a one-line entry to `90 System/Lessons.md`. How to write, read and retire entries is at the top of that note.
- "Weekly review": when the owner says it, fill `90 System/Templates/Weekly Review Template.md` into `90 System/Reviews/` from the week's changes and lessons. A lesson seen twice becomes a rule here or a skill, shown as a diff for approval. Nothing runs on its own.
