---
name: verify-tooling
description: Check that the vault-kit context tooling works. Use when the user says "verify tooling", "check my Claude setup", "is graphrag working", "is codegraph working" or "is rtk working".
---

# Verify tooling

Report only. Change nothing, install nothing, edit no settings.

1. Run `node ${CLAUDE_PLUGIN_ROOT}/scripts/check.mjs` (add `--json` if you need to parse it).
2. Show the user the table as it printed: one row per requirement, PASS, WARN or FAIL.
3. For every WARN or FAIL, say in one line what is wrong and quote the fix command the script printed.
4. Do not run the fix commands. If the user wants them applied, point to the `setup-vault` skill.

What the rows mean:

- WARN: present, but the version differs from the pin in `tooling.json`.
- FAIL: missing or broken. Exit code 1 means at least one FAIL.
- `mcp-context-mode`: `context-mode doctor` reports a FAIL about the plugin form. That is expected. Never run `context-mode setup`.
- `plugin`, `hook-*`, `mcp-*`: the plugin is enabled, its `hooks/hooks.json` commands resolve on PATH, and its two MCP servers are Connected. `path` WARN means the program folder is not on PATH; relay the fix line.
- `duplicate` WARN: a hand-wired hook in `settings.json` or a user-scope MCP server duplicates the plugin's, so it runs twice. Tell the user to remove it; never edit it yourself.
- `graphify-skill`: graphify rewrites its skill file on first run and drops `disable-model-invocation: true`; verify reports when it is gone.
- `config` and `vault`: need `~/.config/vault-kit/config.json` (Windows `%APPDATA%\vault-kit\config.json`) and a `.obsidian/` folder in the vault.

Finish with the counts line and whether everything passes.
