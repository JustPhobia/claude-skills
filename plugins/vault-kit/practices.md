# Vault practices

The checklist the `setup-vault` skill uses on an existing vault. Each practice has a Purpose: if the vault already does something that serves the same purpose (an Equivalent), that counts as having it, and vault-kit uses the owner's way and never adds its own beside it. Detect each practice by its role: folder and note names differ between vaults. `setup.mjs survey` reports which are detected, with evidence (`present`, `equivalent` with which equivalent matched, or `missing`), and which are new or have a higher version than the set recorded in `.vault-kit/created.json` (offer only those on a re-run). Never restructure, rename or move the owner's files; offer a missing practice as a small diff, adapted to their names, one at a time.

## 1. router-claude-md
- **Version:** 1
- **Purpose:** Tell Claude, at the start of every session, where the real context lives and what rules apply.
- **Equivalents:** an existing `CLAUDE.md` or `AGENTS.md`
- **What:** A short CLAUDE.md at the vault root that routes Claude to the real context instead of holding it.
- **Why:** Claude reads it every session; a short router stays accurate, a long one rots.
- **Detect:** A CLAUDE.md or AGENTS.md at the vault root.
- **Smallest addition:** Create a CLAUDE.md of under 90 lines from `vault-template/CLAUDE.md`, adapted to the folder names that exist.

## 2. approval-tiers
- **Version:** 1
- **Purpose:** Let Claude work fast on safe things and stop where a mistake would be costly.
- **Equivalents:** approval, permission or ask-first rules written in the router
- **What:** Named levels of approval: reading is free, routine log files are standing, multi-file changes get one approval, the goals document and private files need explicit approval.
- **Why:** Claude can work fast on safe things and stops where a mistake would be costly.
- **Detect:** The router mentions approval or tiers.
- **Smallest addition:** Add the Approval tiers section from the template to the router, with their own list of private files.

## 3. archive-not-delete
- **Version:** 1
- **Purpose:** Never lose a note: retire it somewhere findable instead of deleting.
- **Equivalents:** any folder named or used as an archive (`Archive`, `4 Archive`, `_archive`), or an archive rule in the router
- **What:** Nothing is permanently deleted. Obsolete notes move to an archive folder, and moving one needs approval.
- **Why:** Lost notes cannot be recovered; archived notes cost nothing.
- **Detect:** A folder whose name contains `archive`, or the router says so.
- **Smallest addition:** Add an archive folder and one router line. Create nothing else.

## 4. folder-maps
- **Version:** 1
- **Purpose:** Give Claude a short index per folder so it finds notes without scanning.
- **Equivalents:** MOC or Map of Content notes, folder notes, an `Index` note per folder, a Dataview or Bases index
- **What:** A `_Map.md` (or equivalent index note) per folder: what belongs, what does not, how notes link, and a list of the notes.
- **Why:** Claude finds notes through the map instead of scanning the folder; the home note stays short.
- **Detect:** Two or more notes named `_Map`, `_Index`, `Index`, `MOC` or `Map of Content`.
- **Smallest addition:** Add a map to the folder the owner uses most, from the template, listing the notes already there. One folder at a time.

## 5. home-note
- **Version:** 1
- **Purpose:** One place to start, linking where everything else is.
- **Equivalents:** a root note named `Index`, `Home`, `README`, `Dashboard` or `Start here`, or the root note with the most outgoing links
- **What:** One entry-point note that links every folder map.
- **Why:** One place to start for you and for Claude.
- **Detect:** A note named `Home` or `Start here`, or a Home folder.
- **Smallest addition:** Create `Home.md` linking the maps that exist.

## 6. goals-document
- **Version:** 1
- **Purpose:** Let Claude base advice on your actual priorities instead of guessing.
- **Equivalents:** any goals, mission, about-me or north-star note
- **What:** A note in the owner's words saying what the vault is for, what they are working towards, their values and how they want Claude to work.
- **Why:** Recommendations that depend on priorities need real priorities, not guesses.
- **Detect:** A note whose name contains `goals`.
- **Smallest addition:** Run the interview in the setup skill and write the answers the owner approves. Never invent goals.

