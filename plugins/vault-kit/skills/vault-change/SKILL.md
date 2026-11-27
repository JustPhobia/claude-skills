---
name: vault-change
description: Change vault notes the safe way. Draft in a temp folder, show the diff, apply only after approval, refuse if a target changed since drafting, verify byte for byte, commit by explicit path. Use for any create or edit of vault files that is more than a single line in a log.
---

# Change the vault, safely

Use this for any edit or new note in the vault except the standing files named in the vault's `CLAUDE.md` (lessons log, Claude's notes, current-state note). The vault path is `vault` in the vault-kit config (`~/.config/vault-kit/config.json`). If `<vault>/.vault-kit/conventions.json` exists, use its role-to-path map (home, archive, templates, projects, lessons, ... and the map file name) for every folder named below; the owner's own folders win.

1. **Draft outside the vault.** Make a scratch folder (for example `mktemp -d`). For each file you will change, copy the current vault file there as `<name>.orig`, then write the new text as `<name>.new`. New files have no `.orig`. Never edit the vault file at this stage. Record each target's sha256 (`sha256sum`) now.
2. **Show one diff.** `diff -u` of every `.orig` against its `.new` (new files against `/dev/null`), all in one message, with the list of target paths. Say what each change is for in a line. Ask for approval of this exact diff. If the owner asks for changes, redraft and show it again.
3. **Check nothing moved.** Immediately before applying, recompute each target's sha256. If any differs from the hash recorded in step 1, stop: someone edited it. Redraft from the current file and show the new diff. Never overwrite.
4. **Apply.** Copy each `.new` over its target (create parent folders for new files). Touch only the approved targets.
5. **Verify byte for byte.** `cmp` each target against its `.new`. Any difference is a failure: report it and do not commit.
6. **Commit by explicit path.** If the vault is a git repository: `git add -- <each target path>` then `git commit -m "<what and why>"` for exactly those paths. Never `git add -A` or `git commit -a`. Never push; never add a remote.
7. **Keep maps current.** If you added or archived a note, the change set already includes the folder's `_Map.md` update.

Rules: nothing is deleted (move to the archive folder, with approval). Private files listed in `CLAUDE.md` are never read into a draft or copied. If the diff is larger than the owner can reasonably review, split it into steps and approve each.
