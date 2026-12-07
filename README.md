# claude-skills

A [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) plugin marketplace with two separate plugins. Install only the ones you want: a plugin is installed whole, so each one is kept small.

| Plugin | For | Install |
|---|---|---|
| **vault-kit** | An Obsidian vault Claude can find its way around, with the context tooling (below). | `/plugin install vault-kit@claude-skills` |
| **ado-tools** | Azure DevOps from Claude Code: guided token setup, checklist items, work item descriptions, hours. | `/plugin install ado-tools@claude-skills` |

The rest of this page is about **vault-kit**. The other two are described [at the end of the skills section](#ado-tools).

vault-kit turns an [Obsidian](https://obsidian.md) vault into a place where Claude Code can find its way around, make notes and work on code from the first session. Ask Claude to "set up vault-kit" and one skill does the whole job:

- **New vault:** builds a clean folder structure with maps, a home note, a rules file for Claude, a lessons log and note templates. None of the content is ours; Claude interviews you and writes your goals in your own words.
- **Existing vault:** changes nothing about how you work. It checks which good practices you already have (under any name), uses your folders, and offers only what is missing, one change at a time.
- **Context tooling:** installs and wires up tools that make Claude cheaper and better at finding things in your notes and code.

Every change waits for your approval, nothing is ever deleted, and running it again is safe.

Works on **Linux** and **Windows 10/11**.

## Contents

- [Quick start](#quick-start)
- [Requirements](#requirements)
- [The skills](#the-skills)
- [What a new vault looks like](#what-a-new-vault-looks-like)
- [Using it with an existing vault](#using-it-with-an-existing-vault)
- [The practices](#the-practices)
- [The context tooling](#the-context-tooling)
- [Safety and undo](#safety-and-undo)
- [Command reference](#command-reference)
- [Configuration](#configuration)
- [Windows notes](#windows-notes)
- [Troubleshooting](#troubleshooting)
- [For agents working in this repo](#for-agents-working-in-this-repo)
- [Licence](#licence)

## Quick start

1. Install the [requirements](#requirements) and open your vault folder in Obsidian once.
2. In Claude Code, add the marketplace and install the plugin:

   ```
   /plugin marketplace add JustPhobia/claude-skills
   #For sett
   /plugin install vault-kit@claude-skills
   /plugin install ado-tools@claude-skills
   ```

3. Say **"set up vault-kit"**, answer the short interview and approve each step.
4. Restart Claude Code at the end so the newly installed tools load.

If you wired any of the same hooks or servers by hand before, remove those; they would run twice. Setup and verify warn you about this.

## Requirements

You install these yourself; vault-kit never does:

| Requirement | Version | Get it |
|---|---|---|
| Obsidian | any | [obsidian.md/download](https://obsidian.md/download) |
| Node.js | 24 or newer | [nodejs.org](https://nodejs.org/en/download) |
| uv | 0.13 or newer | [docs.astral.sh/uv](https://docs.astral.sh/uv/getting-started/installation/) |
| git | any recent | [git-scm.com](https://git-scm.com/downloads) (on Windows this includes Git Bash, which Claude Code uses for hooks) |
| Claude Code | current | [Claude Code docs](https://docs.claude.com/en/docs/claude-code/setup) |

Your PATH also needs `~/.local/bin` (Windows: `%USERPROFILE%\.local\bin` and `%USERPROFILE%\.local`). That is where setup puts the tools it installs.

## The skills

| Skill | Say | What it does |
|---|---|---|
| **setup-vault** | "set up vault-kit" | The one entry point. Surveys your vault, builds a new one or reviews yours, interviews you for your goals and private files, installs the tooling, offers local git, a safety guard and a map-rebuild timer, then runs verify. |
| **verify-tooling** | "verify tooling", "check my Claude setup" | A health check. PASS, WARN or FAIL for the plugin, hooks, servers, every requirement and the vault basics. Changes nothing. |
| **vault-change** | used by Claude for any note edit longer than one line | Drafts changes outside the vault, shows one diff, applies after you approve, refuses if a file changed in the meantime, and commits only the named files. |
| **session-handover** | "wrap up", "handover" | Ends a session so the next one can pick up cold: records decisions and lessons, updates the project's "Start here" block, refreshes the current-state note, commits locally and prints the line that resumes. |
| **delegate-work** | "delegate this", "use agents" | Routes each job to a cheap runner, a builder or the orchestrator, gives a brief template (row ID, pack, branch, hard rules, no credentials) and requires the orchestrator to verify output itself, including re-running a scenario green twice. |

### Using delegate-work

Use it on any vault, with or without the rest of vault-kit. It reads the vault's own delegation rules and agents first, so it fits each vault.

**Install (first time).** In Claude Code:

```
/plugin marketplace add JustPhobia/claude-skills
/plugin install vault-kit@claude-skills
```

Setup (`setup-vault`) is optional. `delegate-work` works without it.

**Update (you already have vault-kit).** In Claude Code:

```
/plugin marketplace update claude-skills
/plugin update vault-kit@claude-skills
/reload-plugins
```

If `/reload-plugins` is not available in your version, quit and reopen Claude Code. From a terminal, the same update is `claude plugin marketplace update claude-skills` then `claude plugin update vault-kit@claude-skills`, followed by a restart. Check you have it: `/plugin` should list vault-kit at 0.5.0 or newer, and `/delegate-work` appears among the skills.

**Run it.** Ask in plain words, or call the skill:

```
/vault-kit:delegate-work
```

Typical prompts: "delegate this", "use agents for this", "split this up and verify it". Claude finds your vault's rules and agents, routes each job, writes a brief and checks the result before saying it is done.

### ado-tools

**ado-tools** (four skills and one script, `scripts/ado.py`, standard library only, Python 3.9 or newer):

| Skill | Say | What it does |
|---|---|---|
| **setup-ado-connection** | "set up Azure DevOps" | Walks you through creating a personal access token with the least scopes, keeping it in the `ADO_PAT` environment variable (never in a chat or note), the optional Azure CLI, and a three-call check. |
| **ado-checklist** | "add a checklist item to 1234" | Adds to, and lists, the Checklist items (the "Work Item Checklist" extension by mohitbagra). |
| **ado-description** | "write the description for 1234" | Drafts an outline, confirms it, and writes HTML, because the field stores HTML. |
| **ado-log-work-hours** | "log 90 minutes on 1234" | Adds to Completed Work and takes the hours off Remaining Work, with an optional history note. Built-in fields only, not time-tracking extensions. |

Every write is a dry run until `--apply`, and the skills ask you first. `python3 plugins/ado-tools/scripts/ado.py selftest` checks the script offline against a mock server.

## What a new vault looks like

```
00 Home/          Home.md, the starting point linking every map
10 Projects/      one note per project (optional repo: and map: for code projects)
20 Knowledge/     reusable ideas and how-tos
30 Ideas/         things not started yet
90 System/        CLAUDE.md rules, goals, Lessons, Notes From Claude,
                  Vault Current State, Templates/ (Reviews/ appears with the first review)
99 Archive/       retired notes; nothing is deleted
CLAUDE.md         the router Claude reads every session
```

Each folder has a `_Map.md`: a short index of what belongs there and what does not, so Claude finds notes without scanning the whole vault. Keep each map current when you add a note.

What the key files are for:

- **`CLAUDE.md`** (the router): approval tiers, your private-files list, communication style, scope rules, where things live, note types, how to read large notes, and how to hand work to cheaper models (Haiku-class reads, Sonnet-class builds, Opus-class only for hard calls).
- **Goals and Intended Use**: headings and prompts only. Claude fills it from your answers, so its advice matches your priorities.
- **Lessons**: one line per mistake, newest first, each ending with "Next time:". Stops the same mistake twice.
- **Notes From Claude**: Claude's own short note on what works in this vault.
- **Vault Current State**: generated counts, recent changes and tool versions. Look facts up here instead of typing them by hand.
- **Templates**: project (with a "Start here" progress block and a newest-first decision log), knowledge, idea and weekly review. Obsidian is pointed at the folder for you.
- **Weekly review**: a habit, not a timer. Ask Claude for a "weekly review"; it turns any lesson seen twice into a rule or a skill (shown as a diff).

## Using it with an existing vault

vault-kit adapts to you. If something in your vault already does the job of a vault-kit practice, that counts, and vault-kit uses yours instead of adding a second one:

| vault-kit practice | Also recognised |
|---|---|
| archive folder | `Archive`, `4 Archive`, `_archive` |
| templates folder | the folder set in Obsidian's Templates or Templater settings |
| home note | `Index`, `Home`, `README`, `Dashboard`, `Start here` |
| folder maps | MOC notes, folder notes, an index note, a Dataview or Bases index |
| router | an existing `CLAUDE.md` or `AGENTS.md` |
| lessons log | `Learnings`, `Mistakes`, `Retro`, a lessons section |
| decision log | ADRs, a decisions section |
| goals | any goals, mission, about-me or north-star note |

The skill shows a table of each practice as **present**, **equivalent** (with what matched) or **missing**. After you confirm, it records your folder names in `.vault-kit/conventions.json`, and every later step follows them. It offers missing practices one at a time, placed in your folders. Your own `CLAUDE.md` is only ever extended with an approved diff, never replaced. If you have a good practice vault-kit has no entry for, Claude says so and leaves it alone.

Changing an existing vault needs a clean git repository first, so there is always a restore point (see [Safety and undo](#safety-and-undo)).

## The practices

The full checklist, with the purpose and known equivalents of each, is in [`plugins/vault-kit/practices.md`](plugins/vault-kit/practices.md).

| Practice | What it is for |
|---|---|
| router-claude-md | Tell Claude where the real context lives and what rules apply. |
| approval-tiers | Work fast on safe things, stop where a mistake would be costly. |
| archive-not-delete | Retire notes somewhere findable instead of deleting. |
| folder-maps | A short index per folder so Claude finds notes without scanning. |
| home-note | One place to start. |
| goals-document | Advice based on your actual priorities. |
| lessons-log | Stop the same mistake happening twice. |
| claude-notes | Carry working knowledge between sessions. |
| current-state-note | Look facts up instead of remembering them. |
| note-types-frontmatter | Filter notes by kind. |
| link-first-mention | Build the link graph without link spam. |
| volatile-facts-generated | Keep changing numbers right by generating them. |
| large-note-rule | Stop a huge note being read whole every session. |
| decision-log | Remember what was settled and why. |
| progress-start-here | Resume a project from a few lines. |
| vault-in-git | History, undo, and commits that never sweep up unrelated edits. |
| diff-before-apply | One visible, approved change at a time. |
| session-handover | Start the next session cold without losing the thread. |
| subagents-draft-outside | Cheap models read, one writer keeps the vault consistent. |
| repo-maps | Find code and notes by meaning, not just by text search. |
| note-templates | New notes start from a consistent shape. |

Each practice has a version. When a new plugin version adds or improves a practice, re-running setup offers only those.

## The context tooling

| Tool | Version | What it does |
|---|---|---|
| [rtk](https://github.com/rtk-ai/rtk) | 1.2.1 | Compresses shell output before it reaches Claude, so long command output costs less. |
| [codegraph](https://github.com/colbymchenry/codegraph) | 1.6.4 | Indexes a code repo so Claude gets a function's source, callers and blast radius in one call. |
| [context-mode](https://github.com/mksglu/context-mode) | 2.2.4 | Runs big data jobs in a sandbox and returns only the answer, keeping large output out of the chat. |
| [graphify](https://github.com/Graphify-Labs/graphify) | 0.9.121 | Builds a map of a repo plus the vault notes about it. |
| graphrag (ships in the plugin) | | Answers "where does X happen" by meaning over those maps, fully local, using the int8 [mdbr-leaf-ir](https://huggingface.co/MongoDB/mdbr-leaf-ir) embedding model (23MB). `graphrag.py ask --rerank` adds an optional [ms-marco-MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) reranker (23MB, about 1.5 s more per question, never run by the prompt hook). |
| Python 3.14 (via uv) | 3.14 | Runs the plugin's Python tools. |

The plugin itself provides:

- **Three hooks**: the rtk shell hook; a prompt hook that adds the closest code and notes to code and vault questions; and a session hook that prints a repo's map card at the start.
- **Two MCP servers**: codegraph and context-mode.

They switch on and off with the plugin. vault-kit never edits your own `settings.json`. Every version is pinned in [`plugins/vault-kit/tooling.json`](plugins/vault-kit/tooling.json).

## Safety and undo

- **Restore point first.** Every step that writes into an existing vault needs a clean git repository and makes an empty `vault-kit checkpoint before <step>` commit first. A non-empty vault that is not a git repository is refused until you run the git step.
- **Nothing deleted.** Undo moves the files vault-kit created, if you have not edited them, into your archive folder (`vault-kit-undo-<date>/`). Files you edited stay and are listed. The record of what was created, `.vault-kit/created.json`, is meant to be committed so undo works on another machine.
- **Never pushed.** The git step works locally only: no remote, no push.
- **Synced folders.** A vault in OneDrive, Dropbox, Google Drive or iCloud Drive, with Syncthing, or with Obsidian Sync on gets a warning that a `.git` folder can break there, and needs `--synced-ok` to continue.
- **Real enforcement (optional).** The guard step writes rules into the vault's own `.claude/settings.json` (merged, old file backed up). It blocks Claude from reading or editing your private paths and allows read-only commands. With `--hook` it also blocks `rm` inside the vault, `git add` of everything or a whole folder, and `git push`. Text rules in `CLAUDE.md` guide Claude; these settings actually stop it.

## Command reference

The skills run these for you. Run them yourself to repeat or inspect a step. `S` is `node <plugin folder>/scripts/setup.mjs`.

| Command | What it does |
|---|---|
| `$S survey --vault <path>` | Read-only report of each practice: present, equivalent or missing. |
| `$S plan [step]` | Shows what a step would do, without doing it. |
| `$S apply scaffold --vault <path> [--only <roles>]` | Writes missing template files only; never overwrites. `--only` adds named parts to an existing vault. |
| `$S apply conventions --vault <path> --set role=path` | Records your own folder names. |
| `$S apply git --vault <path> [--commit] [--synced-ok]` | Local git repository and `.gitignore`; optional first commit. |
| `$S apply guard --vault <path> [--private <path>]... [--hook]` | Writes the enforcement rules above. |
| `$S apply install` | Installs the pinned tools and the model. |
| `$S apply vault --vault <path> --map <name>=<repo>[:<notes folder>]` | Writes the config and builds a repo map. |
| `$S apply repo-pointer --repo <path> --note <vault note>` | Adds a marked block to a repo's `CLAUDE.md` pointing at its vault note. Never commits in the repo. |
| `$S apply schedule --every weekly\|daily\|off` | Rebuilds maps on a timer (systemd user timer on Linux, Task Scheduler on Windows). |
| `$S apply undo --vault <path>` | Archives unchanged files vault-kit created and removes the timer. |
| `$S apply verify` | Runs the health check. |
| `node <plugin folder>/scripts/check.mjs` | The health check on its own (`--json` for machine output). |

Add `--platform win32` to `plan`, `survey` or `check.mjs --dry` to see the Windows version of a command on any machine.

## Configuration

`~/.config/vault-kit/config.json` (Windows: `%APPDATA%\vault-kit\config.json`; the `VAULT_KIT_CONFIG` variable overrides the path). The `apply vault` step writes it:

```json
{ "vault": "~/path/to/vault", "maps_dir": "~/path/to/maps",
  "maps": { "<name>": { "repo": "~/path/to/repo", "notes": ["<vault-relative folder>"] } } }
```

Maps are built in `maps_dir`; nothing is written inside your repos. Tools go to `~/.local/bin` and the two models to `~/.local/share/mdbr-leaf-ir-int8/` and `~/.local/share/ms-marco-minilm-l6-int8/`. Your folder names live in `<vault>/.vault-kit/conventions.json`.

## Windows notes

- Hooks call `rtk` and `uv` directly (both are real `.exe` files; Claude Code runs hooks through Git Bash). The MCP servers start through `scripts/run.mjs`, which finds npm's `.cmd` launchers.
- The map timer is a Task Scheduler task named `vault-kit-maps`.
- The repo and the vault template use LF line endings (`.gitattributes`), so file hashes and scripts match across machines.
- Status: tested on Linux. The Windows code paths are covered by a simulated self-test (`node plugins/vault-kit/scripts/selftest.mjs`) but have not yet run on a Windows machine. Reports from Windows users are welcome.

## Troubleshooting

- **Something not working?** Say "verify tooling". Each FAIL line names what is wrong.
- **Hooks or tools run twice:** remove any copies you wired by hand in your own `settings.json` or with `claude mcp add`.
- **A step refuses to write:** commit or stash your vault changes first; vault-kit needs a clean restore point.
- **Map timer stopped after a plugin update:** run the schedule step again; the timer records the plugin folder.
- **Want it all gone:** `apply undo`, then `/plugin uninstall vault-kit@claude-skills`.

## For agents working in this repo

Reference for Claude or anyone changing this repo.

<details>
<summary>File map, invariants, tests</summary>

File map:

- `.claude-plugin/marketplace.json`: marketplace `claude-skills`, lists the one plugin at `./plugins/vault-kit`.
- `plugins/vault-kit/.claude-plugin/plugin.json`: plugin name, version, description, author.
- `plugins/vault-kit/tooling.json`: the one list of requirements. Each entry has id, kind, pinned version, check, install, why. Hook and MCP entries are marked `provided_by: "plugin"` and carry the command or server name the checker looks for.
- `plugins/vault-kit/hooks/hooks.json`: the three hooks the plugin registers (`rtk hook claude`, `prompt-context.py`, `graphrag.py session`). Commands use bare program names and `${CLAUDE_PLUGIN_ROOT}`.
- `plugins/vault-kit/.mcp.json`: the `codegraph` and `context-mode` servers, bare commands.
- `plugins/vault-kit/scripts/run.mjs`: the launcher (`node run.mjs <program> [args]`): finds a program on PATH (Windows: `.cmd`, `.exe`, then bare), starts it with stdio inherited, forwards signals and exit code; `.mcp.json` starts both servers through it, and setup and check use it for every program call; `hooks.json` calls `rtk` and `uv` directly to avoid a Node start on every Bash call and prompt. Also exports `exec`, `findProgram`, `buildSpawn` for the other scripts.
- `plugins/vault-kit/scripts/platform.mjs`: handles `--platform win32|linux` (simulates that platform for `plan`, `survey` and `check --dry`).
- `plugins/vault-kit/scripts/selftest.mjs`: runs the Windows code paths with a simulated platform and fake PATH and asserts the commands.
- `plugins/vault-kit/scripts/check.mjs`: report-only verifier (`--dry` prints the commands); also exports the helpers `setup.mjs` imports. Importing it does not run the report.
- `plugins/vault-kit/scripts/setup.mjs`: `survey`, `plan`, and steps `install`, `vault`, `scaffold`, `git`, `guard`, `schedule`, `verify`, plus the apply-only `undo`, `repo-pointer` and `conventions`.
- `plugins/vault-kit/skills/setup-vault/SKILL.md`: the one entry point (orient, branch new or existing, interview, tooling, git, verify). It calls the scripts.
- `plugins/vault-kit/skills/verify-tooling/SKILL.md`: runs `check.mjs`.
- `plugins/vault-kit/skills/vault-change/SKILL.md`, `skills/session-handover/SKILL.md`, `skills/delegate-work/SKILL.md`: generic vault workflows; instructions only, no scripts.
- `plugins/vault-kit/vault-template/`: the files `apply scaffold` writes into a new vault (placeholders `{{vault name}}`, `{{date}}`, `{{private files}}`; files under `90 System/Templates/` keep Obsidian's own `{{date}}` and `{{title}}`).
- `plugins/vault-kit/practices.md`: the 21-practice checklist (Purpose, Equivalents, version); `survey` reads the ids from its `## N. id` headings and has one detector, with its equivalents, per id in `setup.mjs`.
- `plugins/vault-kit/tools/graphrag.py`: meaning search over a map (index, ask, hook, session, doctor, brief, summarise, selftest).
- `plugins/vault-kit/tools/build-maps.py`: rebuilds the maps named in the config.
- `plugins/vault-kit/tools/graphify-obsidian.py`: exports a map as Obsidian notes.
- `plugins/vault-kit/tools/vault-guard.py`: the opt-in PreToolUse Bash hook that `apply guard --hook` installs in a vault's project settings (not in `hooks.json`); `python3 -I vault-guard.py test` is its self-check.
- `plugins/vault-kit/tools/vault-facts.py`: writes `90 System/Vault Current State.md` (counts per folder and type, newest changes, maps, tooling pins).
- `plugins/vault-kit/tools/prompt-context.py`: the prompt hook gate; calls `graphrag.py hook` from the plugin's `tools/`.

How the pieces connect: `tooling.json` is read by `check.mjs` (what to verify) and `setup.mjs` (what to install). `hooks.json` and `.mcp.json` are read by Claude Code when the plugin is enabled; the hooks run the files in `tools/`. `config.json` (user machine, outside the repo) is read by `graphrag.py`, `build-maps.py`, `check.mjs` and `setup.mjs`. `build-maps.py` runs `graphify`, then `graphify-obsidian.py` and `graphrag.py`. No code names MCP tool names: plugin servers appear to Claude as `mcp__plugin_vault-kit_<server>__<tool>`, a user-scope server as `mcp__<server>__<tool>`, so keep any prose generic ("the codegraph tool").

Invariants:

- No personal data in any file: no home paths, names, handles, emails, client names. The one exception is the repo's own GitHub owner in the README install line. Use `~`, `$HOME`, placeholders and config values.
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
- `node plugins/vault-kit/scripts/selftest.mjs` (prints `selftest ok`) and `node plugins/vault-kit/scripts/check.mjs --dry --platform win32`; `node plugins/vault-kit/scripts/setup.mjs plan schedule --platform win32`.
- Existing-vault adaptation: a PARA-style vault (`1 Projects`, `4 Archive`, `Templates/`, root `Index.md`, `.obsidian/templates.json`) must survey as archive, templates and home `equivalent` and nothing else present; a vault with MOC notes and an `AGENTS.md` must survey folder maps and router as `equivalent`; `apply conventions`, then `apply git`, commit the owner's files, `apply scaffold --only lessons`, `apply undo` must archive into the owner's archive folder and create no `99 Archive`.
- Vault part, in a temp `HOME` and a temp vault folder: `setup.mjs survey --vault <empty dir>`; `apply scaffold` twice (the second must write nothing; compare a tree hash); `survey` again; `apply guard --hook --private <p>` (clean git vault, merge into an existing settings.json, refusal on a dirty or non-git vault); `apply undo`; `apply repo-pointer` on a temp git repo with and without a CLAUDE.md, run twice; pipe hook JSON into `vault-guard.py` for each blocked and allowed command; `apply git` (add `--commit` with `GIT_AUTHOR_*`/`GIT_COMMITTER_*` set); `uv run -q --script plugins/vault-kit/tools/vault-facts.py --vault <vault>` twice; `apply schedule --every weekly --no-enable` then `--every off --no-enable`, with `systemd-analyze verify --user` on the two unit files in between. `--no-enable` keeps `systemctl` away from the real user manager. `survey` on a real vault must leave `git status --porcelain` unchanged.
- `node plugins/vault-kit/scripts/setup.mjs plan`, and `HOME=<tmp> node plugins/vault-kit/scripts/setup.mjs apply install` twice; the second run must print only `ok` lines.
- Plugin load: `HOME=<tmp> claude plugin marketplace add <repo path>`, `HOME=<tmp> claude plugin install vault-kit@claude-skills`, then `claude plugin list` and `claude mcp list` in that HOME show the plugin and `plugin:vault-kit:codegraph` / `plugin:vault-kit:context-mode` Connected. For hooks, `claude -p --debug-file <file> "x"` with that HOME logs `Registered 3 hooks` and each hook command.
- Map build: write a config with `VAULT_KIT_CONFIG=<tmp config>`, then `uv run -q --script plugins/vault-kit/tools/build-maps.py --changed`, then a build with `--no-summarise`, then `graphrag.py ask <map> "<question>"`.
- Leak check, must print nothing apart from the README install line: grep the repo for home paths, the owner's names and handles, email addresses, client and business names (exclude `.git`).

Adding a practice: add a `## N. id` entry to `practices.md` and a detector with the same id in `survey()` in `setup.mjs`; add any file it needs to `vault-template/`.

Bumping a pinned version: change `version` and `check` in the `tooling.json` entry; for `rtk`, also the release URL, `checksums` URL and the asset names; for `embed-model` and `rerank-model`, the commit in every URL and every sha256 value (and the matching `EMBED_FILES` or `RERANK_FILES` in `graphrag.py`; a new embedding model also needs a new `MODEL_ID` and `EMBED_DIM`, which makes every map embed again); for graphify, the `install` command. Then run `check.mjs`, and `apply install` in a temp HOME.

</details>

## Licence

MIT. [rtk](https://github.com/rtk-ai/rtk) is Apache-2.0; the other tools keep their own licences.
