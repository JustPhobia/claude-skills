# claude-skills

A Claude Code plugin marketplace with one plugin, **vault-kit**. One call of the `setup-vault` skill takes you from nothing, or from your own existing vault, to a working Claude Code and Obsidian second brain: the vault practices below, plus the context tooling that makes Claude Code work well on a vault and on the code repos next to it:

- **rtk** (rtk-oss 1.2.1): compresses Bash output before it reaches the model.
- **codegraph** and **context-mode**: a code index and a tool that keeps large output out of the conversation, both provided as plugin MCP servers.
- **graphify** and **graphrag**: build a graph of a repo plus its notes, then answer "where does X happen" by meaning, locally, with the BAAI/bge-small-en-v1.5 ONNX model.
- Three hooks and the two MCP servers ship inside the plugin, so they switch on and off with it: the rtk Bash hook, a prompt hook that adds search hits to code and vault questions, and a session hook that prints a repo's map card. The plugin never edits your `settings.json`.

Every version is pinned in `plugins/vault-kit/tooling.json`, the one list the scripts read.

## Requirements

You install these yourself; vault-kit never does:

- [Obsidian](https://obsidian.md/download), with your vault opened in it once (so the vault has a `.obsidian/` folder)
- Node 24 or newer
- [uv](https://docs.astral.sh/uv/getting-started/installation/) 0.13 or newer
- git and the `claude` CLI
- `~/.local/bin` on your PATH (Windows: `%USERPROFILE%\.local\bin` and the npm prefix folder). The hooks and servers call `rtk`, `codegraph` and `context-mode` by name.

Tested on Linux. The macOS and Windows paths are written but not tested.

## Install

```
/plugin marketplace add <owner>/claude-skills
/plugin install vault-kit@claude-skills
```

Then ask Claude to "set up vault-kit" and restart Claude Code. Your goals and rules come from a short interview; the plugin ships none of its own content. If you wired the same hooks or servers by hand earlier, remove those: they would run twice. Setup and verify warn about this.

## The skills

- **setup-vault** ("set up vault-kit"): the one entry point. It surveys your vault, then either builds a new one or reviews your existing one against the practices list, interviews you for your goals and private-files list, installs the tooling, offers a map-rebuild schedule and a local git repository, and ends with verify. Every write waits for your approval and re-running is safe.
- **verify-tooling** ("verify tooling", "check my Claude setup"): runs `scripts/check.mjs`. PASS, WARN or FAIL for the plugin, hooks, servers, each requirement, live checks (rtk rewrite, model checksum, graphrag self-test, config, vault) and, as WARN only, whether the vault has a router CLAUDE.md, a lessons log and folder maps. It changes nothing.
- **vault-change**: draft changes outside the vault, show one diff, apply after approval, refuse if a file changed meanwhile, verify byte for byte, commit by explicit path.
- **session-handover**: record decisions and lessons, update the project's progress "Start here" block, regenerate the current-state note, commit locally, print the line that resumes.

## The vault part

**New or empty vault.** `setup.mjs apply scaffold --vault <path>` writes `vault-template/` into the folder: the folders `00 Home`, `10 Projects`, `20 Knowledge`, `30 Ideas`, `90 System` (with `Templates/`) and `99 Archive`, each with a `_Map.md`, a Home note, a router `CLAUDE.md` (approval tiers, private-files list, communication style, scope rules, note types, large-note reading rule, delegation rules, the weekly-review habit), a goals document with prompts only, a lessons log, a Notes From Claude note, a generated Vault Current State note, templates for projects (with optional `repo:` and `map:` for code projects), knowledge, ideas and the weekly review, `.obsidian/templates.json` (so Obsidian already knows the templates folder) and a `.gitignore`. Reviews go in `90 System/Reviews/`, created with the first review. It writes only files that do not exist, never overwrites, moves or renames, and a second run writes nothing. Open the folder in Obsidian once.

**Existing vault.** Nothing is restructured. `setup.mjs survey --vault <path>` (read-only JSON) reports which practices from `plugins/vault-kit/practices.md` you already have, by role not by folder name. The skill offers missing ones one at a time as diffs adapted to your names; an existing `CLAUDE.md` is extended only with your approval.

**Safety and undo.** Every `apply` that writes into an existing vault needs a clean git repository (it first commits an empty `vault-kit checkpoint before <step>` restore point) and refuses a non-empty vault that is not a git repository until `apply git` has run. `.vault-kit/created.json` lists every file vault-kit created with its sha256 and the practices version set applied; it is meant to be committed, so undo works on another machine. `apply undo --vault <path>` moves created files that are unchanged into `99 Archive/vault-kit-undo-<date>/`, keeps and lists files you have edited, removes the timer and deletes nothing (it does not need a clean tree, so it can run after you edit). `apply guard --vault <path> [--private <path>]... [--hook]` writes real enforcement into the vault's own `.claude/settings.json` (add-only merge, old file backed up): deny rules for Read, Edit and Write on your private paths, allow rules for read-only commands, and with `--hook` a project hook, `tools/vault-guard.py`, that blocks `rm` inside the vault, `git add` of everything or a directory, and `git push`. These are enforcement; the text in `CLAUDE.md` is not.

**Code projects.** `Project Template.md` has optional `repo:` and `map:` fields. `apply repo-pointer --repo <path> --note <vault note>` adds a marked block (`<!-- vault-kit:start -->` to `<!-- vault-kit:end -->`) to the repo's `CLAUDE.md` pointing at the vault note and its progress; re-running replaces only that block and nothing is committed in the repo.

**Upgrades.** Each practice in `practices.md` has a version. `survey` reports `newOrUpdated`: practices new or higher than the set recorded in `created.json`; the skill offers only those.

**Schedule.** `setup.mjs apply schedule --every weekly|daily|off` rebuilds the maps with `build-maps.py` on a timer: a systemd user timer on Linux (tested), a launchd agent on macOS and `schtasks` on Windows (written, untested). `plan schedule` shows what it would write; `off` removes only what vault-kit made. The unit records the plugin folder, so run it again after a plugin update moves that folder.

**Git.** `setup.mjs apply git --vault <path>` runs `git init` and writes `.gitignore` if the vault is not a repository; `--commit` makes one first commit by explicit paths. It never adds a remote and never pushes.

**Practices** (ids in `practices.md`): router-claude-md, approval-tiers, archive-not-delete, folder-maps, home-note, goals-document, lessons-log, claude-notes, current-state-note, note-types-frontmatter, link-first-mention, volatile-facts-generated, large-note-rule, decision-log, progress-start-here, vault-in-git, diff-before-apply, session-handover, subagents-draft-outside, repo-maps.

## Config

`~/.config/vault-kit/config.json` (Windows `%APPDATA%\vault-kit\config.json`; `VAULT_KIT_CONFIG` overrides the path):

```json
{ "vault": "~/path/to/vault", "maps_dir": "~/path/to/maps",
  "maps": { "<name>": { "repo": "~/path/to/repo", "notes": ["<vault-relative folder>"] } } }
```

`apply vault --vault <path> --map <name>=<repo>[:<notes folder>,...]` writes it. Maps are built into `maps_dir`; nothing is written inside your repos or vault. Programs go to `~/.local/bin`, the model to `~/.local/share/bge-small-en-v1.5/`.

## For agents working in this repo

File map:

- `.claude-plugin/marketplace.json`: marketplace `claude-skills`, lists the one plugin at `./plugins/vault-kit`.
- `plugins/vault-kit/.claude-plugin/plugin.json`: plugin name, version, description, author.
- `plugins/vault-kit/tooling.json`: the one list of requirements. Each entry has id, kind, pinned version, check, install, why. Hook and MCP entries are marked `provided_by: "plugin"` and carry the command or server name the checker looks for.
- `plugins/vault-kit/hooks/hooks.json`: the three hooks the plugin registers (`rtk hook claude`, `prompt-context.py`, `graphrag.py session`). Commands use bare program names and `${CLAUDE_PLUGIN_ROOT}`.
- `plugins/vault-kit/.mcp.json`: the `codegraph` and `context-mode` servers, bare commands.
- `plugins/vault-kit/scripts/check.mjs`: report-only verifier; also exports the helpers `setup.mjs` imports. Importing it does not run the report.
- `plugins/vault-kit/scripts/setup.mjs`: `survey`, `plan`, and steps `install`, `vault`, `scaffold`, `git`, `guard`, `schedule`, `verify`, plus the apply-only `undo` and `repo-pointer`.
- `plugins/vault-kit/skills/setup-vault/SKILL.md`: the one entry point (orient, branch new or existing, interview, tooling, git, verify). It calls the scripts.
- `plugins/vault-kit/skills/verify-tooling/SKILL.md`: runs `check.mjs`.
- `plugins/vault-kit/skills/vault-change/SKILL.md`, `skills/session-handover/SKILL.md`: generic vault workflows; instructions only, no scripts.
- `plugins/vault-kit/vault-template/`: the files `apply scaffold` writes into a new vault (placeholders `{{vault name}}`, `{{date}}`, `{{private files}}`; files under `90 System/Templates/` keep Obsidian's own `{{date}}` and `{{title}}`).
- `plugins/vault-kit/practices.md`: the 20-practice checklist; `survey` reads the ids from its `## N. id` headings and has one detector per id in `setup.mjs`.
- `plugins/vault-kit/tools/graphrag.py`: meaning search over a map (index, ask, hook, session, doctor, brief, summarise, selftest).
- `plugins/vault-kit/tools/build-maps.py`: rebuilds the maps named in the config.
- `plugins/vault-kit/tools/graphify-obsidian.py`: exports a map as Obsidian notes.
- `plugins/vault-kit/tools/vault-guard.py`: the opt-in PreToolUse Bash hook that `apply guard --hook` installs in a vault's project settings (not in `hooks.json`); `python3 -I vault-guard.py test` is its self-check.
- `plugins/vault-kit/tools/vault-facts.py`: writes `90 System/Vault Current State.md` (counts per folder and type, newest changes, maps, tooling pins).
- `plugins/vault-kit/tools/prompt-context.py`: the prompt hook gate; calls `graphrag.py hook` from the plugin's `tools/`.

How the pieces connect: `tooling.json` is read by `check.mjs` (what to verify) and `setup.mjs` (what to install). `hooks.json` and `.mcp.json` are read by Claude Code when the plugin is enabled; the hooks run the files in `tools/`. `config.json` (user machine, outside the repo) is read by `graphrag.py`, `build-maps.py`, `check.mjs` and `setup.mjs`. `build-maps.py` runs `graphify`, then `graphify-obsidian.py` and `graphrag.py`. No code names MCP tool names: plugin servers appear to Claude as `mcp__plugin_vault-kit_<server>__<tool>`, a user-scope server as `mcp__<server>__<tool>`, so keep any prose generic ("the codegraph tool").

Invariants:

- No personal data in any file: no home paths, names, handles, emails, client names. Use `~`, `$HOME`, placeholders and config values.
- Pinned versions, checksums and download URLs live only in `tooling.json` (the PEP 723 header of `graphrag.py` pins its Python dependencies, and the model sha256 is also in `graphrag.py`).
- `check.mjs` never writes anything.
- `setup.mjs` changes nothing when run again on a finished setup.
- The plugin never edits the user's `settings.json` or runs `claude mcp add`. It only warns about hand-wired duplicates.
- Node scripts use Node built-ins only; Python tools are PEP 723 scripts run with `uv run --script`.

Tests (run from the repo root; use a temp `HOME` for anything that writes):

- `claude plugin validate .` and `claude plugin validate plugins/vault-kit`
- `node --check plugins/vault-kit/scripts/check.mjs` and the same for `setup.mjs`; `python3 -m py_compile plugins/vault-kit/tools/*.py`
- `uv run -q --script plugins/vault-kit/tools/graphrag.py selftest` (prints `selftest ok`)
- `python3 plugins/vault-kit/tools/prompt-context.py test` (prints `ok`)
- `node plugins/vault-kit/scripts/check.mjs` (read-only; `--json` for machine output; exit 1 on any FAIL)
- Vault part, in a temp `HOME` and a temp vault folder: `setup.mjs survey --vault <empty dir>`; `apply scaffold` twice (the second must write nothing; compare a tree hash); `survey` again; `apply guard --hook --private <p>` (clean git vault, merge into an existing settings.json, refusal on a dirty or non-git vault); `apply undo`; `apply repo-pointer` on a temp git repo with and without a CLAUDE.md, run twice; pipe hook JSON into `vault-guard.py` for each blocked and allowed command; `apply git` (add `--commit` with `GIT_AUTHOR_*`/`GIT_COMMITTER_*` set); `uv run -q --script plugins/vault-kit/tools/vault-facts.py --vault <vault>` twice; `apply schedule --every weekly --no-enable` then `--every off --no-enable`, with `systemd-analyze verify --user` on the two unit files in between. `--no-enable` keeps `systemctl` away from the real user manager. `survey` on a real vault must leave `git status --porcelain` unchanged.
- `node plugins/vault-kit/scripts/setup.mjs plan`, and `HOME=<tmp> node plugins/vault-kit/scripts/setup.mjs apply install` twice; the second run must print only `ok` lines.
- Plugin load: `HOME=<tmp> claude plugin marketplace add <repo path>`, `HOME=<tmp> claude plugin install vault-kit@claude-skills`, then `claude plugin list` and `claude mcp list` in that HOME show the plugin and `plugin:vault-kit:codegraph` / `plugin:vault-kit:context-mode` Connected. For hooks, `claude -p --debug-file <file> "x"` with that HOME logs `Registered 3 hooks` and each hook command.
- Map build: write a config with `VAULT_KIT_CONFIG=<tmp config>`, then `uv run -q --script plugins/vault-kit/tools/build-maps.py --changed`, then a build with `--no-summarise`, then `graphrag.py ask <map> "<question>"`.
- Leak check, must print nothing: grep the repo for home paths, the owner's names and handles, email addresses, client and business names (exclude `.git`).

Adding a practice: add a `## N. id` entry to `practices.md` and a detector with the same id in `survey()` in `setup.mjs`; add any file it needs to `vault-template/`.

Bumping a pinned version: change `version` and `check` in the `tooling.json` entry; for `rtk`, also the release URL, `checksums` URL and the asset names; for `bge-model`, the commit in both URLs and both sha256 values (and `MODEL_SHA` in `graphrag.py`); for graphify, the `install` command. Then run `check.mjs`, and `apply install` in a temp HOME.

## Licence

MIT. rtk-oss is Apache-2.0; the other tools keep their own licences.
