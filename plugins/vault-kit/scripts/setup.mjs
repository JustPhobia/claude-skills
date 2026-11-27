#!/usr/bin/env node
// vault-kit setup. Steps: install, vault, scaffold, git, guard, schedule, undo, repo-pointer, verify. (Hooks and MCP servers ship inside the plugin; nothing edits settings.json.)
//   node setup.mjs survey --vault <path>  read-only JSON: what the vault already has (never writes)
//   node setup.mjs plan [step]            print every action; changes nothing
//   node setup.mjs apply <step> [options] do one step; running it again changes nothing once it is done
//   options for `vault`: --vault <path>  --maps-dir <path>  --map <name>=<repo>[:<notes folder>,...] (repeatable)
//   scaffold: --vault <path>   git: --vault <path> [--commit]   schedule: --every weekly|daily|off [--no-enable]
//   guard: --vault <path> [--private <path>]... [--hook]   undo: --vault <path> [--no-enable]   repo-pointer: --repo <path> --note <vault note> [--vault <path>]
// Never installs Obsidian, Node or uv: it stops and prints how to get them.
import { spawnSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  BIN, HOME, PATH_FIX, PLUGIN, configPath, duplicates, expand, installCmds, onPath, readConfig, runCheck, sh, sha256, tooling,
} from './check.mjs';

const STEPS = ['install', 'vault', 'scaffold', 'git', 'guard', 'schedule', 'verify'];
const APPLY_ONLY = ['undo', 'repo-pointer'];
const t = tooling();
const entry = (id) => t.entries.find((e) => e.id === id);
const say = (s = '') => console.log(s);
const die = (s) => { console.error(s); process.exit(1); };

// ---------- prerequisites ----------
function prerequisites() {
  const missing = ['obsidian', 'node', 'uv'].filter((id) => {
    const e = entry(id); const r = runCheck(e.check);
    return !r.ok || (e.version.startsWith('>=') && Number(r.out.match(/\d+/)?.[0]) < Number(e.version.slice(2).split('.')[0]));
  });
  return missing.map((id) => `${id}: ${entry(id).hint}`);
}

// ---------- install ----------
const platformKey = `${process.platform}-${process.arch}`;
const done = (e) => {
  if (e.kind === 'model') return e.download.files.every((f) => existsSync(join(expand(e.download.dir), f.name)) && sha256(join(expand(e.download.dir), f.name)) === f.sha256);
  const r = runCheck(e.check);
  return r.ok && (e.version === 'any' || r.out.includes(e.version));
};
const installable = () => t.entries.filter((e) => e.install && !e.provided_by);

async function download(url) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function installRtk(e) {
  const asset = e.download.assets[platformKey];
  if (!asset) die(`rtk-oss has no build for ${platformKey} in tooling.json; install rtk-oss ${e.version} yourself.`);
  const sums = (await download(e.download.checksums)).toString();
  const want = sums.split('\n').map((l) => l.trim().split(/\s+/)).find(([, n]) => n === asset)?.[0];
  if (!want) die(`${asset} not listed in checksums.txt; refusing to install.`);
  const buf = await download(e.download.url.replace('{asset}', asset));
  const { createHash } = await import('node:crypto');
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== want) die(`sha256 mismatch for ${asset} (got ${got}, release says ${want}); refusing to install.`);
  const tmp = mkdtempSync(join(tmpdir(), 'vault-kit-rtk-'));
  try {
    writeFileSync(join(tmp, asset), buf);
    const x = spawnSync('tar', ['-xf', asset], { cwd: tmp, encoding: 'utf8' });
    if (x.status !== 0) die(`could not unpack ${asset}: ${x.stderr}`);
    const name = e.download.binary[process.platform] ?? e.download.binary.default;
    mkdirSync(BIN, { recursive: true });
    copyFileSync(join(tmp, name), join(BIN, name));
    chmodSync(join(BIN, name), 0o755);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  say(`  rtk ${e.version}: sha256 verified, installed to ${BIN}`);
}

async function installModel(e) {
  const dir = expand(e.download.dir); mkdirSync(dir, { recursive: true });
  for (const f of e.download.files) {
    const dest = join(dir, f.name);
    if (existsSync(dest) && sha256(dest) === f.sha256) continue;
    const part = `${dest}.part`;
    writeFileSync(part, await download(f.url));
    if (sha256(part) !== f.sha256) { rmSync(part); die(`${f.name}: sha256 does not match the pin; file discarded.`); }
    renameSync(part, dest);
    say(`  ${f.name}: sha256 verified`);
  }
}

