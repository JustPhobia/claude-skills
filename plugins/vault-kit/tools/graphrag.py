# /// script
# requires-python = "==3.14.*"
# dependencies = ["numpy==2.5.5", "onnxruntime==1.32.0", "tokenizers==0.23.3"]
# ///
"""Meaning search over a Graphify map: the closest code and notes to a question, with their graph neighbours.

    graphrag.py index <map> [repo]     embed the map's code symbols, note chunks, pages and community summaries
                                       (only changed ones); repo is the checkout the map was built from
    graphrag.py summarise <map>        name and summarise each community (only new or changed ones) and write the
                                       names back into the map's graph.json and .graphify_labels.json
    graphrag.py ask [<map>] "question" closest code, notes and areas, each code hit with callers, callees and notes;
                                       without <map>, the map whose repo contains the current directory.
                                       Add --rerank to reorder the top 20 code and note hits with a small cross-encoder
                                       (about 1.5 s more on a CPU; the prompt hook never uses it)
    graphrag.py hook                   UserPromptSubmit hook (~/.claude/settings.json): runs `ask` on the prompt
    graphrag.py doctor <map>           count what is still wrong with the map (unnamed or unclear communities, isolated
                                       nodes, notes not linked to code); writes graphrag/health.json and prints one line
    graphrag.py brief [<map>]          write and print the map card graph-brief.md (areas and hub symbols, under 4000 bytes)
    graphrag.py session                SessionStart hook: prints the map card of the repo the session starts in
    graphrag.py selftest               check the HTML text extraction, the summary cache, the local-model call, the rerank blend and the model checks

Maps live under `maps_dir` from the vault-kit config (~/.config/vault-kit/config.json, or $VAULT_KIT_CONFIG; on
Windows %APPDATA%\\vault-kit\\config.json); <map> is a map name from that file. A map with no `repo` (notes only) works too.
`summarise` uses the local model at $GRAPHRAG_LLM_URL (OpenAI-style chat completions) when that is set, else Haiku.
`build-maps.py` runs `index` after each rebuild. Run with `uv run --script`, which builds the pinned dependencies
in the header on Python 3.14.
Models, both int8 ONNX at pinned commits, every file's sha256 checked on every load, everything local:
  embedding  MongoDB/mdbr-leaf-ir (Apache-2.0, 23M parameters, 768-dim) in ~/.local/share/mdbr-leaf-ir-int8
  reranking  cross-encoder/ms-marco-MiniLM-L6-v2 (Apache-2.0, 22M) in ~/.local/share/ms-marco-minilm-l6-int8
The vectors are stored with the embedding model's id; a map indexed with another model is embedded again in full.
"""
import datetime, hashlib, json, os, re, subprocess, sys, threading, urllib.request
from collections import Counter
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, HTTPServer
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer

# Pins must match tooling.json (the setup script downloads exactly these files).
MODEL_ID = "mdbr-leaf-ir-int8"  # stored beside the vectors: a different id means every item is embedded again
EMBED_DIM = 768
EMBED_DIR = os.path.expanduser("~/.local/share/mdbr-leaf-ir-int8")
EMBED_FILES = {
    "model_quantized.onnx": "8c08cb4ecc00bad721b117a85738c537ceb9b85b3eedc52d9c6906fddaa55718",
    "model_quantized.onnx_data": "e77ea96a124230e23e5bac8e26c3ffe5410154973d8635673fa0220b06c13f8b",
    "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
    "dense.safetensors": "b3e7c0e1ef65e39a5ef1ca3bc5e4aef5feafb6e204bd161503145ed062f12c69",
}
RERANK_DIR = os.path.expanduser("~/.local/share/ms-marco-minilm-l6-int8")
RERANK_FILES = {
    "model_qint8_avx512.onnx": "3573b6b9593cb2f75987a31815d409ca3dd8808629118fd20451bb1a5d90cec7",
    "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
}
RERANK_TOP, RERANK_TOKENS = 20, 384


def config_path():
    if os.environ.get("VAULT_KIT_CONFIG"):
        return os.path.expanduser(os.environ["VAULT_KIT_CONFIG"])
    base = os.environ.get("APPDATA") if os.name == "nt" else os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base or os.path.expanduser("~"), "vault-kit", "config.json")


def maps_dir():
    """The maps folder from the vault-kit config; "" when there is no config."""
    try:
        return os.path.expanduser(json.load(open(config_path(), encoding="utf-8"))["maps_dir"])
    except (OSError, ValueError, KeyError):
        return ""


MAPS = maps_dir()
NO_CONFIG = f"graphrag: no vault-kit config at {config_path()}; run the setup-vault skill (or `node scripts/setup.mjs apply vault`) to create it"
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "
SNIPPET_LINES, MAX_TOKENS, CHUNK_CHARS = 18, 512, 900
STOP = set("a an and are as at be by do does for from how i in is it of on or the to we what when where which who why with".split())
LINKS = {"calls", "references"}  # edges shown as neighbours; imports and contains are file structure
SMALL, MEMBERS = 2, 40  # communities under SMALL members (a single node) keep that node's name; names sent per community
UNCLEAR = "Unclear from the names"
BRIEF_BYTES = 4000  # the map card must stay this small: sessions read it at start
BATCH, LOCAL_BATCH = 25, 10  # communities per call: Haiku; the small local model (32K context)


def verified(folder, files):
    """Every pinned file in the folder must match its sha256 before anything is loaded."""
    for name, want in files.items():
        try:
            with open(os.path.join(folder, name), "rb") as f:
                got = hashlib.sha256(f.read()).hexdigest()
        except OSError:
            sys.exit(f"{name} is missing from {folder}: run `node scripts/setup.mjs apply install`")
        if got != want:
            sys.exit(f"{name} hash mismatch: refusing to load")


