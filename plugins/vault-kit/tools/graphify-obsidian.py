"""Write a Graphify map as readable Obsidian notes: one folder per community, one note per node.

    python3 graphify-obsidian.py <graph.json> <out-dir>

Replaces `graphify export obsidian`, which writes every note into one flat folder, lists links as
raw relation names and adds a canvas. Here each map gets `_Home.md` (communities and the most
connected nodes, as plain tables, so no Dataview plugin is needed), each community a folder with an
overview note, and each node note its links grouped under plain headings (Calls, Called by, Named
in notes...). Links Graphify guessed rather than read from the code are marked "(guess)".
A community's overview note opens with its summary when `../graphrag/summaries.json` (written by
`graphrag.py summarise`, keyed by a hash of the member ids) sits next to the graph folder. `build-maps.py` runs this after naming the
communities. Standard library only.
"""
import hashlib, json, os, re, sys
from collections import Counter, defaultdict

# relation -> (heading on the source node, heading on the target node)
HEADINGS = {
    "calls": ("Calls", "Called by"),
    "indirect_call": ("Calls", "Called by"),
    "references": ("Names in code", "Named in notes"),
    "cites": ("Cites", "Cited by"),
    "imports": ("Imports", "Imported by"),
    "imports_from": ("Imports", "Imported by"),
    "dynamic_import": ("Imports", "Imported by"),
    "re_exports": ("Re-exports", "Re-exported by"),
    "inherits": ("Extends", "Extended by"),
    "method": ("Methods", "Method of"),
    "contains": ("Contains", "In file"),
    "defines": ("Defines", "Defined in"),
    "rationale_for": ("Explains", "Explained by"),
    "case_of": ("Case of", "Cases"),
}
ORDER = ["Called by", "Calls", "Named in notes", "Names in code", "Cited by", "Cites", "Extends", "Extended by",
         "Methods", "Method of", "Defines", "Defined in", "Explains", "Explained by", "Case of", "Cases",
         "Imported by", "Imports", "Re-exports", "Re-exported by", "In file", "Contains"]
SMALL = 3  # communities with fewer members share one "Small groups" folder
UNSAFE = re.compile(r'[\\/:*?"<>|#^\[\]`]')


def safe(text, limit=120):
    return re.sub(r"\s+", " ", UNSAFE.sub(" ", text)).strip(" .")[:limit].strip() or "untitled"


def short(label):
    """Display name: no call parentheses, and nothing that would break a [[link|name]] or table."""
    return re.sub(r"\s+", " ", re.sub(r"[\[\]|`]", "", label.lstrip(".").removesuffix("()"))).strip()