/** graphify rewrites its skill file on first run and drops the disable-model-invocation line; put it back. */
function ensureGraphifySkill() {
  const g = entry('graphify').skill; const p = expand(g.path);
  sh('graphify --version');
  if (!existsSync(p)) return say(`  ${p} does not exist yet; run \`graphify --version\` and apply install again.`);
  const text = readFileSync(p, 'utf8'); const parts = text.split(/^---\s*$/m);
  if (parts.length < 3 || parts[1].split('\n').some((l) => l.trim() === g.line)) return;
  parts[1] = `${parts[1].replace(/\n*$/, '')}\n${g.line}\n`;
  writeFileSync(p, parts.join('---'));
  say(`  ${p}: added ${g.line}`);
}

async function applyInstall() {
  const miss = prerequisites();
  if (miss.length) die(`Install these yourself first, then run this again:\n  ${miss.join('\n  ')}`);
  for (const e of installable()) {
    if (done(e)) { say(`ok       ${e.id}`); } else {
      say(`install  ${e.id}`);
      if (e.id === 'rtk') await installRtk(e);
      else if (e.id === 'bge-model') await installModel(e);
      else for (const c of installCmds(e)) { const r = sh(c); say(`  $ ${c}`); if (!r.ok) die(r.out); }
    }
    if (e.id === 'graphify') ensureGraphifySkill();
  }
  if (!onPath('rtk')) say(`WARNING: rtk is not on PATH, and the plugin calls programs by name. ${PATH_FIX}`);
  for (const w of duplicates(sh('claude mcp list').out)) say(`WARNING: ${w}`);
  say('Next: enable the plugin (/plugin install vault-kit@claude-skills) and restart Claude Code.');
}

function planInstall() {
  say('STEP install');
  const miss = prerequisites();
  for (const m of miss) say(`  STOP (you install this): ${m}`);
  for (const e of installable()) {
    if (done(e)) { say(`  skip     ${e.id} (already done)`); continue; }
    say(`  install  ${e.id}`);
    if (e.id === 'rtk') say(`           download ${e.download.assets[platformKey] ?? '(none for this platform)'} from the v${e.version} release, check sha256 against checksums.txt, copy to ${BIN}`);
    else if (e.id === 'bge-model') for (const f of e.download.files) say(`           download ${f.name} at the pinned commit, require sha256 ${f.sha256.slice(0, 12)}..., into ${expand(e.download.dir)}`);
    else for (const c of installCmds(e)) say(`           $ ${c}`);
  }
  say(`  then     run \`graphify --version\` once and make sure ${entry('graphify').skill.line} is in ${entry('graphify').skill.path}`);
}

// ---------- vault ----------
function parseArgs(argv) {
  const o = { maps: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--vault') o.vault = argv[++i]; else if (k === '--maps-dir') o.mapsDir = argv[++i]; else if (k === '--map') o.maps.push(argv[++i]);
    else if (k === '--every') o.every = argv[++i]; else if (k === '--repo') o.repo = argv[++i]; else if (k === '--note') o.note = argv[++i]; else if (k === '--private') (o.priv ??= []).push(argv[++i]); else if (k === '--hook') o.hook = true;
    else if (k === '--commit') o.commit = true; else if (k === '--no-enable') o.noEnable = true;
    else die(`unknown option ${k}`);
  }
  return o;
}
const tilde = (p) => (p.startsWith(HOME) ? `~${p.slice(HOME.length).replaceAll('\\', '/')}` : p);
function parseMap(s) {
  const eq = s?.indexOf('='); if (!s || eq < 1) die(`--map needs <name>=<repo>[:<notes folder>,...], got ${s}`);
  const rest = s.slice(eq + 1); const c = rest.lastIndexOf(':');
  const split = c > 1 && !/[\\/]/.test(rest[c + 1] ?? '/') ? c : -1;
  const repo = split < 0 ? rest : rest.slice(0, split);
  const notes = split < 0 ? [] : rest.slice(split + 1).split(',').filter(Boolean);
  return [s.slice(0, eq), { ...(repo ? { repo: tilde(resolve(expand(repo))) } : {}), notes }];
}
function nextConfig(o) {
  const old = readConfig() ?? {};
  const vault = o.vault ?? old.vault; if (!vault) die('vault step needs --vault <path> (no config to take it from).');
  const cfg = {
    vault: tilde(resolve(expand(vault))),
    maps_dir: tilde(resolve(expand(o.mapsDir ?? old.maps_dir ?? join(HOME, '.local', 'share', 'vault-kit', 'maps')))),
    maps: { ...(old.maps ?? {}) },
  };
  for (const m of o.maps) { const [n, v] = parseMap(m); cfg.maps[n] = v; }
  return cfg;
}
function planVault(argv) {
  say('STEP vault');
  const cfg = nextConfig(parseArgs(argv)); const text = JSON.stringify(cfg, null, 2) + '\n';
  say(`  write    ${configPath()}:\n${text.replace(/^/gm, '           ')}`);
  say(`  check    ${expand(cfg.vault)}/.obsidian exists${existsSync(join(expand(cfg.vault), '.obsidian')) ? ' (yes)' : ' (NO: open the folder as a vault in Obsidian once)'}`);
  say(`  run      uv run -q --script ${join(PLUGIN, 'tools', 'build-maps.py')}`);
}
function applyVault(argv) {
  const cfg = nextConfig(parseArgs(argv)); const text = JSON.stringify(cfg, null, 2) + '\n';
  if (existsSync(configPath()) && readFileSync(configPath(), 'utf8') === text) say(`config unchanged: ${configPath()}`);
  else { mkdirSync(dirname(configPath()), { recursive: true }); writeFileSync(configPath(), text); say(`wrote     ${configPath()}`); }
  const v = expand(cfg.vault);
  if (!existsSync(join(v, '.obsidian'))) say(`WARNING   ${v} has no .obsidian/ folder. Open it as a vault in Obsidian once (Open folder as vault), then run \`verify\`.`);
  const r = spawnSync('uv', ['run', '-q', '--script', join(PLUGIN, 'tools', 'build-maps.py')], { stdio: 'inherit', env: { ...process.env, HOME, PATH: `${BIN}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` } });
  if (r.status !== 0) die('build-maps.py failed (see above).');
}

