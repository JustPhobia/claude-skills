---
name: setup-vault
description: Set up the context tooling for an Obsidian vault used with Claude Code. Use when the user says "set up vault-kit" or "set up my Obsidian vault for Claude".
---

# Set up a vault

Prerequisites the user installs themselves: Obsidian (https://obsidian.md/download), Node 24 or newer, and uv (https://docs.astral.sh/uv/getting-started/installation/). Never install these for them. The script stops with a hint when one is missing.

The plugin already provides the hooks (`hooks/hooks.json`) and the codegraph and context-mode MCP servers (`.mcp.json`); they switch on and off with the plugin. This skill never edits `settings.json` and never runs `claude mcp add`.

Ask the user for: the vault folder, and each repo to map (a name, the repo path, and optionally the vault folders of notes that belong with it). Do not guess these.

1. Plan. Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs plan`, adding `--vault <path> --map <name>=<repo>[:<notes folder>,...]` once you have them. Show the user the whole plan. Nothing changes during `plan`. Relay every WARNING: a program folder missing from PATH (the hooks and servers call `rtk`, `codegraph`, `context-mode` by name), or hand-wired hooks or user-scope MCP servers that would now run twice. Tell the user to remove those themselves; do not edit them.
2. Apply one step at a time, and only after the user approves that step:
   - `node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs apply install` (rtk, npm tools, graphify, Python 3.14, the model)
   - `node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs apply vault --vault <path> --map <name>=<repo>[:<notes>]` (writes the config, builds the maps; the first build can take a while)
   Each step is safe to run again: it changes nothing once done. After a step, say what it changed.
3. If the vault has no `.obsidian/` folder, tell the user to open the folder as a vault in Obsidian once, then continue.
4. Finish with `node ${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs apply verify`. Call setup done only if verify exits 0 with no FAIL. Otherwise list the failing rows and their fixes.

Tell the user to restart Claude Code after enabling the plugin, so its hooks and servers load.
