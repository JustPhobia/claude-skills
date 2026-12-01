---
name: setup-vault
description: Set up an Obsidian vault for Claude Code in one call. Builds a new vault with the vault-kit practices, or reviews and improves the person's existing vault, then installs and verifies the context tooling. Use when the user says "set up vault-kit" or "set up my Obsidian vault for Claude".
---

# Set up a vault

Works on Linux and Windows 10/11. Prerequisites the user installs themselves, never you: Obsidian (https://obsidian.md/download), Node 24 or newer, and uv (https://docs.astral.sh/uv/getting-started/installation/). The plugin already provides the hooks and the codegraph and context-mode servers; this skill never edits `settings.json` and never runs `claude mcp add`.

Every write waits for the person's approval of that step. Re-running the skill is safe: each step changes nothing once done. The commands below use `S="node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs"`.

## 1. Orient
Ask: where is the vault (or where should a new one go), and do they have code repos to map (a short name and path each). Then run, read-only: `node ${CLAUDE_PLUGIN_ROOT}/scripts/check.mjs`, `$S survey --vault <path>` and `$S preflight` (a HEAD request to every host step 6 downloads from; it downloads nothing). Tell them what the survey found. If preflight reports a host BLOCKED, say so now, before the interview and git steps, and let them fix the connection first; do not work around it. **If the vault already has notes and is not a git repo, run step 4 (Git) next, before step 2**: every write into a non-empty vault needs a git repo to undo to. On a re-run, `newOrUpdated` in the survey lists practices that are new or have a higher version than the set recorded in `.vault-kit/created.json`: offer only those.

## 2. Branch
**New or empty vault** (survey shows no notes). Run `$S plan scaffold --vault <path>`, show the file list, and apply with `$S apply scaffold --vault <path>` after approval. It never overwrites. It also writes `.obsidian/templates.json` (templates folder) and `.vault-kit/created.json` (every file it made, with sha256; it is committed so undo works on another machine). Then tell them to open the folder as a vault in Obsidian once. Only if the Templates core plugin does not show the folder: Settings, Core plugins, Templates, folder `90 System/Templates`.

**Existing vault.** The owner's practices win: if the vault already does something that serves the same purpose as a vault-kit practice, that counts as having it, and vault-kit uses the owner's way and never adds its own beside it. Never restructure, rename or move anything. Read `${CLAUDE_PLUGIN_ROOT}/practices.md` (each practice has a Purpose and Equivalents).
1. Show a three-column table from the survey: practice, `present` / `equivalent` / `missing`, evidence path (for `equivalent`, say which equivalent matched). Use `suggestedConventions` from the survey.
2. For each `equivalent` say what vault-kit will use ("your `4 Archive`, your `Templates` folder, your `Index.md`"). After approval write it: `$S apply conventions --vault <path> --set archive="4 Archive" --set templates=Templates ...` (roles: home, archive, templates, projects, knowledge, ideas, lessons, goals, claude-notes, current-state, reviews, maps). Every later step reads `.vault-kit/conventions.json`: undo, scaffold, vault-facts, check, the two workflow skills and the router.
3. Offer only the `missing` practices, one at a time, each placed in the owner's folders: either a diff through the `vault-change` skill, or `$S apply scaffold --vault <path> --only <role,...>` (it refuses a whole scaffold into a non-empty vault, and writes only the named roles at their convention paths). If they already have a `CLAUDE.md` or `AGENTS.md`, extend it only with an approved diff; never replace it.
4. If you see a practice of theirs that serves a purpose vault-kit has no entry for, say so and leave it as it is.
5. Every `apply` that writes into an existing vault needs a clean git repo (it commits an empty `vault-kit checkpoint before <step>` restore point) and refuses a non-empty vault that is not a git repo until `apply git` has run, which is why step 4 comes first for such a vault. Their own notes are then untracked, so they commit those themselves first. Tell the person; do not work around it.

## 3. Interview
Fill the goals document (`90 System/Goals and Intended Use.md`, or their existing one) and the private-files list in `CLAUDE.md` (the `{{private files}}` placeholder) from the person's own words. Ask one short question per section: why the vault exists, what they are working towards, what they will not trade away, how they want Claude to work with them, what goes in, what stays out. For private files ask what must never be copied into notes (documents, finance, IDs, secrets, client material). Write back a draft in their words, show it, and write it only after they approve. Do not invent goals. If they decline a question, leave that section as it is.

## 4. Git (local only; before the guard, which needs a git vault; before step 2 for an existing vault that is not a repo)
Offer `$S apply git --vault <path>`. It runs `git init` plus `.gitignore` if the vault is not a repo, never adds a remote, never pushes. Add `--commit` only if they approve one first commit (explicit paths). If the vault sits in OneDrive, Dropbox, Google Drive, iCloud Drive or Syncthing, or Obsidian Sync is on, the command warns that a `.git` folder can break there and refuses without `--synced-ok`: relay the warning and let them choose.

## 5. Enforcement (offer, then apply after approval)
`$S plan guard --vault <path> [--private <path>]... [--hook]`, show it, then `apply guard` with the same options. It merges into `<vault>/.claude/settings.json` add-only (backs up first): deny rules for Read, Edit and Write on each private path from the interview, and allow rules for read-only git, ls, grep and find. `--hook` adds a project hook (`tools/vault-guard.py`) that blocks rm inside the vault, adding everything or a whole directory to git, and git push, naming the safe way. Say plainly that this is enforcement, unlike the CLAUDE.md text.

## 6. Tooling
1. `$S plan` and show the whole plan. Relay every WARNING (programs missing from PATH; hand-wired hooks or servers that would run twice: tell them to remove those; do not edit them).
2. `$S apply install` after approval (rtk, npm tools, graphify, Python 3.14, the embedding model and the optional reranker, about 46MB together).
3. For each repo to map: `$S apply vault --vault <path> --map <name>=<repo>[:<notes folder>,...]`. The first build is slow. Afterwards offer to create or link that repo's project note in `10 Projects/` (from the Project Template, with `repo:` and `map:` filled) through the `vault-change` skill. Optionally, per repo and only with approval: `$S apply repo-pointer --repo <path> --note <vault note>` adds a marked block to the repo's `CLAUDE.md` pointing at the project note and its progress; re-running replaces only that block, and it never commits in the repo.
4. Ask whether to rebuild the maps on a timer (default weekly). If yes: `$S plan schedule --every weekly`, show it, then `$S apply schedule --every weekly`. Linux uses a systemd user timer; Windows uses Task Scheduler (`schtasks`, written but untested). `--every off` removes only what vault-kit made.
5. Regenerate the current-state note: `uv run -q --script ${CLAUDE_PLUGIN_ROOT}/tools/vault-facts.py`.

## 7. Habits
Tell them the weekly review is a habit they start by asking Claude "weekly review" (template in `90 System/Templates/`); nothing runs on a schedule except the map rebuild. Also tell them how search works: on code and vault questions in a mapped repo a hook puts the closest hits in front of Claude, and when those look off the same hook prints one command that reorders them with the reranker (`graphrag.py ask <map> "..." --rerank`, about 1.5 s more). Reranking is never automatic.

## 8. Finish
Run `$S apply verify`. Call setup done only if it exits 0 with no FAIL; otherwise list the failing rows and fixes. Tell them to restart Claude Code after enabling the plugin. Summarise: what now exists, what they skipped, and the command to rerun each step. To take back what vault-kit created: `$S apply undo --vault <path>` moves unchanged files to `99 Archive/vault-kit-undo-<date>/`, keeps and lists edited ones, removes the timer and deletes nothing.