// ---------- vault template: survey, scaffold, git ----------
const TEMPLATE = join(PLUGIN, 'vault-template');
const TEMPLATES_DIR = '90 System/Templates/';
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name), base) : [relative(base, join(dir, d.name)).split(sep).join('/')]));
const templateFiles = () => (existsSync(TEMPLATE) ? walk(TEMPLATE).sort() : []);
const vaultArg = (o) => { const v = o.vault ?? readConfig()?.vault; if (!v) die('needs --vault <path> (none in the config either).'); return resolve(expand(v)); };
const today = () => new Date().toISOString().slice(0, 10);
/** Templates keep Obsidian's own {{date}}/{{title}}; everything else gets the vault name and today's date. */
function fill(rel, text, vault) {
  if (rel.startsWith(TEMPLATES_DIR) && basename(rel) !== '_Map.md') return text;
  return text.replaceAll('{{vault name}}', basename(vault)).replaceAll('{{date}}', today());
}
const missingTemplates = (vault) => templateFiles().filter((f) => !existsSync(join(vault, f)));

const TEMPLATES_JSON = '.obsidian/templates.json';
const TEMPLATES_JSON_TEXT = '{"folder": "90 System/Templates"}\n';
const CREATED = '.vault-kit/created.json';
const hashText = (t) => createHash('sha256').update(t).digest('hex');
const practiceVersions = () => Object.fromEntries([...readFileSync(join(PLUGIN, 'practices.md'), 'utf8').matchAll(/^## \d+\. (\S+)\n- \*\*Version:\*\* (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
const readCreated = (vault) => { try { return JSON.parse(readFileSync(join(vault, CREATED), 'utf8')); } catch { return { version: 1, practices: {}, files: {}, timers: [] }; } };
function recordCreated(vault, mutate) {
  const c = readCreated(vault); mutate(c);
  mkdirSync(join(vault, '.vault-kit'), { recursive: true });
  writeFileSync(join(vault, CREATED), JSON.stringify(c, null, 2) + '\n');
}
const gitIn = (vault, ...a) => spawnSync('git', a, { cwd: vault, encoding: 'utf8' });
/** Before writing into an existing vault: it must be a clean git repo (a restore point is committed) or empty/new. */
function checkpoint(vault, step) {
  if (!existsSync(vault) || readdirSync(vault).length === 0) return;
  if (!existsSync(join(vault, '.git'))) die(`${vault} is not empty and is not a git repository. Run \`apply git --vault <path>\` first so there is something to undo to; nothing was written.`);
  if (gitIn(vault, 'status', '--porcelain').stdout.trim()) die(`${vault} has uncommitted changes. Commit or stash them yourself, then run this again; nothing was written.`);
  const r = gitIn(vault, 'commit', '--allow-empty', '-m', `vault-kit checkpoint before ${step}`);
  if (r.status !== 0) die(`could not make the checkpoint commit (is git user.name / user.email set?): ${r.stderr || r.stdout}`);
  say(`checkpoint: ${gitIn(vault, 'rev-parse', '--short', 'HEAD').stdout.trim()} (vault-kit checkpoint before ${step})`);
}
const scaffoldTargets = (vault) => [...missingTemplates(vault), ...(existsSync(join(vault, TEMPLATES_JSON)) ? [] : [TEMPLATES_JSON])];

function planScaffold(o) {
  say('STEP scaffold');
  const vault = vaultArg(o); const miss = scaffoldTargets(vault);
  say(`  vault    ${vault}${existsSync(vault) ? '' : ' (will be created)'}`);
  if (miss.length && existsSync(vault) && readdirSync(vault).length) say(existsSync(join(vault, '.git')) ? '  checkpoint  the vault must be clean; an empty "vault-kit checkpoint before scaffold" commit is made first' : '  STOP     the vault is not empty and not a git repository: run apply git first');
  for (const f of miss) say(`  write    ${f}`);
  if (miss.length) say(`  record   ${CREATED} (every file written, with sha256, and the practices version set)`);
  say(miss.length ? `  ${miss.length} file(s) to write; existing files are never overwritten, moved or renamed.` : '  nothing to write: every template file already exists.');
}
function applyScaffold(o) {
  const vault = vaultArg(o);
  const miss = scaffoldTargets(vault);
  if (!miss.length) return say('nothing written: every template file already exists.');
  checkpoint(vault, 'scaffold'); mkdirSync(vault, { recursive: true });
  const made = {};
  for (const f of miss) {
    const dest = join(vault, f); mkdirSync(dirname(dest), { recursive: true });
    const text = f === TEMPLATES_JSON ? TEMPLATES_JSON_TEXT : fill(f, readFileSync(join(TEMPLATE, f), 'utf8'), vault);
    writeFileSync(dest, text, { flag: 'wx' }); made[f] = hashText(text);
    say(`wrote     ${f}`);
  }
  recordCreated(vault, (c) => { Object.assign(c.files, made); c.practices = { ...c.practices, ...practiceVersions() }; });
  say(`recorded  ${CREATED}`);
  say(`Next: open the folder as a vault in Obsidian once. The templates folder is already set (${TEMPLATES_JSON}); if the Templates core plugin does not show it, set Settings > Core plugins > Templates > folder \`90 System/Templates\`. \`{{private files}}\` in CLAUDE.md is filled by the interview.`);
}

function planGit(o) {
  say('STEP git');
  const vault = vaultArg(o);
  if (existsSync(join(vault, '.git'))) return say(`  skip     ${vault} is already a git repository`);
  say(`  run      git init -b main in ${vault} (no remote, never pushes)`);
  if (!existsSync(join(vault, '.gitignore'))) say('  write    .gitignore (Obsidian workspace files, .trash, .DS_Store)');
  say('  commit   only with --commit (after approval): one commit, `git add --` of the template files by explicit path');
}
function applyGit(o) {
  const vault = vaultArg(o);
  if (!existsSync(vault)) die(`${vault} does not exist; run apply scaffold first.`);
  if (existsSync(join(vault, '.git'))) return say(`already a git repository: ${vault} (nothing changed)`);
  const git = (...a) => spawnSync('git', a, { cwd: vault, encoding: 'utf8' });
  let r = git('init', '-b', 'main'); if (r.status !== 0) die(r.stderr);
  say(`git init: ${vault}`);
  if (!existsSync(join(vault, '.gitignore'))) { copyFileSync(join(TEMPLATE, '.gitignore'), join(vault, '.gitignore')); say('wrote     .gitignore'); }
  if (!o.commit) return say('no commit made (pass --commit once the owner approves). No remote added; nothing pushed.');
  const paths = [...new Set([...templateFiles(), ...Object.keys(readCreated(vault).files), CREATED])].filter((f) => existsSync(join(vault, f)));
  r = git('add', '--', ...paths); if (r.status !== 0) die(r.stderr);
  r = git('commit', '-m', 'Vault scaffold from vault-kit'); if (r.status !== 0) die(`commit failed (is git user.name / user.email set?): ${r.stderr || r.stdout}`);
  say(`committed ${paths.length} file(s) by explicit path. No remote added; nothing pushed.`);
}

function survey(o) {
  const vault = vaultArg(o); const exists = existsSync(vault) && statSync(vault).isDirectory();
  const report = { vault, exists, obsidian: false, git: false, notes: 0, topFolders: [], practices: [], missingTemplates: [] };
  if (!exists) { report.missingTemplates = templateFiles(); return report; }
  const SKIP = new Set(['.obsidian', '.git', '.trash', 'node_modules']);
  const all = []; const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const d of readdirSync(join(vault, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!SKIP.has(d.name) && !d.name.startsWith('.')) stack.push(r); } else if (d.isFile() && d.name.endsWith('.md')) all.push(r);
    }
  }
  const dirs = new Set(all.flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
  const text = (f) => { try { return readFileSync(join(vault, f), 'utf8'); } catch { return ''; } };
  const base = (f) => basename(f, '.md');
  const named = (re) => all.find((f) => re.test(base(f)));
  const router = ['CLAUDE.md', 'AGENTS.md'].find((f) => existsSync(join(vault, f)));
  const rt = router ? text(router) : '';
  const says = (re) => (re.test(rt) ? router : undefined);
  const skillDirs = [join(vault, '.claude', 'skills'), join(HOME, '.claude', 'skills')];
  const skill = (n) => skillDirs.map((d) => join(d, n)).find((p) => existsSync(p));
  const maps = all.filter((f) => /^(_map|_index|index|moc|map of content)$/i.test(base(f)));
  const typed = all.slice(0, 300).filter((f) => /^---\n(?:.*\n)*?type:\s*\S/.test(text(f).slice(0, 1500)));
  const detect = {
    'router-claude-md': () => router,
    'approval-tiers': () => says(/approval|tier/i),
    'archive-not-delete': () => [...dirs].find((d) => /archive/i.test(basename(d))) ?? says(/archive/i),
    'folder-maps': () => (maps.length >= 2 ? maps.slice(0, 2).join(', ') : undefined),
    'home-note': () => all.find((f) => /^(home|start here)$/i.test(base(f))),
    'goals-document': () => named(/goals/i),
    'lessons-log': () => named(/lessons/i),
    'claude-notes': () => named(/notes from claude|claude notes/i),
    'current-state-note': () => named(/current state/i),
    'note-types-frontmatter': () => (typed.length >= 3 ? typed.slice(0, 3).join(', ') : undefined),
    'link-first-mention': () => says(/wikilink|first mention/i),
    'volatile-facts-generated': () => says(/generated/i) ?? named(/current state/i),
    'large-note-rule': () => says(/large notes|first 40 lines|too big to read/i),
    'decision-log': () => named(/^decisions$/i),
    'progress-start-here': () => all.find((f) => /^progress$/i.test(base(f)) && /start here/i.test(text(f))),
    'vault-in-git': () => (existsSync(join(vault, '.git')) ? '.git' : undefined),
    'diff-before-apply': () => skill('vault-change') ?? says(/diff/i),
    'session-handover': () => skill('session-handover') ?? says(/handover/i),
    'subagents-draft-outside': () => says(/subagent/i),
    'repo-maps': () => (Object.keys(readConfig()?.maps ?? {}).length ? configPath() : undefined),
  };
  const ids = [...readFileSync(join(PLUGIN, 'practices.md'), 'utf8').matchAll(/^## \d+\. (\S+)/gm)].map((m) => m[1]);
  report.obsidian = existsSync(join(vault, '.obsidian'));
  report.git = existsSync(join(vault, '.git'));
  report.notes = all.length;
  report.topFolders = readdirSync(vault, { withFileTypes: true }).filter((d) => d.isDirectory() && !SKIP.has(d.name) && !d.name.startsWith('.')).map((d) => d.name).sort();
  report.practices = ids.map((id) => { const ev = detect[id]?.(); return { id, detected: !!ev, ...(ev ? { evidence: ev } : {}) }; });
  report.missingTemplates = missingTemplates(vault);
  const rec = readCreated(vault).practices ?? {}; const cur = practiceVersions();
  report.practicesVersion = { recorded: rec, current: cur };
  report.newOrUpdated = Object.keys(cur).filter((id) => !(id in rec) || cur[id] > rec[id]);
  return report;
}

// ---------- guard (real enforcement in the vault's own project settings) ----------
const HOOK_MARK = 'vault-guard.py';
const ALLOW = ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(ls:*)', 'Bash(grep:*)', 'Bash(find:*)'];
const denyRules = (privs, vault) => (privs ?? []).flatMap((p) => {
  const abs = resolve(vault, expand(p)); const inVault = abs.startsWith(vault + sep);
  const base = inVault ? `./${relative(vault, abs).split(sep).join('/')}` : (abs.startsWith(HOME) ? `~${abs.slice(HOME.length)}` : `/${abs}`);
  return ['Read', 'Edit', 'Write'].flatMap((t) => [`${t}(${base})`, `${t}(${base}/**)`]);
});
function guardSettings(o, vault) {
  const file = join(vault, '.claude', 'settings.json');
  const had = existsSync(file); let cur = {};
  if (had) { try { cur = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { die(`${file} is not valid JSON (${e.message}); not touching it.`); } }
  const next = structuredClone(cur);
  next.permissions ??= {};
  const addAll = (key, list) => { next.permissions[key] ??= []; for (const r of list) if (!next.permissions[key].includes(r)) next.permissions[key].push(r); };
  const deny = denyRules(o.priv, vault);
  if (deny.length) addAll('deny', deny);
  addAll('allow', ALLOW);
  if (o.hook) {
    const cmd = `python3 -I "${join(PLUGIN, 'tools', 'vault-guard.py')}" "${vault}"`;
    next.hooks ??= {}; next.hooks.PreToolUse ??= [];
    if (!next.hooks.PreToolUse.some((g) => (g.hooks ?? []).some((h) => (h.command ?? '').includes(HOOK_MARK)))) next.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: cmd }] });
  }
  return { file, had, cur, next, text: JSON.stringify(next, null, 2) + '\n' };
}
function planGuard(o) {
  say('STEP guard');
  const vault = vaultArg(o); const g = guardSettings(o, vault);
  say(`  ${g.had ? 'merge into' : 'write'}  ${g.file} (add only; an existing file is backed up next to it first)`);
  say(g.text.replace(/^/gm, '           '));
  say(o.hook ? '  hook     vault-guard.py is blocking rm inside the vault, git add -A / . / <dir>, and git push (this vault only)' : '  hook     not included (add --hook to install the vault-guard.py project hook)');
  if (!(o.priv ?? []).length) say('  note     no --private paths given, so no deny rules are written');
}
function applyGuard(o) {
  const vault = vaultArg(o); if (!existsSync(vault)) die(`${vault} does not exist.`);
  const g = guardSettings(o, vault);
  if (g.had && JSON.stringify(g.cur) === JSON.stringify(g.next)) return say(`unchanged ${g.file}`);
  checkpoint(vault, 'guard');
  mkdirSync(dirname(g.file), { recursive: true });
  if (g.had) { const bak = `${g.file}.bak-${today()}-vault-kit`; copyFileSync(g.file, bak); say(`backup    ${bak}`); }
  writeFileSync(g.file, g.text); say(`${g.had ? 'merged   ' : 'wrote    '} ${g.file}`);
  if (!g.had) recordCreated(vault, (c) => { c.files['.claude/settings.json'] = hashText(g.text); });
  say('Commit when ready: git add -- .claude/settings.json .vault-kit/created.json. The hook records this plugin folder; run guard again after a plugin update moves it.');
}

// ---------- undo ----------
function applyUndo(o) {
  const vault = vaultArg(o); const c = readCreated(vault);
  if (!Object.keys(c.files).length && !c.timers?.length) return say('nothing recorded as created by vault-kit; nothing to undo.');
  const dest = join(vault, '99 Archive', `vault-kit-undo-${today()}`);
  const moved = []; const kept = [];
  for (const [f, hash] of Object.entries(c.files)) {
    const src = join(vault, f);
    if (!existsSync(src)) { delete c.files[f]; continue; }
    if (hashText(readFileSync(src)) !== hash) { kept.push(f); continue; }
    const to = join(dest, f); mkdirSync(dirname(to), { recursive: true }); renameSync(src, to); moved.push(f); delete c.files[f];
  }
  if ((c.timers ?? []).length) { applySchedule({ every: 'off', noEnable: o.noEnable }); c.timers = []; }
  mkdirSync(join(vault, '.vault-kit'), { recursive: true }); writeFileSync(join(vault, CREATED), JSON.stringify(c, null, 2) + '\n');
  for (const f of moved) say(`moved     ${f} -> 99 Archive/vault-kit-undo-${today()}/${f}`);
  for (const f of kept) say(`kept      ${f} (edited since vault-kit created it)`);
  say(`${moved.length} moved, ${kept.length} kept. Nothing was deleted.`);
}

// ---------- repo pointer ----------
const P_START = '<!-- vault-kit:start -->'; const P_END = '<!-- vault-kit:end -->';
function pointerBlock(o) {
  const vault = vaultArg(o); const note = resolve(vault, o.note); const dir = dirname(note);
  return `${P_START}\n## Project notes (Obsidian vault)\n\nThis project's notes live in the vault at \`${tilde(vault)}\`.\n- Project note: \`${tilde(note)}\`\n- Progress and decisions: \`progress.md\` and \`decisions.md\` in \`${tilde(dir)}\` (decisions are newest first).\n- Read the "Start here" block of \`progress.md\` first, then only the section the task needs.\n${P_END}\n`;
}
function repoPointer(o, write) {
  if (!o.repo || !o.note) die('repo-pointer needs --repo <path> --note <vault note>.');
  const repo = resolve(expand(o.repo)); if (!existsSync(repo)) die(`${repo} does not exist.`);
  const file = join(repo, 'CLAUDE.md'); const block = pointerBlock(o);
  const cur = existsSync(file) ? readFileSync(file, 'utf8') : null;
  let next;
  if (cur === null) next = block;
  else {
    const i = cur.indexOf(P_START); const j = cur.indexOf(P_END);
    if (i >= 0 && j > i) next = cur.slice(0, i) + block.trimEnd() + cur.slice(j + P_END.length);
    else next = `${cur.replace(/\n*$/, '')}\n\n${block}`;
  }
  say(`${write ? '' : 'plan: '}${cur === null ? 'create' : next === cur ? 'unchanged' : 'update the marked block in'} ${file} (text outside the markers is never touched; nothing is committed)`);
  if (!write) say(block.replace(/^/gm, '           '));
  else if (next !== cur) writeFileSync(file, next);
}

// ---------- schedule (map rebuilds on a timer) ----------
const MARK = 'vault-kit managed: remove with `setup.mjs apply schedule --every off`';
const UNIT = join(HOME, '.config', 'systemd', 'user');
const PLIST = join(HOME, 'Library', 'LaunchAgents', 'com.vault-kit.maps.plist');
const BUILD = join(PLUGIN, 'tools', 'build-maps.py');
function scheduleFiles(every) {
  const cal = every === 'daily' ? 'daily' : 'weekly';
  if (process.platform === 'linux') {
    return [
      [join(UNIT, 'vault-kit-maps.service'), `# ${MARK}\n[Unit]\nDescription=Rebuild vault-kit repo maps\n\n[Service]\nType=oneshot\nEnvironment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin\nExecStart=/usr/bin/env uv run -q --script ${BUILD}\n`],
      [join(UNIT, 'vault-kit-maps.timer'), `# ${MARK}\n[Unit]\nDescription=Rebuild vault-kit repo maps (${cal})\n\n[Timer]\nOnCalendar=${cal}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`],
    ];
  }
  if (process.platform === 'darwin') {
    const when = every === 'daily' ? '<dict><key>Hour</key><integer>9</integer></dict>' : '<dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer></dict>';
    return [[PLIST, `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${MARK} (untested) -->\n<plist version="1.0"><dict>\n<key>Label</key><string>com.vault-kit.maps</string>\n<key>ProgramArguments</key><array><string>/usr/bin/env</string><string>uv</string><string>run</string><string>-q</string><string>--script</string><string>${BUILD}</string></array>\n<key>EnvironmentVariables</key><dict><key>PATH</key><string>${BIN}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>\n<key>StartCalendarInterval</key>${when}\n</dict></plist>\n`]];
  }
  return [];
}
const schtasks = (every) => ['schtasks', '/Create', '/TN', 'vault-kit-maps', '/SC', every === 'daily' ? 'DAILY' : 'WEEKLY', '/ST', '09:00', '/TR', `uv run -q --script "${BUILD}"`, '/F'];
function planSchedule(o) {
  const every = o.every ?? 'weekly'; say('STEP schedule');
  if (!['weekly', 'daily', 'off'].includes(every)) die('--every must be weekly, daily or off.');
  if (process.platform === 'win32') {
    say(every === 'off' ? '  run      schtasks /Delete /TN vault-kit-maps /F  (untested)' : `  run      ${schtasks(every).join(' ')}  (untested)`);
  } else if (every === 'off') {
    for (const [f] of scheduleFiles('weekly')) say(`  remove   ${f} (only if it carries the vault-kit marker)`);
  } else {
    for (const [f, text] of scheduleFiles(every)) say(`  write    ${f}:\n${text.replace(/^/gm, '           ')}`);
    say(process.platform === 'linux' ? '  run      systemctl --user daemon-reload && systemctl --user enable --now vault-kit-maps.timer' : '  run      launchctl load <plist>  (untested)');
  }
  say('  note     the unit records this plugin folder; run apply schedule again after a plugin update moves it.');
}
function applySchedule(o) {
  const every = o.every; if (!['weekly', 'daily', 'off'].includes(every)) die('apply schedule needs --every weekly|daily|off.');
  const ctl = (c) => { if (!o.noEnable) { const r = sh(c); say(`  $ ${c}${r.ok ? '' : `  -> ${r.out.slice(0, 120)}`}`); } };
  if (process.platform === 'win32') {
    if (o.noEnable) return say(`would run: ${(every === 'off' ? ['schtasks', '/Delete', '/TN', 'vault-kit-maps', '/F'] : schtasks(every)).join(' ')}`);
    const a = every === 'off' ? ['/Delete', '/TN', 'vault-kit-maps', '/F'] : schtasks(every).slice(1);
    return say(spawnSync('schtasks', a, { encoding: 'utf8' }).stdout.trim() + ' (untested)');
  }
  const files = scheduleFiles(every === 'off' ? 'weekly' : every);
  if (every === 'off') {
    if (process.platform === 'linux') ctl('systemctl --user disable --now vault-kit-maps.timer');
    else ctl(`launchctl unload "${PLIST}"`);
    for (const [f] of files) if (existsSync(f)) { if (readFileSync(f, 'utf8').includes('vault-kit managed')) { rmSync(f); say(`removed   ${f}`); } else say(`kept      ${f} (not created by vault-kit)`); }
    if (process.platform === 'linux') ctl('systemctl --user daemon-reload');
    return;
  }
  for (const [f, text] of files) {
    if (existsSync(f) && readFileSync(f, 'utf8') === text) { say(`unchanged ${f}`); continue; }
    if (existsSync(f) && !readFileSync(f, 'utf8').includes('vault-kit managed')) die(`${f} exists and was not made by vault-kit; refusing to overwrite.`);
    mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); say(`wrote     ${f}`);
  }
  if (process.platform === 'linux') { ctl('systemctl --user daemon-reload'); ctl('systemctl --user enable --now vault-kit-maps.timer'); } else ctl(`launchctl load "${PLIST}"`);
  try { const v = vaultArg(o); if (existsSync(join(v, CREATED))) recordCreated(v, (c) => { c.timers = (process.platform === 'linux' ? ['vault-kit-maps.timer'] : ['vault-kit-maps']); }); } catch { /* no vault known: nothing recorded */ }
  say('Maps will rebuild on that schedule. The unit records this plugin folder; run this again after a plugin update moves it.');
}