def read_safetensors(path):
    """The float32 tensors of a small .safetensors file, by name."""
    raw = open(path, "rb").read()
    n = int.from_bytes(raw[:8], "little")
    out = {}
    for key, v in json.loads(raw[8:8 + n]).items():
        if key != "__metadata__":
            assert v["dtype"] == "F32", f"{key}: only float32 is read"
            out[key] = np.frombuffer(raw, dtype=np.float32, count=int(np.prod(v["shape"])),
                                     offset=8 + n + v["data_offsets"][0]).reshape(v["shape"])
    return out


def session(folder, name):
    return ort.InferenceSession(os.path.join(folder, name), providers=["CPUExecutionProvider"])


def load_model():
    verified(EMBED_DIR, EMBED_FILES)
    tok = Tokenizer.from_file(os.path.join(EMBED_DIR, "tokenizer.json"))
    tok.enable_truncation(MAX_TOKENS)
    tok.enable_padding()
    dense = read_safetensors(os.path.join(EMBED_DIR, "dense.safetensors")).values()  # the model's last layer, 384 -> 768
    weight, bias = (next(a for a in dense if a.ndim == n) for n in (2, 1))
    return tok, session(EMBED_DIR, "model_quantized.onnx"), weight, bias


def embed(model, texts, batch=32):
    tok, sess, weight, bias = model
    wants = {i.name for i in sess.get_inputs()}
    # Similar lengths share a batch, so little time goes on padding.
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    out = np.zeros((len(texts), weight.shape[0]), dtype=np.float32)
    for i in range(0, len(order), batch):
        idx = order[i:i + batch]
        enc = tok.encode_batch([texts[j] for j in idx])
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask}
        if "token_type_ids" in wants:
            feed["token_type_ids"] = np.zeros_like(ids)
        hidden = sess.run(None, feed)[0]
        pooled = (hidden * mask[..., None]).sum(1) / mask.sum(1, keepdims=True)  # mean over the real tokens
        vec = pooled @ weight.T + bias
        out[idx] = vec / np.linalg.norm(vec, axis=1, keepdims=True)
    return out


def load_reranker():
    verified(RERANK_DIR, RERANK_FILES)
    tok = Tokenizer.from_file(os.path.join(RERANK_DIR, "tokenizer.json"))
    tok.enable_truncation(RERANK_TOKENS)
    tok.enable_padding()
    return tok, session(RERANK_DIR, "model_qint8_avx512.onnx")


def rerank_scores(reranker, question, texts, batch=10):
    """One relevance score per text from the cross-encoder; higher is closer to the question."""
    tok, sess = reranker
    wants = {i.name for i in sess.get_inputs()}
    out = []
    for i in range(0, len(texts), batch):
        enc = tok.encode_batch([(question, t) for t in texts[i:i + batch]])
        feed = {"input_ids": np.array([e.ids for e in enc], dtype=np.int64),
                "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64)}
        if "token_type_ids" in wants:
            feed["token_type_ids"] = np.array([e.type_ids for e in enc], dtype=np.int64)
        out.extend(sess.run(None, feed)[0].reshape(-1).tolist())
    return np.array(out, dtype=np.float32)


def blend(scores):
    """Positions best first: the rerank scores fused (reciprocal rank) with the order the items came in. On a
    100-question test the blend gained about +0.02 MRR (interval above zero); the rerank order alone did not."""
    return list(np.argsort(-fused(scores, -np.arange(len(scores), dtype=np.float32))))


def reranked(reranker, question, idx, meta):
    """The first RERANK_TOP of idx reordered by the blend; the rest follow unchanged."""
    head = list(idx[:RERANK_TOP])
    scores = rerank_scores(reranker, question, [meta[i][3] for i in head])
    return [head[j] for j in blend(scores)] + list(idx[RERANK_TOP:])


def words(name):
    """calculatePriceForShippingOption -> calculate price for shipping option, so the label reads as English."""
    return re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name).replace("_", " ").replace("-", " ").lower()


class PageText(HTMLParser):
    """The <title> and the visible text of an HTML page; scripts and styles are left out."""

    def __init__(self):
        super().__init__()
        self.title, self.text, self.skip, self.in_title = "", [], 0, False

    def handle_starttag(self, tag, attrs):
        self.skip += tag in ("script", "style")
        self.in_title = tag == "title"

    def handle_endtag(self, tag):
        self.skip -= tag in ("script", "style") and self.skip > 0
        self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        elif not self.skip:
            self.text.append(data)


def page_text(html):
    p = PageText()
    p.feed(html)
    clean = lambda t: re.sub(r"\s+", " ", t).strip()
    return clean(p.title), clean(" ".join(p.text))[:2000]


def degrees(g):
    return Counter(x for e in (g.get("links") or g.get("edges") or []) for x in (e["source"], e["target"]))


def communities(g):
    """{community id as text: member nodes}."""
    out = {}
    for n in g["nodes"]:
        out.setdefault(str(n.get("community")), []).append(n)
    return out


def member_hash(ms):
    return hashlib.sha1("\n".join(sorted(n["id"] for n in ms)).encode()).hexdigest()


