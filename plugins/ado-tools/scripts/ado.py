#!/usr/bin/env python3
# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
"""Azure DevOps helper for the ado-tools skills. Standard library only; the token is read from the environment and never printed or saved.

    ado.py configure --org ORG [--project PROJECT]    save the organisation and project (no secrets) so later calls need no flags
    ado.py verify                                     check the token, work-item access and checklist storage
    ado.py get ID [--description]                     title, state, time fields; with --description the raw description HTML
    ado.py log-hours ID HOURS [--remaining-to N] [--note TEXT] [--apply]
                                                      add HOURS to Completed Work and take them off Remaining Work
    ado.py checklist ID                               list the Checklist items of a work item
    ado.py checklist-add ID TEXT [--optional] [--apply]
    ado.py set-description ID --file FILE [--apply]   replace the Description field with the HTML in FILE
    ado.py selftest                                   offline check against a local mock server

Every write is a dry run until --apply is given. HOURS accepts 1.5, 1.5h, 90m or 1h30m (a bare number is hours).
Token: environment variable ADO_PAT (or AZURE_DEVOPS_EXT_PAT, the one the Azure CLI reads).
Organisation and project: --org / --project, else ADO_ORG / ADO_PROJECT, else the file saved by `configure`.
"""
import argparse, base64, contextlib, html, io, json, os, re, sys, threading, time, urllib.error, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

API = "7.1"
CHECKLIST = ("mohitbagra", "workitem-checklist")  # the marketplace extension the checklist skill talks to
DONE, LEFT = "Microsoft.VSTS.Scheduling.CompletedWork", "Microsoft.VSTS.Scheduling.RemainingWork"


def die(msg):
    print(f"ado.py: {msg}", file=sys.stderr)
    sys.exit(1)


def config_file():
    base = os.environ.get("APPDATA") if os.name == "nt" else os.path.join(os.path.expanduser("~"), ".config")
    return Path(base or Path.home()) / "ado-tools" / "config.json"


