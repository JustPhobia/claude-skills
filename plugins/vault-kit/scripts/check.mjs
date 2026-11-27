#!/usr/bin/env node
// vault-kit verifier. Report-only: it never writes anything.
//   node check.mjs          table of PASS / WARN / FAIL with a fix for each non-PASS
//   node check.mjs --json   the same as JSON; exit code 1 when any row is FAIL
// Also exports the helpers setup.mjs uses (loaded without running the report).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = process.env.HOME || process.env.USERPROFILE || homedir();
export const BIN = join(HOME, '.local', 'bin');
export const PREFIX = join(HOME, '.local');
export const SETTINGS = join(HOME, '.claude', 'settings.json');
export const tooling = () => JSON.parse(readFileSync(join(PLUGIN, 'tooling.json'), 'utf8'));

/** ~, %VAR% and {bin}/{prefix}/{tools} to real paths (for commands we run now). */
export function expand(s) {
  const home = HOME;
  return s
    .replaceAll('{bin}', `${home}/.local/bin`)
    .replaceAll('{prefix}', `${home}/.local`)
    .replace(/^~(?=[\\/]|$)/, HOME)
    .replace(/%([A-Z_]+)%/g, (m, v) => process.env[v] ?? m);
}

export function sh(cmd, input) {
  const r = spawnSync(cmd, {
    shell: true, encoding: 'utf8', input, timeout: 300000, cwd: HOME, // not the plugin folder: its .mcp.json would show up as a project server
    env: { ...process.env, HOME, PATH: `${BIN}${delimiter}${process.env.PATH}` },
  });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

export function configPath() {
  if (process.env.VAULT_KIT_CONFIG) return expand(process.env.VAULT_KIT_CONFIG);
  const base = process.platform === 'win32' ? process.env.APPDATA : join(HOME, '.config');
  return join(base || HOME, 'vault-kit', 'config.json');
}
export function readConfig() {
  try { return JSON.parse(readFileSync(configPath(), 'utf8')); } catch { return null; }
}

export function readSettings() {
  if (!existsSync(SETTINGS)) return { text: null, json: {} };
  const text = readFileSync(SETTINGS, 'utf8');
  return { text, json: JSON.parse(text) };
}
export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const nums = (s) => (s.match(/\d+(?:\.\d+)*/)?.[0] ?? '').split('.').map(Number);
const cmpVer = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d; } return 0; };

/** Run one check form: "cmd" | {cmd} | {path} | {glob} | {any:[...]} | {linux,darwin,win32}. */
export function runCheck(c) {
  if (typeof c === 'string') c = { cmd: c };
  if (c[process.platform]) return runCheck(c[process.platform]);
  if (c.any) { let last = { ok: false, out: '' }; for (const x of c.any) { last = runCheck(x); if (last.ok) return last; } return last; }
  if (c.path) { const p = expand(c.path); return { ok: existsSync(p), out: p }; }
  if (c.glob) {
    const p = expand(c.glob); const dir = dirname(p); const leaf = p.slice(dir.length + 1);
    const re = new RegExp(`^${leaf.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    try { const f = readdirSync(dir).find((n) => re.test(n)); return { ok: !!f, out: f ? join(dir, f) : p }; } catch { return { ok: false, out: p }; }
  }
  if (c.cmd) return sh(expand(c.cmd));
  return { ok: false, out: 'no check defined' };
}

export const installCmds = (e) => (e.install?.[process.platform] ?? e.install?.all ?? []).map((c) => (c === '@download' ? 'node scripts/setup.mjs apply install' : expand(c)));

function versionRow(e) {
  const r = runCheck(e.check);
  if (!r.ok) return { status: 'FAIL', detail: 'missing or broken', fix: e.hint ?? installCmds(e).join(' && ') };
  if (e.version === 'any' || typeof e.check !== 'string') return { status: 'PASS', detail: 'present' };
  const got = r.out.split('\n')[0].slice(0, 60);
  if (e.version.startsWith('>=')) {
    const ok = cmpVer(nums(r.out), nums(e.version)) >= 0;
    return { status: ok ? 'PASS' : 'FAIL', detail: got, fix: ok ? '' : (e.hint ?? '') };
  }
  const ok = r.out.includes(e.version);
  return { status: ok ? 'PASS' : 'WARN', detail: ok ? got : `${got} (pinned ${e.version})`, fix: ok ? '' : installCmds(e).join(' && ') };
}

/** True when `name` is an executable in a PATH folder (the PATH Claude Code starts hooks and servers with). */
export function onPath(name) {
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean).some((d) => exts.some((x) => existsSync(join(d, name + x))));
}

/** Hand-wired copies of what the plugin now provides: they would run twice. Read-only; never edited. */
export function duplicates(mcpListText) {
  const t = tooling(); const out = []; let hooks = [];
  try { hooks = Object.values(readSettings().json.hooks ?? {}).flat().flatMap((g) => g.hooks ?? []).map((h) => h.command ?? ''); } catch { /* unreadable settings: no warning */ }
  for (const e of t.entries) {
    if (e.kind === 'hook' && hooks.some((c) => new RegExp(e.duplicate).test(c))) out.push(`${SETTINGS} has its own ${e.hook.event} hook for ${e.id.slice(5)}; the plugin runs it too, so it runs twice. Remove the hand-wired one.`);
    if (e.kind === 'mcp' && new RegExp(e.duplicate, 'm').test(mcpListText)) out.push(`\`claude mcp list\` shows a user-scope \`${e.mcp.name}\` server; the plugin provides one too, so it runs twice. Remove it with: claude mcp remove ${e.mcp.name} -s user`);
  }
  return out;
}