// ---------- main ----------
const [cmd, step, ...rest] = process.argv.slice(2);
if (cmd === 'survey') {
  console.log(JSON.stringify(survey(parseArgs([step, ...rest].filter(Boolean))), null, 2));
} else if (cmd === 'plan' && !APPLY_ONLY.includes(step)) {
  const todo = step && STEPS.includes(step) ? [step] : STEPS;
  const args = step && STEPS.includes(step) ? rest : [step, ...rest].filter(Boolean);
  const o = parseArgs(args);
  if (todo.includes('install')) planInstall();
  if (todo.includes('vault')) { if (o.vault || o.maps.length || readConfig()) planVault(args); else say('STEP vault\n  needs --vault <path> and --map <name>=<repo> (not planned without them)'); }
  if (todo.includes('scaffold')) { if (o.vault || readConfig()?.vault) planScaffold(o); else say('STEP scaffold\n  needs --vault <path> (not planned without it)'); }
  if (todo.includes('git')) { if (o.vault || readConfig()?.vault) planGit(o); else say('STEP git\n  needs --vault <path> (not planned without it)'); }
  if (todo.includes('guard')) { if (o.vault || readConfig()?.vault) planGuard(o); else say('STEP guard\n  needs --vault <path> (not planned without it)'); }
  if (todo.includes('schedule')) planSchedule(o);
  if (todo.includes('verify')) say('STEP verify\n  run node scripts/check.mjs (report only)');
  say('\nPlugin-provided (no step): hooks/hooks.json and .mcp.json switch on with the plugin; restart Claude Code after enabling it.');
  if (!onPath('rtk')) say(`WARNING: rtk is not on PATH; the plugin calls programs by name. ${PATH_FIX}`);
  for (const w of duplicates(sh('claude mcp list').out)) say(`WARNING: ${w}`);
  say('\nPlan only: nothing was changed.');
} else if (cmd === 'plan' && APPLY_ONLY.includes(step)) {
  const o = parseArgs(rest);
  if (step === 'repo-pointer') repoPointer(o, false); else say('STEP undo\n  moves the files vault-kit created (listed in .vault-kit/created.json) that are unchanged into 99 Archive/vault-kit-undo-<date>/, keeps and lists edited ones, removes the timer, deletes nothing.');
} else if (cmd === 'apply' && APPLY_ONLY.includes(step)) {
  if (step === 'undo') applyUndo(parseArgs(rest)); else repoPointer(parseArgs(rest), true);
} else if (cmd === 'apply' && STEPS.includes(step)) {
  if (step === 'install') await applyInstall();
  else if (step === 'vault') applyVault(rest);
  else if (step === 'scaffold') applyScaffold(parseArgs(rest));
  else if (step === 'git') applyGit(parseArgs(rest));
  else if (step === 'guard') applyGuard(parseArgs(rest));
  else if (step === 'schedule') applySchedule(parseArgs(rest));
  else process.exit(spawnSync(process.execPath, [join(PLUGIN, 'scripts', 'check.mjs')], { stdio: 'inherit' }).status ?? 1);
} else die('usage: setup.mjs survey --vault <path> | plan [step] | apply <install|vault|scaffold|git|guard|schedule|undo|repo-pointer|verify> [options]');