def main(graph_path, out):
    g = json.load(open(graph_path, encoding="utf-8"))
    nodes = {n["id"]: n for n in g["nodes"]}
    edges = g.get("links") or g.get("edges") or []
    try:
        summaries = json.load(open(os.path.join(os.path.dirname(graph_path), "..", "graphrag", "summaries.json"), encoding="utf-8"))
    except OSError:
        summaries = {}

    members = defaultdict(list)
    for n in g["nodes"]:
        members[n.get("community_name") or f"Community {n.get('community')}"].append(n["id"])
    folder = {c: safe(c) if len(ids) >= SMALL else "Small groups" for c, ids in members.items()}

    # One file name per node, unique ignoring case: the label, then the label plus its folder in the repo.
    name, used = {}, set()
    by_label = Counter(safe(short(n["label"])).lower() for n in g["nodes"])
    for n in sorted(g["nodes"], key=lambda n: n["id"]):
        base = safe(short(n["label"]))
        if by_label[base.lower()] > 1 and n.get("source_file"):
            base = safe(f"{base} ({os.path.dirname(n['source_file']) or 'root'})")
        cand, i = base, 2
        while cand.lower() in used:
            cand, i = f"{base} {i}", i + 1
        used.add(cand.lower())
        name[n["id"]] = cand

    def link(nid):
        label = short(nodes[nid]["label"])
        return f"[[{name[nid]}]]" if name[nid] == label else f"[[{name[nid]}|{label}]]"

    def community_note(c):
        return "Small groups" if folder[c] == "Small groups" else f"_{folder[c]}"

    near = defaultdict(lambda: defaultdict(dict))  # node -> heading -> neighbour -> guessed?
    degree, cross = Counter(), defaultdict(Counter)
    for e in edges:
        a, b = e["source"], e["target"]
        if a not in nodes or b not in nodes or a == b:
            continue
        out_h, in_h = HEADINGS.get(e.get("relation"), (f"Linked ({e.get('relation')})",) * 2)
        guess = e.get("confidence", "EXTRACTED") != "EXTRACTED"
        for x, y, h in ((a, b, out_h), (b, a, in_h)):
            near[x][h][y] = near[x][h].get(y, True) and guess
        degree[a] += 1
        degree[b] += 1
        ca, cb = nodes[a].get("community_name"), nodes[b].get("community_name")
        if ca != cb:
            cross[ca][cb] += 1
            cross[cb][ca] += 1

    os.makedirs(out, exist_ok=True)

    def write(rel, lines):
        path = os.path.join(out, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n")

    def where(n):
        loc = n.get("source_location") or ""
        line = f", line {loc[1:]}" if re.fullmatch(r"L\d+", loc) else ""
        return f"`{n['source_file']}`{line}" if n.get("source_file") else ""

    for nid, n in nodes.items():
        c = n.get("community_name") or f"Community {n.get('community')}"
        lines = ["---", f"type: {n.get('file_type', '')}", f"community: \"{c}\""]
        if n.get("source_file"):
            lines.append(f"source_file: \"{n['source_file']}\"")
        lines += ["---", f"# {short(n['label'])}", "",
                  " · ".join(x for x in (n.get("file_type", ""), where(n),
                                         f"part of [[{community_note(c)}|{c}]]") if x), ""]
        for h in sorted(near[nid], key=lambda h: ORDER.index(h) if h in ORDER else len(ORDER)):
            lines.append(f"## {h}")
            for y, guess in sorted(near[nid][h].items(), key=lambda kv: nodes[kv[0]]["label"].lower()):
                lines.append(f"- {link(y)}" + (" (guess)" if guess else ""))
            lines.append("")
        write(f"{folder[c]}/{name[nid]}.md", lines)

    def member_table(ids):
        rows = ["| Name | Kind | File | Links |", "| --- | --- | --- | --- |"]
        for i in sorted(ids, key=lambda i: (-degree[i], nodes[i]["label"].lower())):
            rows.append(f"| {link(i).replace('|', '\\|')} | {nodes[i].get('file_type', '')} "
                        f"| {nodes[i].get('source_file', '')} | {degree[i]} |")
        return rows

    small = []
    for c, ids in sorted(members.items()):
        if folder[c] == "Small groups":
            small += [f"## {c}", ""] + member_table(ids) + [""]
            continue
        files = Counter(nodes[i].get("source_file") for i in ids if nodes[i].get("source_file"))
        lines = ["---", "type: community", f"members: {len(ids)}", "---", f"# {c}", "",
                 f"{len(ids)} nodes from {len(files)} files. Back to [[_Home]].", ""]
        found = summaries.get(hashlib.sha1("\n".join(sorted(ids)).encode()).hexdigest())
        if found:
            lines += [found["summary"], ""]
        lines += ["## Members", ""]
        lines += member_table(ids) + [""]
        if cross[c]:
            lines += ["## Linked communities", ""]
            for other, count in cross[c].most_common(8):
                lines.append(f"- [[{community_note(other)}|{other}]]: {count} links")
            lines.append("")
        write(f"{folder[c]}/_{folder[c]}.md", lines)
    if small:
        write("Small groups/Small groups.md", ["# Small groups", "", f"Communities under {SMALL} members. "
                                               "Back to [[_Home]].", ""] + small)

    title = os.path.basename(os.path.normpath(out))
    lines = [f"# {title} map", "", f"{len(nodes)} nodes, {len(edges)} links, {len(members)} communities. "
             "Each folder is one community; its overview note starts with `_`.", "",
             "## Communities", "", "| Community | Nodes | Links out |", "| --- | --- | --- |"]
    for c, ids in sorted(members.items(), key=lambda kv: -len(kv[1])):
        if folder[c] != "Small groups":
            lines.append(f"| [[_{folder[c]}\\|{c}]] | {len(ids)} | {sum(cross[c].values())} |")
    if small:
        lines.append(f"| [[Small groups]] | {sum(len(i) for c, i in members.items() if folder[c] == 'Small groups')} | |")
    lines += ["", "## Most connected", "", "Changes to these reach the most code.", "",
              "| Name | Community | File | Links |", "| --- | --- | --- | --- |"]
    for i, d in degree.most_common(25):
        c = nodes[i].get("community_name", "")
        lines.append(f"| {link(i).replace('|', '\\|')} | {c} | {nodes[i].get('source_file', '')} | {d} |")
    write("_Home.md", lines)
    print(f"{title}: {len(nodes)} notes in {len(set(folder.values()))} folders")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
