---
type: system-reference
status: active
created: {{date}}
---

# Lessons

Mistakes and surprises, kept as rules so they are not repeated. Newest first. Read the first 40 lines at the start of substantial work; read further only when searching for something.

## How to use this log
- **When to add one:** the owner corrects you; a hook or check blocks you; something you were sure of turned out wrong; the same mistake appears twice. Not for one-off facts (they belong in the note they are about). Never put a secret or private detail here: name the file, not its content.
- **How to add:** one line at the top of Entries, in the format below. This is a standing permission: add it, then report the change with a diff stat. Never delete an old line. To retire one, append `superseded <date>: why`.
- **Name the source:** end the line with where it came from (a commit, a note, or the check that fired) so a later reader can verify it. A lesson is a lead, not a fact: before acting on one that names a file or command, confirm it still exists.
- **Repeats become rules:** a lesson seen twice moves into `CLAUDE.md` or a skill, shown as one diff for approval. Leave the log line and append `promoted <date>`. When a mistake can be detected mechanically, prefer a check (hook, script, test) over a prose rule.
- **Keep it short:** every rule is read in every session, so keep only the ones that still prevent a real mistake. At the weekly review, retire entries whose cause is gone.

Format:

`- 2000-01-31 | area | what happened. **Next time:** the rule. (source: commit abc123)`

## Entries
