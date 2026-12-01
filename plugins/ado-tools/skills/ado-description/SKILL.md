---
name: ado-description
description: Write or update the Description field of an Azure DevOps work item. Drafts a numbered approach outline, confirms the exact content, and writes real HTML because the field stores HTML and shows Markdown symbols as plain text. Use when the user says "write the work item description", "update the description on 1234" or "put this plan in the ticket".
---

# Work item descriptions

The Description field stores HTML. Markdown typed into it shows as literal `#`, `**` and `-` characters. Write HTML and check the current description first (`get ID --description`): if it contains tags, keep to HTML; if the organisation uses a Markdown editor for this field, say so and ask how they want it.

First time, or after an authentication error: use the `setup-ado-connection` skill. The token needs **Work Items: Read & write**.

## Steps
1. Get the work item id. Read it: `python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py get ID --description`. Tell the person what is there now. Never overwrite a description without showing what will be lost.
2. Draft a short numbered approach: what is being done and why, the steps, how it will be checked. Plain words, one idea per line. Take the patterns from `references/html-patterns.md`.
3. Show the draft as readable text, not as tags. Wait for a yes to the exact content. Descriptions are visible to the whole team.
4. Save the HTML to a scratch file outside any vault, then dry run:
   ```
   python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py set-description ID --file PATH
   ```
   The dry run prints the old and new length and warns if the file has no HTML tags.
5. After the yes, run the same command with `--apply`. The write is guarded by the item's revision and is refused if someone edited it in between: re-read, and show the person what changed.
6. Read the item once more and confirm the description now matches.

No personal data, credentials or patient or customer details in a description: refer to where they live instead. On Windows use `py -3` for `python3`.
