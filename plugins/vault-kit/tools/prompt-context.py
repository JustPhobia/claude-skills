# /// script
# requires-python = "==3.14.*"
# dependencies = []
# ///
"""UserPromptSubmit gate for the context hooks (codegraph prompt-hook, graphrag hook).

Runs them only for prompts that look like a code or vault question, never for agent hand-backs,
background notices or chat, and caps what each may inject. Reads the hook event JSON on stdin.

    uv run -q --script prompt-context.py          # the hook (reads the event JSON on stdin)
    uv run -q --script prompt-context.py test     # self-check of the gate
"""
import json
import os
import re
import shutil
import subprocess
import sys

# graphrag.py ships next to this file; the plugin runtime also exports CLAUDE_PLUGIN_ROOT.
_ROOT = os.environ.get("CLAUDE_PLUGIN_ROOT")
TOOLS = os.path.join(_ROOT, "tools") if _ROOT and os.path.isdir(os.path.join(_ROOT, "tools")) else os.path.dirname(os.path.abspath(__file__))
# (command, size cap, gate). CodeGraph indexes code only, so vault words alone do not wake it.
HOOKS = [
    (["codegraph", "prompt-hook"], 4000, "code"),
    (["uv", "run", "-q", "--script", os.path.join(TOOLS, "graphrag.py"), "hook"], 2500, "any"),
]

# Messages the harness or other agents put in the prompt slot: never a question for the index.
SKIP = re.compile(r"<agent-message|<task-notification|\[SYSTEM NOTIFICATION|<local-command|<command-name>")
# Signals that the prompt is about code; vault words count only for graphrag.
CODE = re.compile(
    r"`|\.(?:tsx?|jsx?|py|css|mjs|cjs|sh)\b|\w+\(\)|"
    r"\b(?:code|function|class|method|module|component|hook|script|repo|commit|branch|diff|"
    r"bug|error|exception|stack|test|build|lint|config|endpoint|api|route|css|html|"
    r"refactor|implement|import|variable|schema|query|graphrag|codegraph)s?\b",
    re.I,
)
VAULT = re.compile(r"\.md\b|/[\w.-]+/|\b(?:file|folder|note|notes|vault|tracker|template|frontmatter|wikilink|obsidian)s?\b", re.I)


def wanted(prompt: str, gate: str = "any") -> bool:
    p = prompt.strip()[:2000]
    if not p or p.startswith("/") or SKIP.search(p) or len(p.split()) < 4:
        return False
    return bool(CODE.search(p)) or (gate == "any" and bool(VAULT.search(p)))


def main() -> None:
    raw = sys.stdin.read()
    try:
        prompt = json.loads(raw).get("prompt", "")
    except ValueError:
        return
    for cmd, cap, gate in HOOKS:
        if not wanted(prompt, gate):
            continue
        try:
            out = subprocess.run([shutil.which(cmd[0]) or cmd[0], *cmd[1:]], input=raw, capture_output=True, text=True, timeout=15).stdout
        except (OSError, subprocess.TimeoutExpired):
            continue
        if len(out) > cap:
            out = out[:cap].rsplit("\n", 1)[0] + "\n[context cut at the size cap; call the tool directly for more]\n"
        sys.stdout.write(out)


def test() -> None:
    assert not wanted("That is actually really cool, thank you claude")
    assert not wanted("How are you liking the team? Do you think there's anything we can do")
    assert not wanted('<agent-message from="a1">Report: /tmp/x/report.md written</agent-message>')
    assert not wanted("[SYSTEM NOTIFICATION - NOT USER INPUT] task done")
    assert not wanted("/compact")
    assert wanted("Where is the contact form validation in ContactForm.tsx?")
    assert wanted("How does the graphrag hook decide which map to use?")
    assert wanted("Which notes in the vault link to the pricing tracker?")
    assert not wanted("Which notes in the vault link to the pricing tracker?", "code")
    assert not wanted("Can we improve the vault, token usage and context for now", "code")
    assert wanted("Where is the contact form validation in ContactForm.tsx?", "code")
    print("ok")


if __name__ == "__main__":
    test() if sys.argv[1:] == ["test"] else main()