def saved():
    try:
        return json.loads(config_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def where(a):
    org = a.org or os.environ.get("ADO_ORG") or saved().get("org")
    if not org:
        die("no organisation: pass --org ORG, set ADO_ORG, or run `ado.py configure --org ORG` once")
    return org


def token():
    t = os.environ.get("ADO_PAT") or os.environ.get("AZURE_DEVOPS_EXT_PAT")
    if not t:
        die("no token: set the ADO_PAT environment variable (see the setup-ado-connection skill); never paste it into a chat or a note")
    return t


def url(org, path, ext=False):
    test = os.environ.get("ADO_TOOLS_TEST_BASE")  # the selftest points both hosts at a local mock
    return f"{test}/{org}{path}" if test else f"https://{'extmgmt.dev.azure.com' if ext else 'dev.azure.com'}/{org}{path}"


def call(method, target, body=None, content_type="application/json"):
    """(status, parsed JSON or None). Azure DevOps answers a bad token with a sign-in page, so HTML counts as no JSON."""
    auth = base64.b64encode(f":{token()}".encode()).decode()
    req = urllib.request.Request(target, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": f"Basic {auth}", "Accept": "application/json", "Content-Type": content_type})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            status, raw = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    except urllib.error.URLError as e:
        die(f"cannot reach {urllib.request.urlparse(target).netloc}: {e.reason}")
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, None


def need(status, data, what):
    """Stop with a plain reason unless the call worked."""
    if status in (401, 403, 203) or (status == 200 and data is None):
        die(f"{what}: the token was rejected or lacks the scope it needs (HTTP {status}). Check it has not expired and has the scopes the setup-ado-connection skill lists")
    if status == 404:
        die(f"{what}: not found (HTTP 404). Check the id, organisation and project")
    if status >= 400:
        die(f"{what}: HTTP {status}: {(data or {}).get('message', 'no detail from the server')}")
    return data


def parse_hours(text):
    m = re.fullmatch(r"\s*(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?\s*|\s*(\d+(?:\.\d+)?)\s*", text or "")
    if not m or not any(m.groups()):
        die(f"cannot read '{text}' as a duration: use 1.5, 1.5h, 90m or 1h30m")
    h = float(m.group(3)) if m.group(3) else float(m.group(1) or 0) + int(m.group(2) or 0) / 60
    if h <= 0:
        die("hours must be more than zero")
    return round(h, 2)


def item(org, wid):
    data = need(*call("GET", url(org, f"/_apis/wit/workitems/{wid}?api-version={API}")), f"work item {wid}")
    return data


def patch(org, wid, ops, what):
    need(*call("PATCH", url(org, f"/_apis/wit/workitems/{wid}?api-version={API}"), ops, "application/json-patch+json"), what)


def show(it):
    f = it["fields"]
    print(f"#{it['id']} {f.get('System.WorkItemType', '?')} [{f.get('System.State', '?')}] {f.get('System.Title', '')} (rev {it['rev']})")
    for label, key in (("Original estimate", "Microsoft.VSTS.Scheduling.OriginalEstimate"), ("Completed work", DONE), ("Remaining work", LEFT)):
        print(f"  {label}: {f.get(key, 'not set')}")


def cmd_configure(a):
    cfg = {**saved(), "org": a.org}
    if a.project:
        cfg["project"] = a.project
    config_file().parent.mkdir(parents=True, exist_ok=True)
    config_file().write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    print(f"saved {config_file()} (organisation and project only; the token stays in your environment)")


def cmd_verify(a):
    org, bad = where(a), 0
    steps = [("token accepted", "/_apis/connectionData?api-version=7.1-preview", False, True),
             ("work items readable", f"/_apis/wit/workitems?ids=1&errorPolicy=omit&api-version={API}", False, True),
             ("checklist storage reachable", f"/_apis/ExtensionManagement/InstalledExtensions/{CHECKLIST[0]}/{CHECKLIST[1]}/Data/Scopes/Default/Current/Collections/CheckListItems/Documents/1?api-version=6.0-preview.1", True, False)]
    for label, path, ext, required in steps:
        status, data = call("GET", url(org, path, ext))
        ok = status in (200, 404 if ext else 200) and not (status == 200 and data is None)
        print(f"{'PASS' if ok else 'FAIL' if required else 'WARN'}  {label}" + ("" if ok else f" (HTTP {status})"))
        bad += (not ok) and required
    if bad:
        die("fix the FAIL lines above (token expired, wrong organisation, or missing scope), then run verify again")
    print("Checklist WARN means the Checklist extension or the 'Extension Data (Read & write)' scope is missing; only the checklist skill needs it.")


def cmd_get(a):
    it = item(where(a), a.id)
    show(it)
    if a.description:
        print(it["fields"].get("System.Description", "(no description)"))


def cmd_log_hours(a):
    org, hours = where(a), parse_hours(a.hours)
    it = item(org, a.id)
    f = it["fields"]
    done, left = f.get(DONE, 0) or 0, f.get(LEFT)
    new_done = round(done + hours, 2)
    new_left = a.remaining_to if a.remaining_to is not None else (None if left is None else max(round(left - hours, 2), 0))
    ops = [{"op": "test", "path": "/rev", "value": it["rev"]}, {"op": "add", "path": f"/fields/{DONE}", "value": new_done}]
    if new_left is not None:
        ops.append({"op": "add", "path": f"/fields/{LEFT}", "value": new_left})
    if a.note:
        ops.append({"op": "add", "path": "/fields/System.History", "value": html.escape(f"Logged {hours} h: {a.note}")})
    show(it)
    print(f"  change: Completed work {done} -> {new_done}" + ("" if new_left is None else f"; Remaining work {left if left is not None else 'not set'} -> {new_left}"))
    if not a.apply:
        return print("dry run: nothing written. Add --apply to write it.")
    patch(org, a.id, ops, f"logging hours on work item {a.id}")
    print("written.")


def checklist_url(org, wid):
    return url(org, f"/_apis/ExtensionManagement/InstalledExtensions/{CHECKLIST[0]}/{CHECKLIST[1]}/Data/Scopes/Default/Current/Collections/CheckListItems/Documents/{wid}?api-version=6.0-preview.1", ext=True)


def checklist_doc(org, wid):
    status, data = call("GET", checklist_url(org, wid))
    if status == 404:
        return {"id": str(wid), "checklistItems": [], "__etag": -1}
    return need(status, data, f"checklist of work item {wid}")


def cmd_checklist(a):
    doc = checklist_doc(where(a), a.id)
    for n, c in enumerate(doc.get("checklistItems", []), 1):
        print(f"{n}. [{c.get('state', '?')}] {c.get('text', '')}" + ("" if c.get("required") else " (optional)"))
    if not doc.get("checklistItems"):
        print("no checklist items")


def cmd_checklist_add(a):
    org = where(a)
    doc = checklist_doc(org, a.id)
    new = {"id": str(int(time.time() * 1000)), "text": a.text, "required": not a.optional, "state": "New"}
    print(f"add to work item {a.id}: {a.text!r} ({'optional' if a.optional else 'required'}); the list has {len(doc['checklistItems'])} item(s) now")
    if not a.apply:
        return print("dry run: nothing written. Add --apply to write it.")
    doc["checklistItems"] = list(doc["checklistItems"]) + [new]
    need(*call("PUT", checklist_url(org, a.id), doc), f"writing the checklist of work item {a.id}")  # a stale __etag fails the PUT; run again
    print("written.")


def cmd_set_description(a):
    org = where(a)
    new = Path(a.file).read_text(encoding="utf-8")
    it = item(org, a.id)
    old = it["fields"].get("System.Description") or ""
    show(it)
    print(f"  description: {len(old)} characters now, {len(new)} in {a.file}")
    if not re.search(r"<[a-z][^>]*>", new, re.I):
        print("  WARNING: the file has no HTML tags; Markdown syntax would show literally in this field")
    if not a.apply:
        return print("dry run: nothing written. Add --apply to write it.")
    patch(org, a.id, [{"op": "test", "path": "/rev", "value": it["rev"]}, {"op": "add", "path": "/fields/System.Description", "value": new}], f"setting the description of work item {a.id}")
    print("written.")


def parser():
    p = argparse.ArgumentParser(prog="ado.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--org")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("configure"); s.add_argument("--org", dest="org"); s.add_argument("--project"); s.set_defaults(fn=cmd_configure)
    sub.add_parser("verify").set_defaults(fn=cmd_verify)
    s = sub.add_parser("get"); s.add_argument("id", type=int); s.add_argument("--description", action="store_true"); s.set_defaults(fn=cmd_get)
    s = sub.add_parser("log-hours"); s.add_argument("id", type=int); s.add_argument("hours"); s.add_argument("--remaining-to", type=float)
    s.add_argument("--note"); s.add_argument("--apply", action="store_true"); s.set_defaults(fn=cmd_log_hours)
    s = sub.add_parser("checklist"); s.add_argument("id", type=int); s.set_defaults(fn=cmd_checklist)
    s = sub.add_parser("checklist-add"); s.add_argument("id", type=int); s.add_argument("text"); s.add_argument("--optional", action="store_true")
    s.add_argument("--apply", action="store_true"); s.set_defaults(fn=cmd_checklist_add)
    s = sub.add_parser("set-description"); s.add_argument("id", type=int); s.add_argument("--file", required=True)
    s.add_argument("--apply", action="store_true"); s.set_defaults(fn=cmd_set_description)
    sub.add_parser("selftest").set_defaults(fn=lambda a: selftest())
    return p


def main(argv):
    a = parser().parse_args(argv)
    a.fn(a)


def selftest():
    """Runs every command against a local mock server; no network, no token worth anything."""
    secret, seen = "test-token-1234", {"patch": [], "put": [], "docs": 0}

    class Mock(BaseHTTPRequestHandler):
        def reply(self, code, body=None):
            data = json.dumps(body).encode() if body is not None else b""
            self.send_response(code); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(data)

        def check(self):
            assert self.headers["Authorization"] == "Basic " + base64.b64encode(f":{secret}".encode()).decode()

        def do_GET(self):
            self.check()
            if "connectionData" in self.path or "ids=1" in self.path:
                return self.reply(200, {"ok": True})
            if "/wit/workitems/42" in self.path:
                return self.reply(200, {"id": 42, "rev": 7, "fields": {"System.Title": "Demo", "System.WorkItemType": "Task", "System.State": "Active", DONE: 2, LEFT: 5}})
            if "CheckListItems/Documents/" in self.path:
                if seen["put"]:
                    return self.reply(200, seen["put"][-1])
                return self.reply(404, {"message": "none"})
            self.reply(404, {})

        def do_PATCH(self):
            self.check(); seen["patch"].append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))); self.reply(200, {"id": 42})

        def do_PUT(self):
            self.check(); seen["put"].append(json.loads(self.rfile.read(int(self.headers["Content-Length"])))); self.reply(200, seen["put"][-1])

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Mock)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ.update(ADO_TOOLS_TEST_BASE=f"http://127.0.0.1:{server.server_port}", ADO_PAT=secret, ADO_ORG="demo")
    os.environ.pop("AZURE_DEVOPS_EXT_PAT", None)
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            for text, want in (("1.5", 1.5), ("1.5h", 1.5), ("90m", 1.5), ("1h30m", 1.5), (" 2 ", 2.0)):
                assert parse_hours(text) == want, text
            main(["verify"])
            main(["log-hours", "42", "1.5"])  # dry run
            assert seen["patch"] == [], "a dry run must not write"
            main(["log-hours", "42", "1.5", "--note", "tests <ok>", "--apply"])
            ops = {o["path"]: o for o in seen["patch"][0]}
            assert ops["/rev"]["op"] == "test" and ops["/rev"]["value"] == 7, "a write must be guarded by the revision"
            assert ops["/fields/" + DONE]["value"] == 3.5 and ops["/fields/" + LEFT]["value"] == 3.5, ops
            assert "&lt;ok&gt;" in ops["/fields/System.History"]["value"], "the note is escaped for the HTML history field"
            main(["checklist-add", "42", "First", "--apply"])
            main(["checklist-add", "42", "Second", "--optional", "--apply"])
            doc = seen["put"][-1]
            assert doc["id"] == "42" and doc["__etag"] == -1 and [c["text"] for c in doc["checklistItems"]] == ["First", "Second"], doc
            assert [c["required"] for c in doc["checklistItems"]] == [True, False]
            main(["checklist", "42"])
            tmp = Path(os.environ.get("TMPDIR", "/tmp")) / "ado-selftest.html"
            tmp.write_text("<ol><li>One</li></ol>", encoding="utf-8")
            main(["set-description", "42", "--file", str(tmp), "--apply"])
            assert seen["patch"][1][1]["value"] == "<ol><li>One</li></ol>"
            tmp.unlink()
        assert secret not in out.getvalue(), "the token must never be printed"
        for bad in ("abc", "0", "-1h"):
            try:
                with contextlib.redirect_stderr(io.StringIO()):
                    parse_hours(bad)
            except SystemExit:
                continue
            raise AssertionError(f"{bad!r} must be refused")
    finally:
        server.shutdown()
    print("selftest ok")


if __name__ == "__main__":
    main(sys.argv[1:])