## 7. lessons-log
- **Version:** 1
- **Purpose:** Stop the same mistake happening twice.
- **Equivalents:** a `Learnings`, `Mistakes` or `Retro` note, or a lessons section
- **What:** A log of corrections, newest first, one line each ending with **Next time:**.
- **Why:** The same mistake is not made twice; the first 40 lines are cheap to read at session start.
- **Detect:** A note whose name contains `lessons`.
- **Smallest addition:** Create `Lessons.md` from the template: the format header, a short "How to use this log" section and no entries.

## 8. claude-notes
- **Version:** 1
- **Purpose:** Carry working knowledge between sessions.
- **Equivalents:** any note kept for Claude's own memory or the AI's notes
- **What:** A short note Claude keeps for itself: what has gone well here and why.
- **Why:** Carries working knowledge between sessions without cluttering other notes.
- **Detect:** A note named `Notes From Claude` or similar.
- **Smallest addition:** Create the header-only note; Claude adds to it sparingly.

## 9. current-state-note
- **Version:** 1
- **Purpose:** Look facts up instead of remembering or typing them.
- **Equivalents:** a status or stats note, a Dataview or Bases dashboard
- **What:** A generated note of counts, newest changes and tooling versions, marked do-not-edit.
- **Why:** Facts that change are looked up, not remembered or typed.
- **Detect:** A note whose name contains `current state`.
- **Smallest addition:** Run `tools/vault-facts.py` once; it writes the note.

## 10. note-types-frontmatter
- **Version:** 1
- **Purpose:** Let Claude and Obsidian queries filter notes by kind.
- **Equivalents:** `category`, `kind` or `class` frontmatter used the same way
- **What:** Every note has `type:` frontmatter from a short fixed list, with `created`, optional `rating` (1-7) and `status` where it fits.
- **Why:** Claude and Obsidian queries can filter by type; templates stay consistent.
- **Detect:** At least three notes with `type:` in their frontmatter.
- **Smallest addition:** Add the type list to the router and the templates; tag new notes only. Do not bulk-edit old ones.

## 11. link-first-mention
- **Version:** 1
- **Purpose:** Build the link graph without link spam.
- **Equivalents:** heavy, consistent wikilink use
- **What:** Link the first mention of a concept, person or tool in a note body with a wikilink.
- **Why:** Builds the link graph Obsidian and the maps use, without link spam.
- **Detect:** The router mentions wikilinks or first mentions.
- **Smallest addition:** Add one router line. Apply it to new notes only.

## 12. volatile-facts-generated
- **Version:** 1
- **Purpose:** Keep changing numbers right by generating them.
- **Equivalents:** Dataview or Bases views, or a generated status note
- **What:** Counts, sizes, versions and status are generated or linked, never typed by hand.
- **Why:** Typed numbers go stale and Claude trusts them.
- **Detect:** The router says so, or a current-state note exists.
- **Smallest addition:** Add one router line pointing to the current-state note.

## 13. large-note-rule
- **Version:** 1
- **Purpose:** Stop a huge note being read whole every session.
- **Equivalents:** a written rule in the router about reading by section
- **What:** A written rule for reading big notes: logs newest first (read 40 lines), progress notes (Start here block), anything else by headings then one section.
- **Why:** Stops a 1,000-line note being read whole every session.
- **Detect:** The router mentions large notes or reading by section.
- **Smallest addition:** Add the Reading large notes section to the router.

## 14. decision-log
- **Version:** 1
- **Purpose:** Remember what was settled and why.
- **Equivalents:** ADRs, a decisions folder, or a decisions section in project notes
- **What:** Each project keeps a `decisions.md`, newest first: decided, why, revisit if.
- **Why:** A new session learns what was settled and why, without re-arguing it.
- **Detect:** Any note named `decisions`.
- **Smallest addition:** Add the decision-log block from the project template to the one project in use.

