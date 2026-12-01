---
name: setup-ado-connection
description: Walk someone through connecting Claude Code to Azure DevOps - creating a personal access token with the right scopes, keeping it out of chats and notes, optionally installing the Azure CLI, and checking the connection. Use when the user says "set up Azure DevOps", "connect to ADO", "get my ADO token", "the ADO skills say no token" or before any other ado-tools skill fails on authentication.
---

# Connect Claude Code to Azure DevOps

The other ado-tools skills call the Azure DevOps web API through `${CLAUDE_PLUGIN_ROOT}/scripts/ado.py`. It needs three things: an organisation name, a personal access token (PAT) in the `ADO_PAT` environment variable, and, for the checklist skill only, the Checklist extension. The Azure CLI is optional: nothing here needs it, it is for the person's own use.

**Secret rule.** Never ask the person to paste the token into the chat, and never write it to a file, a note, a command Claude runs or an output. They set it themselves. If one appears in the conversation, tell them to revoke it and make a new one.

Do one step at a time and wait for each answer. In every command block below, replace the capitals with the real values before showing it, and show commands with no comments inside the block so they can be pasted as they are.

## 1. Organisation and project
Ask for the address they use to open Azure DevOps. In `https://dev.azure.com/ORG/PROJECT` the organisation is ORG and the project is PROJECT. (An older `ORG.visualstudio.com` address also means the organisation ORG.)

## 2. Create the token
Tell them to do this in the browser:
1. Open Azure DevOps, click the user-settings icon at the top right (a person with a small cog), then **Personal access tokens**, then **New Token**.
2. Name: `claude-code`. Organisation: ORG (not "All accessible organisations"). Expiration: the shortest that suits them, 30 to 90 days; the organisation may cap it.
3. Scopes: **Custom defined**, then **Show all scopes**. Tick **Work Items: Read & write**. Tick **Extension Data: Read & write** only if they will use the checklist skill.
4. **Create**, then copy the token. It is shown once.

Least privilege matters: a token with more scopes than these gives Claude, and anyone who finds the token, more than the skills need. Scope names move around in the page; if a later check says a scope is missing, add the one it names.

## 3. Keep the token in the environment
They set it in the terminal Claude Code runs from, typing the value themselves.

Linux or macOS, for this terminal session only:
```
read -rs ADO_PAT
export ADO_PAT
```
Windows PowerShell 7, for this session only:
```
$env:ADO_PAT = Read-Host -MaskInput "Token"
```
To keep it across sessions they can add it to a secret store or the shell profile; say plainly that a profile file holds it as readable text, so only do that on a machine only they use. Then they start Claude Code from that same terminal so it inherits the variable.

## 4. Save the organisation, then check
```
python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py configure --org ORG --project PROJECT
python3 ${CLAUDE_PLUGIN_ROOT}/scripts/ado.py verify
```
(On Windows use `py -3` for `python3`.) `configure` saves only the organisation and project. `verify` makes three read-only calls and prints PASS, FAIL or WARN for each. Fix any FAIL before going on: an expired token, the wrong organisation, or a missing scope is nearly always the cause. A checklist WARN only matters if they want the checklist skill: it means the Checklist extension is not installed in the organisation (install "Work Item Checklist" by mohitbagra from the Visual Studio Marketplace, which an organisation admin may have to do) or the Extension Data scope is missing.

## 5. Optional: the Azure CLI
Offer this only if they want to use `az boards` themselves. Install it from https://learn.microsoft.com/cli/azure/install-azure-cli (Windows: `winget install Microsoft.AzureCLI`), then:
```
az extension add --name azure-devops
az devops configure --defaults organization=https://dev.azure.com/ORG project=PROJECT
```
The CLI reads the token from the `AZURE_DEVOPS_EXT_PAT` environment variable, or asks for it at `az devops login`. `ado.py` also accepts `AZURE_DEVOPS_EXT_PAT`, so one variable can serve both. Check it with `az boards work-item show --id 1`, using any work item id they can see.

## 6. Finish
Say which checks passed, and when the token expires so they put a reminder in their calendar. Point them to the other skills: `ado-checklist`, `ado-description`, `ado-log-work-hours`. To stop the access, they revoke the token on the same Personal access tokens page.