export const PATH_FIX = process.platform === 'win32'
  ? `add ${BIN} and the npm prefix folder to PATH (Settings > System > About > Advanced system settings > Environment Variables)`
  : `add to your shell profile: export PATH="$HOME/.local/bin:$PATH"`;

function pluginRows(add, t, mcpList) {
  const pl = sh('claude plugin list').out; const i = pl.indexOf('vault-kit@');
  const enabled = i >= 0 && /Status:\s*\S*\s*enabled/.test(pl.slice(i, i + 300).split('\n\n')[0]);
  add('plugin', enabled ? 'PASS' : 'FAIL', enabled ? 'vault-kit is installed and enabled' : 'vault-kit is not installed or not enabled', enabled ? '' : '/plugin marketplace add <owner>/claude-skills, then /plugin install vault-kit@claude-skills');
  const onp = onPath('rtk');
  add('path', onp ? 'PASS' : 'WARN', onp ? `${BIN} is on PATH (hooks and servers find rtk, codegraph, context-mode)` : `rtk is not on PATH; the plugin's hooks and servers call programs by name`, onp ? '' : PATH_FIX);
  let hooks = {};
  try { hooks = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')).hooks ?? {}; } catch { /* reported below */ }
  for (const e of t.entries.filter((x) => x.kind === 'hook')) {
    const found = (hooks[e.hook.event] ?? []).flatMap((g) => g.hooks ?? []).find((h) => h.command === e.hook.command);
    const cmd = e.hook.command; const prog = cmd.split(' ')[0];
    const file = cmd.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/)?.[1];
    const problems = [];
    if (!found) problems.push('not in hooks/hooks.json');
    if (!onPath(prog)) problems.push(`${prog} not on PATH`);
    if (file && !existsSync(join(PLUGIN, file))) problems.push(`${file} missing`);
    add(e.id, problems.length ? 'FAIL' : 'PASS', problems.length ? problems.join('; ') : `${e.hook.event}: hooks.json present, \`${prog}\`${file ? ` and ${file}` : ''} resolve`, problems.length ? (problems.some((x) => x.includes('PATH')) ? PATH_FIX : 'restore hooks/hooks.json from the repo') : '');
  }
  for (const e of t.entries.filter((x) => x.kind === 'mcp')) {
    const line = mcpList.split('\n').find((l) => l.startsWith(`plugin:vault-kit:${e.mcp.name}:`));
    const note = e.note ? ` (${e.note})` : '';
    if (!line) add(e.id, 'FAIL', `plugin server not listed in \`claude mcp list\`${note}`, 'install and enable the plugin, then restart Claude Code');
    else if (/Connected/.test(line)) add(e.id, 'PASS', `plugin server Connected${note}`);
    else add(e.id, 'FAIL', line.slice(line.indexOf(' - ') + 3) + note, onPath(e.mcp.name) ? 'run the server command by hand to see its error' : PATH_FIX);
  }
  for (const w of duplicates(mcpList)) add('duplicate', 'WARN', w);
}

/** WARN-only rows for the practices the scaffold brings: a vault that chose differently still passes verify. */
function vaultPracticeRows(add, v) {
  const names = (dir) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const found = (re, depth = 3) => { const go = (d, n) => names(d).some((e) => (e.isFile() ? re.test(e.name) : n > 0 && !e.name.startsWith('.') && go(join(d, e.name), n - 1))); return go(v, depth); };
  const row = (id, ok, what, fix) => add(id, ok ? 'PASS' : 'WARN', ok ? `${what} found` : `no ${what}`, ok ? '' : fix);
  row('practice:router', ['CLAUDE.md', 'AGENTS.md'].some((f) => existsSync(join(v, f))), 'router CLAUDE.md', 'ask Claude to run the setup-vault skill on your vault');
  row('practice:lessons', found(/lessons/i), 'lessons log', 'ask Claude to run the setup-vault skill on your vault');
  row('practice:maps', found(/^(_map|_index)\.md$/i), 'folder maps (_Map.md)', 'ask Claude to run the setup-vault skill on your vault');
}

