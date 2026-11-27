# /// script
# requires-python = "==3.14.*"
# dependencies = []
# ///
"""PreToolUse hook for Bash, installed in a vault's own .claude/settings.json by `setup.mjs apply guard --hook`.

Reads the hook JSON on stdin. Exit 2 with a message blocks the command; exit 0 allows it.
Blocks, when the command acts inside the vault: `rm` on a path inside it, `git add -A`, `git add --all`,
`git add .`, `git add <directory>`, and `git push`. Usage: vault-guard.py <vault path> (or $CLAUDE_PROJECT_DIR).
Standard library only. Run it with `uv run -q --script vault-guard.py <vault>`; `... test` runs a self-check.
"""
import json
import os
import re
import shlex
import sys


def inside(path, root):
    path, root = os.path.realpath(path), os.path.realpath(root)
    return path == root or path.startswith(root + os.sep)


def check(command, cwd, vault):
    """Return a block message, or None."""
    for seg in re.split(r"&&|\|\||;|\||\n", command):
        try:
            tok = shlex.split(seg)
        except ValueError:
            continue
        while tok and (re.match(r"\w+=", tok[0]) or tok[0] in ("sudo", "command", "env")):
            tok.pop(0)
        if not tok:
            continue
        here = cwd
        if os.path.basename(tok[0]) == "rm":
            for a in tok[1:]:
                if not a.startswith("-") and inside(os.path.join(cwd, os.path.expanduser(a)), vault):
                    return ("Blocked: rm inside the vault. Nothing is deleted here: move the file to the archive folder "
                            "(99 Archive/) with mv, and ask the owner first.")
        if os.path.basename(tok[0]) == "git":
            args, i = [], 1
            while i < len(tok):
                if tok[i] == "-C" and i + 1 < len(tok):
                    here = os.path.join(here, tok[i + 1]); i += 2
                elif tok[i] == "-c" and i + 1 < len(tok):
                    i += 2
                else:
                    args = tok[i:]; break
            if not args or not inside(here, vault):
                continue
            sub, rest = args[0], args[1:]
            if sub == "push":
                return "Blocked: git push. Nothing is pushed without the owner's word; the owner pushes."
            if sub == "add":
                for a in rest:
                    flag = a.startswith("-") and not a.startswith("--") and "A" in a
                    path = None if a.startswith("-") else a
                    if flag or a == "--all" or a in (".", "./", "*", ":/") or (path and os.path.isdir(os.path.join(here, path))):
                        return ("Blocked: git add of everything or a whole directory. Add explicit files, "
                                "for example: git add -- \"path/to/note.md\".")
    return None


def main():
    if sys.argv[1:] == ["test"]:
        v = "/v"
        cases = [("rm -r /v/x", True), ("git add -A", True), ("git add .", True), ("git push", True), ("git -C /v push origin", True),
                 ("git add \"/v/a.md\"", False), ("git status", False), ("rm /tmp/x", False), ("ls && rm /v/a", True)]
        bad = [c for c, want in cases if (check(c, "/v", v) is not None) != want]
        print("ok" if not bad else f"FAILED: {bad}")
        return 1 if bad else 0
    vault = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("CLAUDE_PROJECT_DIR", "")
    if not vault:
        return 0
    try:
        data = json.load(sys.stdin)
        command = data["tool_input"]["command"]
    except (ValueError, KeyError, TypeError):
        return 0
    msg = check(command, data.get("cwd") or os.getcwd(), os.path.expanduser(vault))
    if msg:
        print(msg, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
