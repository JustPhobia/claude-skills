---
name: ado-checklist
description: Add items to, or list the items of, the Checklist on an Azure DevOps work item (the "Work Item Checklist" extension by mohitbagra). Calls the extension's data store directly, so no browser is needed. Use when the user says "add a checklist item", "checklist for work item", "what is on the checklist", or asks to tick a plan into a work item as checklist lines.
---

# Checklist items on a work item

Checklist data is stored by the extension, not by the work item itself, so the usual work item tools cannot reach it. `${CLAUDE_PLUGIN_ROOT}/scripts/ado.py` calls the extension's store with the person's token.

First time, or after any authentication error: use the `setup-ado-connection` skill. The token needs the **Extension Data: Read & write** scope and the Checklist extension must be installed in the organisation. `ado.py verify` shows which is missing.

## Steps
1. Get the work item id and the exact wording of each item. A checklist is visible to the whole team, so show the wording back and wait for a yes before writing. One short line per item, written as an action.
2. Show what is there now: `python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py checklist ID`.
3. Dry run, then write after the yes. Each item is its own call:
   ```
   python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py checklist-add ID "TEXT"
   python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py checklist-add ID "TEXT" --apply
   ```
   Add `--optional` for an item that need not be ticked. Items are required by default.
4. List the checklist again and report what is there.

## Limits
- The script adds items; it does not tick, edit or remove them. Do those in the browser.
- The write replaces the whole list using the version it just read. If someone changed the list in between, the write is refused: run it again.
- On Windows use `py -3` for `python3`.