export function verify() {
  const t = tooling(); const rows = []; const add = (id, status, detail, fix = '') => rows.push({ id, status, detail, fix });
  pluginRows(add, t, sh('claude mcp list').out);
  for (const e of t.entries) {
    if (e.kind === 'mcp' || e.kind === 'hook') continue;
    if (e.kind === 'model') {
      const dir = expand(e.download.dir);
      const bad = e.download.files.filter((f) => !existsSync(join(dir, f.name)) || sha256(join(dir, f.name)) !== f.sha256).map((f) => f.name);
      add(e.id, bad.length ? 'FAIL' : 'PASS', bad.length ? `missing or wrong sha256: ${bad.join(', ')}` : 'model.onnx and tokenizer.json sha256 match', bad.length ? 'node scripts/setup.mjs apply install' : '');
    } else {
      const r = versionRow(e);
      add(e.id, r.status, r.detail, r.fix);
    }
  }
  // Live checks.
  const rtk = sh(`"${join(BIN, 'rtk')}" hook claude`, '{"tool_name":"Bash","tool_input":{"command":"git status"}}');
  const rewritten = /rtk git status/.test(rtk.out);
  add('rtk-rewrite', rewritten ? 'PASS' : 'FAIL', rewritten ? '`git status` becomes `rtk git status`' : `hook output: ${rtk.out.slice(0, 80) || 'none'}`, rewritten ? '' : 'install rtk 1.2.1 (rtk-oss) with: node scripts/setup.mjs apply install');
  const g = t.entries.find((e) => e.id === 'graphify').skill; const gp = expand(g.path);
  if (!existsSync(gp)) add('graphify-skill', 'FAIL', `${gp} missing (graphify writes it on first run)`, 'graphify --version, then node scripts/setup.mjs apply install');
  else {
    const head = readFileSync(gp, 'utf8').split(/^---\s*$/m)[1] ?? '';
    const ok = head.split('\n').some((l) => l.trim() === g.line);
    add('graphify-skill', ok ? 'PASS' : 'FAIL', ok ? `has ${g.line}` : `${g.line} missing (graphify drops it on first run)`, ok ? '' : 'node scripts/setup.mjs apply install');
  }
  const st = sh(`uv run -q --script "${join(PLUGIN, 'tools', 'graphrag.py')}" selftest`);
  add('graphrag-selftest', st.ok && /selftest ok/.test(st.out) ? 'PASS' : 'FAIL', st.ok ? 'selftest ok' : st.out.split('\n').slice(-2).join(' ').slice(0, 100), 'needs uv and Python 3.14; run the command shown by --json for details');
  const cfg = readConfig();
  if (!cfg) add('config', 'FAIL', `no usable config at ${configPath()}`, 'node scripts/setup.mjs apply vault --vault <path> --map <name>=<repo>');
  else {
    add('config', 'PASS', configPath());
    for (const [name, m] of Object.entries(cfg.maps ?? {})) {
      const ok = !m.repo || existsSync(expand(m.repo));
      add(`map:${name}`, ok ? 'PASS' : 'FAIL', ok ? (m.repo ?? 'notes only') : `repo not found: ${m.repo}`, ok ? '' : 'fix the repo path in the config');
    }
    const v = cfg.vault ? expand(cfg.vault) : '';
    const ok = v && existsSync(join(v, '.obsidian'));
    add('vault', ok ? 'PASS' : 'FAIL', ok ? `${cfg.vault} has .obsidian/` : `${cfg.vault ?? '(none)'} has no .obsidian/`, ok ? '' : 'open the folder as a vault in Obsidian once');
    if (v && existsSync(v)) vaultPracticeRows(add, v);
  }
  return rows;
}

function main() {
  const rows = verify();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else {
    const w = Math.max(...rows.map((r) => r.id.length));
    for (const r of rows) console.log(`${r.status.padEnd(4)}  ${r.id.padEnd(w)}  ${r.detail}`);
    const fixes = rows.filter((r) => r.status !== 'PASS' && r.fix);
    if (fixes.length) { console.log('\nFixes:'); for (const r of fixes) console.log(`  ${r.id}: ${r.fix}`); }
    const n = (s) => rows.filter((r) => r.status === s).length;
    console.log(`\n${n('PASS')} pass, ${n('WARN')} warn, ${n('FAIL')} fail`);
  }
  process.exit(rows.some((r) => r.status === 'FAIL') ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
