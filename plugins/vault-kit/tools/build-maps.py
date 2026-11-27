# /// script
# requires-python = "==3.14.*"
# dependencies = []
# ///
"""Rebuild the Graphify maps listed in the vault-kit config.

    build-maps.py                 rebuild each map whose repo or notes changed since its last good build
    build-maps.py --force         ignore the stamps and rebuild every map
    build-maps.py --changed       print the maps a run would rebuild or repair, one per line, and exit (writes nothing)
    build-maps.py --no-summarise  skip the model calls that name communities (the export and index still run)

Config: ~/.config/vault-kit/config.json (Windows %APPDATA%\\vault-kit\\config.json; $VAULT_KIT_CONFIG overrides):
    {"vault": "~/vault", "maps_dir": "~/Repo-Maps",
     "maps": {"<name>": {"repo": "~/code/app", "notes": ["<vault-relative folder>"]}}}

A map is skipped when its stamp (repo HEAD, `git status`, note paths/sizes/mtimes) matches the one saved after its
last good rebuild, unless `graphrag.py doctor` found communities it can still name (health.json `fixable` > 0).
A rebuild copies the repo's tracked files (never .env files) and the notes into <maps_dir>/_corpus/<name>, runs
`graphify update` on that copy (no model), names the communities, exports Obsidian notes to
<maps_dir>/Repo-Maps-Vault/<name>, builds the meaning-search index and writes health.json and the map card.
Nothing is written inside the repos or the vault. Python standard library only.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time

TOOLS = os.path.dirname(os.path.abspath(__file__))
def exe(name):
    """Full path from PATH/PATHEXT (npm and uv tools are .cmd or .exe shims on Windows)."""
    return shutil.which(name) or name


GRAPHRAG = [exe("uv"), "run", "-q", "--script", os.path.join(TOOLS, "graphrag.py")]
EXPORTER = os.path.join(TOOLS, "graphify-obsidian.py")
ENV_FILE = re.compile(r"(^|/)\.env")


def config_path():
    if os.environ.get("VAULT_KIT_CONFIG"):
        return os.path.expanduser(os.environ["VAULT_KIT_CONFIG"])
    base = os.environ.get("APPDATA") if os.name == "nt" else os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base or os.path.expanduser("~"), "vault-kit", "config.json")


def load_config():
    try:
        cfg = json.load(open(config_path(), encoding="utf-8"))
        return {"vault": os.path.expanduser(cfg["vault"]), "maps_dir": os.path.expanduser(cfg["maps_dir"]),
                "maps": cfg.get("maps", {})}
    except (OSError, ValueError, KeyError):
        sys.exit(f"build-maps: no usable vault-kit config at {config_path()}; run the setup-vault skill "
                 "(or `node scripts/setup.mjs apply vault`) to create it")


def git(repo, *args):
    return subprocess.run([exe("git"), "-C", repo, *args], capture_output=True, check=True).stdout


def note_files(cfg, m):
    """(folder name, path) of every note a map takes: *.md in each notes folder except _Map.md."""
    out = []
    for folder in m.get("notes", []):
        d = os.path.join(cfg["vault"], folder)
        if os.path.isdir(d):
            out += [(os.path.basename(d.rstrip("/\\")), os.path.join(d, f))
                    for f in sorted(os.listdir(d)) if f.endswith(".md") and f != "_Map.md"]
    return out


def stamp_for(cfg, m):
    h = hashlib.sha1()
    if m.get("repo"):
        repo = os.path.expanduser(m["repo"])
        h.update(git(repo, "rev-parse", "HEAD") + git(repo, "status", "--porcelain"))
    for _, p in note_files(cfg, m):
        st = os.stat(p)
        h.update(f"{p} {st.st_size} {st.st_mtime_ns}\n".encode())
    return h.hexdigest()


def read(path, default=None):
    try:
        return open(path, encoding="utf-8").read()
    except OSError:
        return default


def fixable_of(maps, name):
    try:
        return int(json.loads(read(f"{maps}/{name}/graphrag/health.json"))["fixable"])
    except (TypeError, ValueError, KeyError):
        return 0


def needs_work(cfg, name, m, force):
    maps = cfg["maps_dir"]
    return (force or read(f"{maps}/{name}/stamp.txt") != stamp_for(cfg, m)
            or not os.path.exists(f"{maps}/{name}/graphrag/health.json") or fixable_of(maps, name) > 0)


def run(cmd, **kw):
    print("  $", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)


def lock(path):
    """Hold an exclusive lock on path for the life of the process; return the open file, or None if taken."""
    f = open(path, "w")
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def export(cfg, name, summarise):
    maps = cfg["maps_dir"]
    if summarise:
        print(f"== naming and summarising {name}")
        run([*GRAPHRAG, "summarise", name], cwd=maps)
    out = f"{maps}/Repo-Maps-Vault/{name}"
    shutil.rmtree(out, ignore_errors=True)
    run([sys.executable, "-I", EXPORTER, f"{maps}/{name}/graphify-out/graph.json", out], cwd=maps)


def check_map(cfg, name):
    run([*GRAPHRAG, "doctor", name], cwd=cfg["maps_dir"])
    subprocess.run([*GRAPHRAG, "brief", name], cwd=cfg["maps_dir"], check=True, stdout=subprocess.DEVNULL)


def build_corpus(cfg, name, m):
    corpus = f"{cfg['maps_dir']}/_corpus/{name}"
    shutil.rmtree(corpus, ignore_errors=True)
    os.makedirs(f"{corpus}/_notes")
    if m.get("repo"):
        repo = os.path.expanduser(m["repo"])
        for rel in git(repo, "ls-files", "-z").decode("utf-8", "surrogateescape").split("\0"):
            src = os.path.join(repo, rel)
            if rel and not ENV_FILE.search(rel) and os.path.isfile(src):
                os.makedirs(os.path.dirname(os.path.join(corpus, rel)), exist_ok=True)
                shutil.copy2(src, os.path.join(corpus, rel))
    for folder, p in note_files(cfg, m):  # one subfolder per note folder, so same-named notes stay apart
        os.makedirs(f"{corpus}/_notes/{folder}", exist_ok=True)
        shutil.copy2(p, f"{corpus}/_notes/{folder}/")
    return os.path.abspath(corpus)


def rebuild(cfg, name, m, summarise):
    maps = cfg["maps_dir"]
    print(f"== {name}")
    corpus = build_corpus(cfg, name, m)
    env = {**os.environ, "GRAPHIFY_BACKEND": "none", "GRAPHIFY_OUT": os.path.abspath(f"{maps}/{name}/graphify-out"),
           "GRAPHIFY_QUERY_LOG_DISABLE": "1"}
    run([exe("graphify"), "update", corpus, "--force"], env=env, cwd=maps)
    export(cfg, name, summarise)
    run([*GRAPHRAG, "index", name, *([os.path.expanduser(m["repo"])] if m.get("repo") else [])], cwd=maps)
    check_map(cfg, name)
    open(f"{maps}/{name}/stamp.txt", "w").write(stamp_for(cfg, m) + "\n")


def main(argv):
    flags = set(argv)
    if flags - {"--force", "--changed", "--no-summarise"}:
        sys.exit(f"build-maps: unknown option {' '.join(sorted(flags - {'--force', '--changed', '--no-summarise'}))}")
    cfg = load_config()
    force, summarise = "--force" in flags, "--no-summarise" not in flags
    if "--changed" in flags:
        for name, m in cfg["maps"].items():
            if needs_work(cfg, name, m, force):
                print(name)
        return
    os.makedirs(cfg["maps_dir"], exist_ok=True)
    held = lock(f"{cfg['maps_dir']}/.lock")
    if held is None:
        print("build-maps: already running")
        return
    start = time.time()
    for name, m in cfg["maps"].items():
        # No stamp match, or never built: rebuild. Stamp matches but doctor says some names are fixable: repair.
        stamp_ok = not force and read(f"{cfg['maps_dir']}/{name}/stamp.txt") == stamp_for(cfg, m)
        if not stamp_ok:
            rebuild(cfg, name, m, summarise)
            continue
        run([*GRAPHRAG, "doctor", name], cwd=cfg["maps_dir"])
        if fixable_of(cfg["maps_dir"], name) > 0:
            print(f"== {name} repaired")
            export(cfg, name, summarise)
            run([*GRAPHRAG, "index", name, *([os.path.expanduser(m["repo"])] if m.get("repo") else [])], cwd=cfg["maps_dir"])
            check_map(cfg, name)
        else:
            print(f"== {name} unchanged")
            subprocess.run([*GRAPHRAG, "brief", name], cwd=cfg["maps_dir"], check=True, stdout=subprocess.DEVNULL)
    print(f"Done in {time.time() - start:.0f}s. Maps: {cfg['maps_dir']}/<name>/graphify-out/graph.html; "
          f"Obsidian notes: {cfg['maps_dir']}/Repo-Maps-Vault")


if __name__ == "__main__":
    main(sys.argv[1:])
