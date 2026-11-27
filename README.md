# claude-skills

A Claude Code plugin marketplace with one plugin, **vault-kit**. It installs and checks the context tooling that makes Claude Code work well on an Obsidian vault and on the code repos next to it:

- **rtk** (rtk-oss 1.2.1): compresses Bash output before it reaches the model.
- **codegraph** and **context-mode**: a code index and a tool that keeps large output out of the conversation, both added as user-level MCP servers.
- **graphify** and **graphrag**: build a graph of a repo plus its notes, then answer "where does X happen" by meaning, locally, with the BAAI/bge-small-en-v1.5 ONNX model.
- Three hooks and the two MCP servers ship inside the plugin, so they switch on and off with it: the rtk Bash hook, a prompt hook that adds search hits to code and vault questions, and a session hook that prints a repo's map card. The plugin never edits your `settings.json`.

Every version is pinned in `plugins/vault-kit/tooling.json`, the one list both skills read.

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

Then ask Claude to "set up vault-kit" and restart Claude Code. If you wired the same hooks or servers by hand earlier, remove those: they would run twice. Setup and verify warn about this.

## The two skills

- **verify-tooling** ("verify tooling", "check my Claude setup"): runs `scripts/check.mjs`. It reports PASS, WARN or FAIL for the plugin, its hooks and servers, each requirement, and live checks (the rtk rewrite, model checksum, graphrag self-test, config and vault). It changes nothing.
- **setup-vault** ("set up vault-kit"): runs `scripts/setup.mjs`. `plan` prints every action without changing anything. `apply install` and `apply vault` do one step each and are safe to repeat; `apply verify` runs the checker.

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
- `plugins/vault-kit/scripts/setup.mjs`: steps `install`, `vault`, `verify`, plus `plan`.
- `plugins/vault-kit/skills/verify-tooling/SKILL.md`, `skills/setup-vault/SKILL.md`: the two skills; they only call the scripts.
- `plugins/vault-kit/tools/graphrag.py`: meaning search over a map (index, ask, hook, session, doctor, brief, summarise, selftest).
- `plugins/vault-kit/tools/build-maps.py`: rebuilds the maps named in the config.
- `plugins/vault-kit/tools/graphify-obsidian.py`: exports a map as Obsidian notes.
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
- `node plugins/vault-kit/scripts/setup.mjs plan`, and `HOME=<tmp> node plugins/vault-kit/scripts/setup.mjs apply install` twice; the second run must print only `ok` lines.
- Plugin load: `HOME=<tmp> claude plugin marketplace add <repo path>`, `HOME=<tmp> claude plugin install vault-kit@claude-skills`, then `claude plugin list` and `claude mcp list` in that HOME show the plugin and `plugin:vault-kit:codegraph` / `plugin:vault-kit:context-mode` Connected. For hooks, `claude -p --debug-file <file> "x"` with that HOME logs `Registered 3 hooks` and each hook command.
- Map build: write a config with `VAULT_KIT_CONFIG=<tmp config>`, then `uv run -q --script plugins/vault-kit/tools/build-maps.py --changed`, then a build with `--no-summarise`, then `graphrag.py ask <map> "<question>"`.
- Leak check, must print nothing: grep the repo for home paths, the owner's names and handles, email addresses, client and business names (exclude `.git`).

Bumping a pinned version: change `version` and `check` in the `tooling.json` entry; for `rtk`, also the release URL, `checksums` URL and the asset names; for `bge-model`, the commit in both URLs and both sha256 values (and `MODEL_SHA` in `graphrag.py`); for graphify, the `install` command. Then run `check.mjs`, and `apply install` in a temp HOME.

## Licence

MIT. rtk-oss is Apache-2.0; the other tools keep their own licences.