## 15. progress-start-here
- **Version:** 1
- **Purpose:** Resume a project from a few lines instead of its whole history.
- **Equivalents:** a status, next-steps or start-here heading at the top of project notes
- **What:** Each project keeps a `progress.md` whose top block, "Start here", says goal, status, next step, blocked on, read next.
- **Why:** A new session resumes from a few lines instead of the whole history.
- **Detect:** A `progress` note containing `Start here`.
- **Smallest addition:** Add the block to the top of the active project's progress note.

## 16. vault-in-git
- **Version:** 1
- **Purpose:** History, undo, and commits that never sweep up unrelated edits.
- **Equivalents:** none (Obsidian Sync is not a replacement for undo)
- **What:** The vault is a git repository, with a `.gitignore` for Obsidian's workspace files, and commits name explicit paths.
- **Why:** History, undo and a record of what changed; commits by path never sweep up unrelated edits.
- **Detect:** A `.git` folder at the vault root.
- **Smallest addition:** `setup.mjs apply git` (local only, never pushes, never adds a remote).

## 17. diff-before-apply
- **Version:** 1
- **Purpose:** One visible, approved change at a time, and never overwriting a file edited meanwhile.
- **Equivalents:** a skill or router rule that shows a diff and waits for approval
- **What:** Multi-file changes are drafted outside the vault, shown as a diff, applied after approval, verified byte for byte, and committed by path.
- **Why:** One approval covers one visible change, and a file edited meanwhile is never overwritten.
- **Detect:** A `vault-change` skill (user, project or plugin), or the router names a diff step.
- **Smallest addition:** Use the plugin's `vault-change` skill; add a router line pointing to it.

## 18. session-handover
- **Version:** 1
- **Purpose:** Start the next session cold without losing the thread.
- **Equivalents:** a handover or wrap-up routine in the router or a note
- **What:** A ritual to close a session: record decisions and lessons, update the progress block, regenerate the current-state note, commit, print the one line that resumes.
- **Why:** The next session starts cold without losing the thread.
- **Detect:** A `session-handover` skill, or the router names a handover step.
- **Smallest addition:** Use the plugin's `session-handover` skill.

## 19. subagents-draft-outside
- **Version:** 1
- **Purpose:** Cheap models read, one writer keeps the vault consistent.
- **Equivalents:** a router rule on subagents
- **What:** Subagents read and draft outside the vault, report in a file, and end with a "Could fail again" section; only the main session writes vault files.
- **Why:** Cheap models do the reading; one writer keeps the vault consistent; failures repeat less.
- **Detect:** The router mentions subagents.
- **Smallest addition:** Add the Delegation and lessons section to the router.

## 20. repo-maps
- **Version:** 1
- **Purpose:** Find code and notes by meaning, not just by grep.
- **Equivalents:** none
- **What:** Code repos and the notes about them are mapped (graphify) and searchable by meaning (graphrag), rebuilt on a schedule.
- **Why:** Questions worded by behaviour find the right code and notes without grepping.
- **Detect:** The vault-kit config lists at least one map.
- **Smallest addition:** `setup.mjs apply vault --map <name>=<repo>`, then `apply schedule`.

## 21. note-templates
- **Version:** 1
- **Purpose:** New notes start from a consistent shape (frontmatter and headings) instead of a blank page.
- **Equivalents:** the folder named in `.obsidian/templates.json`, the Templater plugin's folder setting, any folder named `Templates`
- **What:** A templates folder with one template per note type, wired to Obsidian's Templates core plugin.
- **Why:** Consistent frontmatter is what lets Claude and queries filter notes by type.
- **Detect:** The configured templates folder exists, by whatever name.
- **Smallest addition:** Add the missing templates (project, knowledge, idea, weekly review) to the owner's templates folder; never a second folder.