def items(name, g):
    """(id, text, where, seeds, kind) per code symbol, note chunk, page and community summary."""
    corpus = f"{MAPS}/_corpus/{name}"
    degree = degrees(g)
    by_label = {}
    for n in g["nodes"]:
        by_label.setdefault(n.get("label", "").lstrip(".").removesuffix("()"), []).append(n)
    files, out = {}, []
    for n in g["nodes"]:
        src, loc = n.get("source_file") or "", n.get("source_location") or ""
        if n.get("file_type") != "code" or src.startswith("_notes/") or not loc.startswith("L"):
            continue
        if src not in files:
            try:
                files[src] = open(os.path.join(corpus, src), encoding="utf-8", errors="replace").read().splitlines()
            except OSError:
                files[src] = None
        if files[src] is None:
            continue
        start = max(int(loc[1:]) - 3, 0)
        label = n["label"].lstrip(".").removesuffix("()")
        text = f"{words(label)} ({src})\n" + "\n".join(files[src][start:start + SNIPPET_LINES])
        out.append((n["id"], text, f"{src}:{loc}", [n["id"]], "code"))
    # Notes sit under _notes; a notes-only map has no code, only these.
    notes = f"{corpus}/_notes" if os.path.isdir(f"{corpus}/_notes") else corpus
    for root, _, fns in sorted(os.walk(notes)):
        for fn in sorted(f for f in fns if f.endswith((".md", ".html"))):
            rel = os.path.relpath(os.path.join(root, fn), corpus)
            if fn.endswith(".html"):
                title, body = page_text(open(os.path.join(root, fn), encoding="utf-8", errors="replace").read())
                seeds = sorted((n["id"] for n in g["nodes"] if n.get("source_file") == rel), key=lambda i: -degree[i])[:3]
                out.append((rel, f"{rel} {title}\n{body}", rel, seeds, "page"))
                continue
            chunk, first, heading = [], 1, ""
            lines = open(os.path.join(root, fn), encoding="utf-8").read().splitlines() + [""]
            for no, line in enumerate(lines, 1):
                # Each decision-table row is its own chunk; prose is grouped up to CHUNK_CHARS at blank lines.
                size = sum(map(len, chunk))
                if line.startswith(("| 20", "#")) or (not line.strip() and size > 200) or size > CHUNK_CHARS or no == len(lines):
                    if chunk:
                        text = "\n".join(chunk)
                        out.append((f"{rel}:L{first}", f"{fn} {heading}\n{text[:2000]}", f"{rel}:L{first}", note_seeds(text, by_label), "note"))
                    chunk, first = [], no
                    if line.startswith("#"):
                        heading = line.lstrip("# ")
                if line.strip():
                    chunk.append(line)
    summaries = read_summaries(name)
    for ms in communities(g).values():
        found = summaries.get(member_hash(ms))
        if not found:
            continue
        c = ms[0].get("community_name") or found["name"]
        top = sorted(ms, key=lambda n: -degree[n["id"]])
        code = [n["id"] for n in top if n.get("file_type") == "code"][:3]
        labels = ", ".join(short(n) for n in top[:10])
        out.append((f"area:{c}", f"{c}. {found['summary']} {labels}", f"area:{c}", code, "area"))
    return out


def read_summaries(name):
    try:
        return json.load(open(f"{MAPS}/{name}/graphrag/summaries.json"))
    except OSError:
        return {}


def note_seeds(text, by_label):
    seeds = []
    for ref in re.findall(r"`([^`\s]+)`", text):
        path, _, name = ref.rpartition("::")
        hits = [n for n in by_label.get(name.removesuffix("()"), [])
                if n.get("file_type") == "code" and (not path or n.get("source_file") == path)]
        if len(hits) == 1 and hits[0]["id"] not in seeds:
            seeds.append(hits[0]["id"])
    return seeds


def index(name, repo=None):
    g = json.load(open(f"{MAPS}/{name}/graphify-out/graph.json"))
    its = items(name, g)
    out_dir = f"{MAPS}/{name}/graphrag"
    os.makedirs(out_dir, exist_ok=True)
    keys = [hashlib.sha1(t.encode()).hexdigest() for _, t, _, _, _ in its]
    old = {}
    if os.path.exists(f"{out_dir}/vectors.npz"):
        z = np.load(f"{out_dir}/vectors.npz")
        if same_model(z):
            old = dict(zip(z["keys"], z["vectors"]))
        else:
            print(f"{name}: indexed with another embedding model; embedding everything again")
    new = [i for i, k in enumerate(keys) if k not in old]
    vecs = embed(load_model(), [its[i][1] for i in new]) if new else np.zeros((0, EMBED_DIM), np.float32)
    old.update({keys[i]: v for i, v in zip(new, vecs)})
    np.savez(f"{out_dir}/vectors.npz", keys=np.array(keys), model=np.array(MODEL_ID),
             vectors=np.array([old[k] for k in keys], dtype=np.float32).reshape(len(keys), EMBED_DIM))
    by_name = {ms[0].get("community_name"): read_summaries(name).get(member_hash(ms), {}).get("summary", "")
               for ms in communities(g).values()}
    json.dump([[w, s, preview(w, t, k, by_name), t, k] for _, t, w, s, k in its], open(f"{out_dir}/items.json", "w"))
    if repo:
        open(f"{out_dir}/repo.txt", "w").write(os.path.realpath(repo))
    print(f"{name}: {len(its)} items, {len(new)} embedded, {len(its) - len(new)} reused")


def preview(where, text, kind, by_name):
    if kind == "area":
        return by_name[where[5:]]
    return text.split("\n", 1)[-1][:120].replace("\n", " ") if kind in ("note", "page") else ""


def map_for_cwd(cwd=None):
    here = os.path.realpath(cwd or os.getcwd())
    for name in sorted(os.listdir(MAPS) if os.path.isdir(MAPS) else []):
        try:
            repo = open(f"{MAPS}/{name}/graphrag/repo.txt").read().strip()
        except OSError:
            continue
        if here == repo or here.startswith(repo + os.sep):
            return name
    sys.exit("graphrag: no map for this folder; use CodeGraph or grep instead")


def rerank_hint(name):
    """The exact command to run when the hits look off; first in the hook output so a size cut never drops it."""
    return (f'If these hits look off, reorder them with the cross-encoder (about 1.5 s): '
            f'uv run -q --script "{os.path.abspath(__file__)}" ask {name} "<the question>" --rerank')


def prompt_hook():
    """UserPromptSubmit hook: in a mapped repo, put the search result for the prompt in front of Claude.
    Silent (exit 0, no output) outside mapped repos, for slash commands and for prompts under 4 words."""
    try:
        event = json.load(sys.stdin)
        prompt = event.get("prompt", "").strip()
        if prompt.startswith("/") or len(prompt.split()) < 4:
            return
        name = map_for_cwd(event.get("cwd"))
    except (ValueError, SystemExit):
        return
    print(f'<graphrag_context note="Meaning search over the Graphify map for this prompt. Read or CodeGraph these '
          f'symbols before any broad grep; ignore if off-topic. Lines are from the last map rebuild.">')
    print(rerank_hint(name))
    ask(name, prompt[:500])
    print("</graphrag_context>")


def neighbours(g):
    nodes = {n["id"]: n for n in g["nodes"]}
    near = {}
    for e in g.get("links") or g["edges"]:
        rel = e.get("relation")
        if rel not in LINKS:
            continue
        a, b = nodes.get(e["source"]), nodes.get(e["target"])
        if not a or not b:
            continue
        if rel == "references":
            note, code = (a, b) if str(a.get("source_file", "")).startswith("_notes/") else (b, a)
            near.setdefault(code["id"], {}).setdefault("notes", []).append(
                f"{note['source_file'].split('/')[-1]}:{e.get('source_location', '')}")
        else:
            near.setdefault(a["id"], {}).setdefault("calls", []).append(short(b))
            near.setdefault(b["id"], {}).setdefault("called by", []).append(short(a))
    return nodes, near


def short(n):
    return n.get("label", "").lstrip(".").removesuffix("()")


def keyword_scores(question, texts, k1=1.2, b=0.75):
    """BM25 over the same items, so exact words in the question still count."""
    tok = lambda t: re.findall(r"[a-z0-9]+", words(t))
    docs = [tok(t) for t in texts]
    q = set(tok(question)) - STOP
    lens = np.array([len(d) for d in docs], dtype=np.float32)
    out = np.zeros(len(docs), dtype=np.float32)
    for term in q:
        tf = np.array([d.count(term) for d in docs], dtype=np.float32)
        df = np.count_nonzero(tf)
        if df:
            idf = np.log(1 + (len(docs) - df + 0.5) / (df + 0.5))
            out += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * lens / lens.mean()))
    return out


def fused(*score_lists, k=60):
    """Reciprocal rank fusion: an item near the top of either ranking rises."""
    total = np.zeros(len(score_lists[0]), dtype=np.float32)
    for s in score_lists:
        ranks = np.empty(len(s), dtype=np.float32)
        ranks[np.argsort(-s)] = np.arange(len(s))
        total += 1 / (k + ranks)
    return total


def same_model(z):
    """True when a loaded vectors.npz was made by the embedding model in use."""
    return "model" in z.files and str(z["model"]) == MODEL_ID


def load_index(name):
    out_dir = f"{MAPS}/{name}/graphrag"
    z = np.load(f"{out_dir}/vectors.npz")
    if not same_model(z):
        sys.exit(f"graphrag: map {name} was indexed with another embedding model; run `build-maps.py --force` once to embed it again")
    return z["vectors"], json.load(open(f"{out_dir}/items.json"))


def rank(meaning, question, meta, kinds):
    """The items of these kinds, best first, with their fused scores."""
    idx = np.array([i for i, m in enumerate(meta) if m[4] in kinds], dtype=int)
    scores = fused(meaning[idx], keyword_scores(question, [meta[i][3] for i in idx]))
    order = np.argsort(-scores)
    return idx[order], scores[order]


def ask(name, question, k_code=5, k_notes=3, rerank=False):
    vectors, meta = load_index(name)
    qvec = embed(load_model(), [QUERY_PREFIX + question])[0]
    meaning = vectors @ qvec
    # Code and notes are ranked apart: prose notes otherwise outscore code on everyday wording.
    order, _ = rank(meaning, question, meta, ("code", "note", "page"))
    by_kind = lambda kind: [i for i in order if meta[i][4] == kind]
    code_all, note_all = by_kind("code"), by_kind("note")
    if rerank:  # pages and areas keep the meaning order: only code and notes are long enough lists to gain
        reranker = load_reranker()
        code_all, note_all = (reranked(reranker, question, hits, meta) for hits in (code_all, note_all))
    code_hits, note_hits, page_hits = code_all[:k_code], note_all[:k_notes], by_kind("page")[:3]
    nodes, near = neighbours(json.load(open(f"{MAPS}/{name}/graphify-out/graph.json")))
    seeds = []  # code hits first, then code that the closest notes and pages name
    for i in code_hits + note_hits + page_hits:
        seeds += [s for s in meta[i][1] if s not in seeds]
    print(f"Code closest to the question (map {name}; score, file:line, symbol, graph neighbours):")
    for nid in seeds[:k_code + 3 + len(page_hits)]:
        n = nodes.get(nid)
        if not n:
            continue
        i = next((j for j in code_hits if meta[j][1] == [nid]), None)
        score = f"{meaning[i]:.2f}" if i is not None else "note"
        parts = [f"{key}: {', '.join(dict.fromkeys(v[:4]))}" for key, v in near.get(nid, {}).items()]
        print(f"  {score} {n['source_file']}:{n.get('source_location') or ''} {short(n)}" + (f"  [{'; '.join(parts)}]" if parts else ""))
    print("Notes closest to the question:")
    for i in note_hits:
        print(f"  {meaning[i]:.2f} {meta[i][0]}  {meta[i][2]}")
    if page_hits:
        print("Pages closest to the question:")
        for i in page_hits:
            print(f"  {meaning[i]:.2f} {meta[i][0]}  {meta[i][2][:100]}")
    areas, _ = rank(meaning, question, meta, ("area",))
    if len(areas):
        print("Areas closest:")
        print(f"  {meta[areas[0]][0][5:]}: {meta[areas[0]][2][:300]}")


def ask_claude(prompt, count=0):
    """One `claude -p` call; returns (reply text, cost in dollars). Names and paths only go in the prompt."""
    run = subprocess.run([__import__("shutil").which("claude") or "claude", "-p", "--model", "haiku", "--output-format", "json"], input=prompt, text=True,
                         capture_output=True, cwd=MAPS, timeout=300, check=True)
    reply = json.loads(run.stdout)
    return reply["result"], reply.get("total_cost_usd", 0)


def ask_local(prompt, count):
    """One chat completion from the local model at $GRAPHRAG_LLM_URL; room in the answer for `count` communities."""
    body = json.dumps({"model": "local", "temperature": 0.2, "max_tokens": 200 * count + 200,
                       "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(os.environ["GRAPHRAG_LLM_URL"].rstrip("/") + "/v1/chat/completions", data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)["choices"][0]["message"]["content"], 0


def parse_reply(text):
    """{community id: {name, summary}} from a reply that may wrap the JSON in a fenced block or a sentence."""
    found = json.loads(text[text.index("{"):text.rindex("}") + 1])
    clean = lambda t: re.sub(r"\s+", " ", t).strip()
    return {k: {"name": clean(v["name"])[:60], "summary": clean(v["summary"])} for k, v in found.items()
            if isinstance(v, dict) and isinstance(v.get("name"), str) and isinstance(v.get("summary"), str)
            and clean(v["name"]) and clean(v["summary"])}


def source_lines(corpus, n, files):
    """Up to 2 non-blank source lines at a code node's location; [] when unreadable."""
    src, loc = n.get("source_file") or "", n.get("source_location") or ""
    if n.get("file_type") != "code" or not corpus or not src or not re.fullmatch(r"L\d+", loc):
        return []
    if src not in files:
        try:
            files[src] = open(os.path.join(corpus, src), encoding="utf-8", errors="replace").read().splitlines()
        except OSError:
            files[src] = None
    if files[src] is None:
        return []
    return [l.strip()[:120] for l in files[src][max(int(loc[1:]) - 1, 0):] if l.strip()][:2]


def summarise_graph(g, cached, call, batch=BATCH, corpus=None):
    """(summaries by member hash, community names by id, model calls, cost, stats).
    A community whose members are unchanged keeps its cached name and summary. A failed or short batch is
    retried once as two halves; a summary still unclear gets one more try with source lines (corpus folder)."""
    degree, groups, todo, out, names = degrees(g), communities(g), {}, {}, {}
    for cid, ms in groups.items():
        top = sorted(ms, key=lambda n: -degree[n["id"]])
        names[cid] = ms[0].get("community_name") or f"{short(top[0])} group"  # the name for a failed or single-node one
        digest = member_hash(ms)
        if len(ms) < SMALL:
            continue
        if digest in cached:
            out[digest] = cached[digest]
        else:
            todo[cid] = (digest, top[:MEMBERS])
    total = {"calls": 0, "cost": 0}
    files = {}

    def ask(part, members, label):
        """{id: {name, summary}} for the ids in part; {} when the call or its reply fails."""
        prompt = ("Below are parts of a software project, each with an id and its members (label, kind, file).\n"
                  "For each part write a title of 2-5 words (a noun phrase, such as \"Contact form API\") and 2-3 plain sentences "
                  "on what that part of the project does, using only the names given. Start the sentences with a verb (\"Builds...\", \"Tests...\"), never \"This part\", "
                  "and name two or three of its members. If the names do not say, write \"" + UNCLEAR + ".\"\n"
                  "Reply with only a JSON object mapping each id to {\"name\": title, \"summary\": sentences}.\n")
        for cid in part:
            prompt += f"\n## {cid}\n" + "".join(members(n) for n in todo[cid][1])
        try:
            total["calls"] += 1
            text, spent = call(prompt, len(part))
            total["cost"] += spent
            return parse_reply(text)
        except (OSError, ValueError, KeyError, IndexError, TypeError, subprocess.SubprocessError) as e:
            print(f"warning: {label} failed ({type(e).__name__}); those communities keep their old names")
            return {}

    plain = lambda n: f"- {short(n)} ({n.get('file_type', '')}, {n.get('source_file', '')})\n"
    ids = list(todo)
    for b in range(0, len(ids), batch):
        part = ids[b:b + batch]
        found = ask(part, plain, f"naming batch {b // batch + 1}")
        missing = [c for c in part if c not in found]
        if missing:
            mid = (len(missing) + 1) // 2
            for half in ([missing] if len(missing) == 1 else [missing[:mid], missing[mid:]]):
                found.update(ask(half, plain, "naming retry"))
        for cid in part:
            if cid in found:
                out[todo[cid][0]] = found[cid]

    def detailed(n):
        extra = "".join(f"    {l}\n" for l in source_lines(corpus, n, files))
        return f"- {short(n)} ({n.get('file_type', '')}, {n.get('source_file', '')}:{n.get('source_location', '')})\n{extra}"

    # One more call for each summary that is still unclear, with source lines for its top members.
    again = {cid: (member_hash(ms), sorted(ms, key=lambda n: -degree[n["id"]])[:8]) for cid, ms in groups.items()
             if len(ms) >= SMALL and UNCLEAR in out.get(member_hash(ms), {}).get("summary", "")
             and not out[member_hash(ms)].get("retried")}
    todo.update(again)
    ids = list(again)
    for b in range(0, len(ids), batch):
        part = ids[b:b + batch]
        found = ask(part, detailed, f"unclear retry {b // batch + 1}")
        for cid in part:
            if cid in found:
                out[again[cid][0]] = {**found[cid], "retried": True}
    # Names must be unique: they become folder names.
    used, stats = set(), {"unnamed": 0, "unclear": 0}
    for cid, ms in groups.items():
        if len(ms) >= SMALL:
            if member_hash(ms) in out:
                names[cid] = out[member_hash(ms)]["name"]
                stats["unclear"] += UNCLEAR in out[member_hash(ms)]["summary"]
            else:
                stats["unnamed"] += 1
        base, k = names[cid], 1
        while names[cid].lower() in used:
            k += 1
            names[cid] = f"{base} {k}"
        used.add(names[cid].lower())
    return out, names, total["calls"], total["cost"], stats


def health(g, summaries):
    """What is still wrong with a map: isolated nodes, communities without a good name, notes with no link to code."""
    nodes, degree = {n["id"]: n for n in g["nodes"]}, degrees(g)
    edges = g.get("links") or g.get("edges") or []
    isolated = [n for n in g["nodes"] if not degree[n["id"]]]
    note = lambda n: str(n.get("source_file") or "").startswith("_notes/")
    linked = set()
    for e in edges:
        a, b = nodes.get(e["source"]), nodes.get(e["target"])
        if a and b:
            linked.update(x["source_file"] for x, y in ((a, b), (b, a)) if note(x) and y.get("file_type") == "code")
    notes = sorted({n["source_file"] for n in g["nodes"] if note(n)} - linked)
    unnamed = unclear = fixable = 0
    for ms in communities(g).values():
        if len(ms) < SMALL:
            continue
        found = summaries.get(member_hash(ms))
        if not found:
            unnamed += 1
        elif UNCLEAR in found["summary"]:
            unclear += 1
            fixable += not found.get("retried")
    return {"nodes": len(g["nodes"]), "edges": len(edges), "isolated": len(isolated),
            "isolated_list": [{"label": short(n), "file": n.get("source_file", "")} for n in isolated[:20]],
            "communities": len(communities(g)), "unnamed": unnamed, "unclear": unclear, "fixable": unnamed + fixable,
            "unlinked_notes": len(notes), "unlinked_list": notes[:20],
            "ambiguous_edges": sum(e.get("confidence") == "AMBIGUOUS" for e in edges)}


def doctor(name):
    g = json.load(open(f"{MAPS}/{name}/graphify-out/graph.json"))
    h = health(g, read_summaries(name))
    os.makedirs(f"{MAPS}/{name}/graphrag", exist_ok=True)
    write_json(f"{MAPS}/{name}/graphrag/health.json", h, indent=1)
    print(f"doctor {name}: {h['nodes']} nodes, {h['edges']} edges, {h['isolated']} isolated, {h['communities']} communities, "
          f"{h['unnamed']} unnamed, {h['unclear']} unclear, {h['fixable']} fixable, {h['unlinked_notes']} notes not linked to code")


def brief_text(name, g, summaries, built):
    """The map card: areas by size, then the busiest code symbols. Hubs are kept; areas are cut to fit BRIEF_BYTES."""
    h, degree = health(g, summaries), degrees(g)
    hubs = sorted((n for n in g["nodes"] if n.get("file_type") == "code"), key=lambda n: -degree[n["id"]])[:8]
    tail = "\n## Hubs\n" + "".join(f"- {short(n)} — {n.get('source_file')}:{n.get('source_location')} ({degree[n['id']]} links)\n"
                                   for n in hubs)
    head = (f"# {name} — map card\n\nRebuilt {built}. {h['nodes']} nodes, {h['edges']} edges, {h['communities']} communities, "
            f"{h['isolated']} isolated, {h['unnamed']} unnamed, {h['unclear']} unclear, {h['unlinked_notes']} notes not linked to code.\n"
            "\n## Areas\n")
    lines = []
    for ms in sorted(communities(g).values(), key=len, reverse=True):
        top = sorted(ms, key=lambda n: -degree[n["id"]])
        found = summaries.get(member_hash(ms), {})
        files = list(dict.fromkeys(n["source_file"] for n in top if n.get("source_file")))[:3]
        lines.append(f"- **{ms[0].get('community_name') or found.get('name') or short(top[0])}** ({len(ms)})"
                     + (f" — {found['summary']}" if found else "") + (f" Files: {', '.join(files)}" if files else "") + "\n")
    room = BRIEF_BYTES - len((head + tail).encode()) - 80  # 80: the "more areas" line
    shown = 0
    for line in lines:
        room -= len(line.encode())
        if room < 0:
            break
        shown += 1
    more = f'- … {len(lines) - shown} more areas: graphrag "<question>"\n' if shown < len(lines) else ""
    return head + "".join(lines[:shown]) + more + tail


def brief(name=None):
    name = name or map_for_cwd()
    graph_path = f"{MAPS}/{name}/graphify-out/graph.json"
    built = datetime.date.fromtimestamp(os.path.getmtime(graph_path)).isoformat()
    text = brief_text(name, json.load(open(graph_path)), read_summaries(name), built)
    open(f"{MAPS}/{name}/graph-brief.md", "w", encoding="utf-8").write(text)
    print(text, end="")


def session_hook():
    """SessionStart hook: in a mapped repo, print the map card for Claude to start from. Silent elsewhere; exits 0."""
    try:
        name = map_for_cwd(json.load(sys.stdin).get("cwd"))
        text = open(f"{MAPS}/{name}/graph-brief.md", encoding="utf-8").read()
    except (Exception, SystemExit):
        return
    print('<graph_brief note="Map card of this repo from the Graphify map: areas and hub files. '
          'Start from these instead of exploring the tree.">')
    print(text.rstrip("\n"))
    print("</graph_brief>")


def write_json(path, data, **kw):
    json.dump(data, open(path + ".tmp", "w", encoding="utf-8"), ensure_ascii=False, **kw)
    os.replace(path + ".tmp", path)


def summarise(name):
    graph_path = f"{MAPS}/{name}/graphify-out/graph.json"
    g = json.load(open(graph_path))
    out_dir = f"{MAPS}/{name}/graphrag"
    os.makedirs(out_dir, exist_ok=True)
    local = bool(os.environ.get("GRAPHRAG_LLM_URL"))
    out, names, calls, cost, stats = summarise_graph(g, read_summaries(name), ask_local if local else ask_claude,
                                                     LOCAL_BATCH if local else BATCH, f"{MAPS}/_corpus/{name}")
    write_json(f"{out_dir}/summaries.json", out, indent=1)
    for n in g["nodes"]:
        n["community_name"] = names[str(n.get("community"))]
    write_json(graph_path, g, separators=(",", ":"))
    write_json(f"{MAPS}/{name}/graphify-out/.graphify_labels.json", names, indent=1)
    if cost:
        print(f"{name}: cost ${cost:.4f}")
    if stats["unnamed"] or stats["unclear"]:
        print(f"{name}: {stats['unnamed']} communities unnamed, {stats['unclear']} summaries still unclear")
    print(f"summarise {name}: {len(names)} communities, {len(out)} named by the model, {calls} model calls")


def selftest():
    title, text = page_text("<html><head><title>Cart  page</title><style>p{x:y}</style></head>"
                            "<body><script>var a=1;</script><p>Your <b>cart</b></p><p>is empty</p></body></html>")
    assert (title, text) == ("Cart page", "Your cart is empty"), (title, text)
    nodes = [{"id": f"a{i}", "label": f"f{i}", "community": 0, "community_name": "Old"} for i in range(3)]
    nodes += [{"id": "b0", "label": "g", "community": 1, "community_name": "Tiny"}]
    g = {"nodes": nodes, "links": []}
    calls = []

    def mock(prompt, count):
        calls.append(prompt)
        return 'Here you go:\n```json\n{"0": {"name": "Alpha Things", "summary": "Does alpha things."}}\n```', 0.01

    first, names, n, _, stats = summarise_graph(g, {}, mock)
    assert n == 1 and names == {"0": "Alpha Things", "1": "Tiny"} and "Tiny" not in calls[0], (n, names)
    assert stats == {"unnamed": 0, "unclear": 0}, stats
    again, _, n, _, _ = summarise_graph(g, first, mock)
    assert n == 0 and again == first, "unchanged community must not call the model"
    g["nodes"].append({"id": "a3", "label": "f3", "community": 0})
    changed, _, n, _, _ = summarise_graph(g, first, mock)
    assert n == 1 and set(changed) != set(first), "changed members must be summarised again"
    kept, names, n, _, stats = summarise_graph(g, first, lambda p, c: ("not json", 0))
    assert not kept and names["0"] == "Old" and stats["unnamed"] == 1, "a failed batch keeps the old name"
    # Two members are named by the model; one of three ids missing from a reply is retried in halves.
    g2 = {"nodes": [{"id": f"{c}{i}", "label": f"{c}{i}", "community": int(c)} for c in "012" for i in range(2)], "links": []}
    reply = lambda ids: (json.dumps({i: {"name": f"N{i}", "summary": f"Does {i}."} for i in ids}), 0)
    seen = []

    def flaky(prompt, count):
        seen.append(count)
        if len(seen) == 1:
            raise OSError("down")
        return reply(re.findall(r"^## (\d)$", prompt, re.M))

    got, names, n, _, stats = summarise_graph(g2, {}, flaky)
    assert seen == [3, 2, 1] and len(got) == 3 and stats == {"unnamed": 0, "unclear": 0}, (seen, stats)
    # An unclear summary gets one more call with source lines, stored as retried, and is not retried again.
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        open(f"{tmp}/x.py", "w").write("def f():\n\n    return 1\n")
        g3 = {"nodes": [{"id": "x1", "label": "f()", "community": 0, "file_type": "code", "source_file": "x.py",
                         "source_location": "L1"}, {"id": "x2", "label": "h", "community": 0}], "links": []}
        prompts = []

        def vague(prompt, count):
            prompts.append(prompt)
            return json.dumps({"0": {"name": "Vague", "summary": UNCLEAR + "." if len(prompts) == 1 else UNCLEAR + " still."}}), 0

        done, _, n, _, stats = summarise_graph(g3, {}, vague, corpus=tmp)
        assert n == 2 and "    def f():" in prompts[1] and "    return 1" in prompts[1] and "x.py:L1" in prompts[1], prompts
        assert "def f()" not in prompts[0] and next(iter(done.values()))["retried"] and stats["unclear"] == 1, (done, stats)
        _, _, n, _, _ = summarise_graph(g3, done, vague, corpus=tmp)
        assert n == 0, "a summary is retried at most once"
    # health: node e0 is isolated; note n1 has no edge to code; one edge is ambiguous.
    hg = {"nodes": [{"id": "c1", "label": "a()", "file_type": "code", "source_file": "a.py", "community": 0},
                    {"id": "c2", "label": "b()", "file_type": "code", "source_file": "a.py", "community": 0},
                    {"id": "n1", "label": "N", "file_type": "document", "source_file": "_notes/x/n1.md", "community": 1},
                    {"id": "n2", "label": "M", "file_type": "document", "source_file": "_notes/x/n2.md", "community": 1},
                    {"id": "e0", "label": "lone", "file_type": "code", "source_file": "b.py", "community": 2},
                    {"id": "n3", "label": "K", "file_type": "document", "source_file": "_notes/x/n1.md", "community": 1}],
          "links": [{"source": "c1", "target": "c2", "confidence": "AMBIGUOUS"},
                    {"source": "n2", "target": "c1", "confidence": "EXTRACTED"},
                    {"source": "n1", "target": "n3", "confidence": "EXTRACTED"}]}
    h = health(hg, {member_hash([hg["nodes"][0], hg["nodes"][1]]): {"name": "A", "summary": UNCLEAR + "."}})
    assert (h["isolated"], h["unlinked_list"], h["ambiguous_edges"], h["communities"]) == (1, ["_notes/x/n1.md"], 1, 3), h
    assert (h["unnamed"], h["unclear"], h["fixable"], h["isolated_list"]) == (1, 1, 2, [{"label": "lone", "file": "b.py"}]), h

    class Stub(BaseHTTPRequestHandler):
        def do_POST(self):
            req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert self.path == "/v1/chat/completions" and req["temperature"] == 0.2 and req["max_tokens"] >= 400
            body = json.dumps({"choices": [{"message": {"content": '{"0": {"name": "N", "summary": "S."}}'}}]}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Stub)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ["GRAPHRAG_LLM_URL"] = f"http://127.0.0.1:{server.server_port}/"
    try:
        reply, _ = ask_local("p", 1)
        assert parse_reply(reply) == {"0": {"name": "N", "summary": "S."}}, reply
    finally:
        server.shutdown()
        del os.environ["GRAPHRAG_LLM_URL"]
    # The rerank blend: one strong cross-encoder pick climbs, a flat score keeps the original order.
    assert blend(np.zeros(20, dtype=np.float32))[:3] == [0, 1, 2], "equal rerank scores keep the order the items came in"
    strong = np.zeros(20, dtype=np.float32)
    strong[7] = 9.0
    order = blend(strong)
    assert order.index(7) < 7 and order[0] == 0, order  # a lone cross-encoder pick climbs, but the old top hit stays first
    hint = rerank_hint("mymap")
    assert hint.endswith('ask mymap "<the question>" --rerank') and os.path.isabs(hint.split('"')[1]) and "graphrag.py" in hint, hint
    # Pinned files: a wrong hash refuses to load; a float32 .safetensors file reads back; vectors know their model.
    with tempfile.TemporaryDirectory() as tmp:
        open(f"{tmp}/a.bin", "wb").write(b"abc")
        verified(tmp, {"a.bin": hashlib.sha256(b"abc").hexdigest()})
        for bad in ({"a.bin": "0" * 64}, {"missing.bin": "0" * 64}):
            try:
                verified(tmp, bad)
            except SystemExit:
                continue
            raise AssertionError("a wrong or missing pinned file must stop the load")
        head = json.dumps({"w": {"dtype": "F32", "shape": [2, 2], "data_offsets": [0, 16]}}).encode()
        open(f"{tmp}/t.safetensors", "wb").write(len(head).to_bytes(8, "little") + head + np.arange(4, dtype=np.float32).tobytes())
        assert read_safetensors(f"{tmp}/t.safetensors")["w"].tolist() == [[0, 1], [2, 3]]
        np.savez(f"{tmp}/v.npz", keys=np.array(["k"]), vectors=np.zeros((1, 2), np.float32))
        assert not same_model(np.load(f"{tmp}/v.npz")), "vectors with no model id must be embedded again"
        np.savez(f"{tmp}/v.npz", keys=np.array(["k"]), model=np.array(MODEL_ID), vectors=np.zeros((1, 2), np.float32))
        assert same_model(np.load(f"{tmp}/v.npz"))
    print("selftest ok")


if __name__ == "__main__":
    if not MAPS and sys.argv[1:2] in (["hook"], ["session"]):
        sys.exit(0)  # hooks stay silent until the config exists
    if not MAPS and sys.argv[1:] != ["selftest"]:
        sys.exit(NO_CONFIG)
    rerank = "--rerank" in sys.argv
    sys.argv = [a for a in sys.argv if a != "--rerank"]
    if rerank and sys.argv[1:2] != ["ask"]:
        sys.exit("graphrag: --rerank only goes with ask")
    if len(sys.argv) in (3, 4) and sys.argv[1] == "index":
        index(*sys.argv[2:])
    elif len(sys.argv) == 4 and sys.argv[1] == "ask":
        ask(sys.argv[2], sys.argv[3], rerank=rerank)
    elif len(sys.argv) == 3 and sys.argv[1] == "ask":
        ask(map_for_cwd(), sys.argv[2], rerank=rerank)
    elif len(sys.argv) == 3 and sys.argv[1] == "summarise":
        summarise(sys.argv[2])
    elif sys.argv[1:] == ["selftest"]:
        selftest()
    elif sys.argv[1:] == ["hook"]:
        prompt_hook()
    elif len(sys.argv) == 3 and sys.argv[1] == "doctor":
        doctor(sys.argv[2])
    elif len(sys.argv) in (2, 3) and sys.argv[1] == "brief":
        brief(*sys.argv[2:])
    elif sys.argv[1:] == ["session"]:
        session_hook()
    else:
        sys.exit(__doc__)
