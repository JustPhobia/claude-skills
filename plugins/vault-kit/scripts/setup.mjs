#!/usr/bin/env node
// vault-kit setup. Steps: install, vault, scaffold, git, guard, schedule, undo, repo-pointer, verify. (Hooks and MCP servers ship inside the plugin; nothing edits settings.json.)
//   node setup.mjs survey --vault <path>  read-only JSON: what the vault already has (never writes)
//   node setup.mjs preflight              HEAD requests to every host `install` downloads from; downloads nothing, exits 1 if one is unreachable
//   node setup.mjs plan [step]            print every action; changes nothing
//   node setup.mjs apply <step> [options] do one step; running it again changes nothing once it is done
//   options for `vault`: --vault <path>  --maps-dir <path>  --map <name>=<repo>[:<notes folder>,...] (repeatable)
//   scaffold: --vault <path>   git: --vault <path> [--commit]   schedule: --every weekly|daily|off [--no-enable]
//   guard: --vault <path> [--private <path>]... [--hook]   undo: --vault <path> [--no-enable]   repo-pointer: --repo <path> --note <vault note> [--vault <path>]
//   conventions: --vault <path> --set <role>=<path> (repeatable)   scaffold also takes --only <role,...>   git also takes --synced-ok
//   Any command accepts --platform win32|linux to show that platform's form (plan/survey only; apply acts on the real platform).
// Never installs Obsidian, Node or uv: it stops and prints how to get them.
import './platform.mjs';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import {
  BIN, DEFAULT_CONV, HOME, PATH_FIX, PLUGIN, PREFIX, basename, configPath, dirname, duplicates, expand, installArgvs, join, onPath, pluginFile,
  readConfig, readConventions, relative, resolve, run, runCheck, sh, sha256, tooling,
} from './check.mjs';
import { execInherit, findProgram } from './run.mjs';

const STEPS = ['install', 'vault', 'scaffold', 'git', 'guard', 'schedule', 'verify'];
const APPLY_ONLY = ['undo', 'repo-pointer', 'conventions'];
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

/** Which hosts `install` will talk to, and why. A host counts as reachable on any HTTP answer; only a network failure is a block. */
function installHosts() {
  const hosts = new Map(); const add = (h, id) => hosts.set(h, [...(hosts.get(h) ?? []), id]);
  for (const e of installable().filter((x) => !done(x))) {
    for (const u of [e.download?.url, e.download?.checksums, ...(e.download?.files ?? []).map((f) => f.url)]) if (u) add(new URL(u.replace('{asset}', 'x')).host, e.id);
    if (e.kind === 'npm') add('registry.npmjs.org', e.id);
    if (e.kind === 'uv-tool') add('pypi.org', e.id);
    if (e.kind === 'uv-python') add('github.com', e.id);  // uv fetches Python builds from GitHub releases
  }
  return hosts;
}

async function preflight() {
  say('STEP preflight (nothing is downloaded)');
  const hosts = installHosts(); let blocked = 0;
  if (!hosts.size) return say('  nothing left to install: no network needed');
  for (const [host, ids] of hosts) {
    try { const r = await fetch(`https://${host}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) }); say(`  ok       ${host} (HTTP ${r.status}; needed for ${[...new Set(ids)].join(', ')})`); }
    catch (err) { blocked++; say(`  BLOCKED  ${host} (${err.cause?.code ?? err.name}; needed for ${[...new Set(ids)].join(', ')})`); }
  }
  if (blocked) { say('Fix the connection before going on: check the network, a firewall or VPN, and behind a proxy set NODE_USE_ENV_PROXY=1 and HTTPS_PROXY. Model files are also served from a Hugging Face CDN host that this check cannot name.'); process.exit(1); }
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
    const x = run('tar', ['-xf', asset], { cwd: tmp });
    if (!x.ok) die(`could not unpack ${asset}: ${x.out}`);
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
      else if (e.kind === 'model') await installModel(e);
      else for (const a of installArgvs(e)) { const r = run(a[0], a.slice(1)); say(`  $ ${a.join(' ')}`); if (!r.ok) die(r.out); }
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
    else if (e.kind === 'model') for (const f of e.download.files) say(`           download ${f.name} at the pinned commit, require sha256 ${f.sha256.slice(0, 12)}..., into ${expand(e.download.dir)}`);
    else for (const a of installArgvs(e)) say(`           $ ${a.join(' ')}`);
  }
  say(`  then     run \`graphify --version\` once and make sure ${entry('graphify').skill.line} is in ${entry('graphify').skill.path}`);
}

// ---------- vault ----------
function parseArgs(argv) {
  const o = { maps: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--vault') o.vault = argv[++i]; else if (k === '--maps-dir') o.mapsDir = argv[++i]; else if (k === '--map') o.maps.push(argv[++i]);
    else if (k === '--every') o.every = argv[++i]; else if (k === '--repo') o.repo = argv[++i]; else if (k === '--note') o.note = argv[++i]; else if (k === '--private') (o.priv ??= []).push(argv[++i]); else if (k === '--hook') o.hook = true; else if (k === '--only') o.only = argv[++i]; else if (k === '--synced-ok') o.syncedOk = true; else if (k === '--set') (o.sets ??= []).push(argv[++i]);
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
  say(`  run      uv run -q --script ${pluginFile('tools', 'build-maps.py')}`);
}
function applyVault(argv) {
  const cfg = nextConfig(parseArgs(argv)); const text = JSON.stringify(cfg, null, 2) + '\n';
  if (existsSync(configPath()) && readFileSync(configPath(), 'utf8') === text) say(`config unchanged: ${configPath()}`);
  else { mkdirSync(dirname(configPath()), { recursive: true }); writeFileSync(configPath(), text); say(`wrote     ${configPath()}`); }
  const v = expand(cfg.vault);
  if (!existsSync(join(v, '.obsidian'))) say(`WARNING   ${v} has no .obsidian/ folder. Open it as a vault in Obsidian once (Open folder as vault), then run \`verify\`.`);
  const r = execInherit('uv', ['run', '-q', '--script', pluginFile('tools', 'build-maps.py')], { env: { ...process.env, HOME }, extraPath: [BIN, PREFIX] });
  if (r !== 0) die('build-maps.py failed (see above).');
}

// ---------- vault template: conventions, scaffold, git, survey ----------
const TEMPLATE = pluginFile('vault-template');
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name), base) : [relative(base, join(dir, d.name)).split(/[\\/]/).join('/')]));
const templateFiles = () => (existsSync(TEMPLATE) ? walk(TEMPLATE).sort() : []);
const vaultArg = (o) => { const v = o.vault ?? readConfig()?.vault; if (!v) die('needs --vault <path> (none in the config either).'); return resolve(expand(v)); };
const today = () => new Date().toISOString().slice(0, 10);
const fwd = (x) => x.split(/[\\/]/).join('/');
const at = (vault, rel) => join(vault, ...rel.split('/'));

// A template file belongs to one or more roles; its place in a vault comes from the vault's conventions (role -> path).
const FILE_ROLES = { '00 Home/Home.md': 'home', '90 System/Lessons.md': 'lessons', '90 System/Goals and Intended Use.md': 'goals', '90 System/Notes From Claude.md': 'claude-notes', '90 System/Vault Current State.md': 'current-state' };
const DIR_ROLES = [['90 System/Templates', 'templates'], ['10 Projects', 'projects'], ['20 Knowledge', 'knowledge'], ['30 Ideas', 'ideas'], ['99 Archive', 'archive']];
const ONLY_ROLES = [...Object.values(FILE_ROLES), ...DIR_ROLES.map((d) => d[1]), 'maps', 'router', 'gitignore'];
const dirRole = (src) => DIR_ROLES.find(([p]) => src.startsWith(`${p}/`));
function rolesOf(src) {
  if (FILE_ROLES[src]) return [FILE_ROLES[src]];
  if (src === 'CLAUDE.md') return ['router'];
  if (src === '.gitignore' || src === '.gitattributes') return ['gitignore'];
  const d = dirRole(src);
  return [...(d ? [d[1]] : []), ...(basename(src) === '_Map.md' ? ['maps'] : [])];
}
/** Where a template file goes in this vault, following its conventions. */
function targetOf(src, conv) {
  if (FILE_ROLES[src]) return conv[FILE_ROLES[src]];
  const d = dirRole(src);
  let out = d ? `${conv[d[1]]}/${src.slice(d[0].length + 1)}` : src;
  if (basename(src) === '_Map.md') out = `${out.slice(0, out.length - '_Map.md'.length)}${conv.maps}`;
  return out;
}
/** Templates keep Obsidian's own {{date}}/{{title}}; everything else gets the vault name and today's date. */
function fill(src, text, vault) {
  if (src.startsWith('90 System/Templates/') && basename(src) !== '_Map.md') return text;
  return text.replaceAll('{{vault name}}', basename(vault)).replaceAll('{{date}}', today());
}

const TEMPLATES_JSON = '.obsidian/templates.json';
const CREATED = '.vault-kit/created.json';
const CONVENTIONS = '.vault-kit/conventions.json';
const hashText = (t) => createHash('sha256').update(t).digest('hex');
const practiceVersions = () => Object.fromEntries([...readFileSync(pluginFile('practices.md'), 'utf8').matchAll(/^## \d+\. (\S+)\n- \*\*Version:\*\* (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
const readCreated = (vault) => { try { return JSON.parse(readFileSync(join(vault, CREATED), 'utf8')); } catch { return { version: 1, practices: {}, files: {}, timers: [] }; } };
function recordCreated(vault, mutate) {
  const c = readCreated(vault); mutate(c);
  mkdirSync(join(vault, '.vault-kit'), { recursive: true });
  writeFileSync(join(vault, CREATED), JSON.stringify(c, null, 2) + '\n');
}
const gitIn = (vault, ...a) => { const r = run('git', a, { cwd: vault }); return { status: r.status, stdout: r.out, stderr: r.out }; };
/** Before writing into an existing vault: it must be a clean git repo (a restore point is committed) or empty/new. */
function checkpoint(vault, step) {
  if (!existsSync(vault) || readdirSync(vault).length === 0) return;
  if (!existsSync(join(vault, '.git'))) die(`${vault} is not empty and is not a git repository. Run \`apply git --vault <path>\` first so there is something to undo to; nothing was written.`);
  if (gitIn(vault, 'status', '--porcelain').stdout.trim()) die(`${vault} has uncommitted changes. Commit or stash them yourself, then run this again; nothing was written.`);
  const r = gitIn(vault, 'commit', '--allow-empty', '-m', `vault-kit checkpoint before ${step}`);
  if (r.status !== 0) die(`could not make the checkpoint commit (is git user.name / user.email set?): ${r.stderr || r.stdout}`);
  say(`checkpoint: ${gitIn(vault, 'rev-parse', '--short', 'HEAD').stdout.trim()} (vault-kit checkpoint before ${step})`);
}

/** The files a scaffold would add: template files that are missing at their convention path, limited to `only` roles when given. */
function scaffoldItems(vault, only) {
  const conv = readConventions(vault);
  const bad = (only ?? []).filter((r) => !ONLY_ROLES.includes(r));
  if (bad.length) die(`unknown role(s) for --only: ${bad.join(', ')}. Roles: ${ONLY_ROLES.join(', ')}.`);
  const wants = (roles) => !only || roles.some((r) => only.includes(r));
  const items = templateFiles().filter((src) => wants(rolesOf(src))).map((src) => ({ src, target: targetOf(src, conv) })).filter((i) => !existsSync(at(vault, i.target)));
  if (wants(['templates']) && !existsSync(join(vault, '.obsidian', 'templates.json'))) items.push({ src: null, target: TEMPLATES_JSON, text: `${JSON.stringify({ folder: conv.templates })}\n` });
  return items;
}
const nonEmpty = (vault) => existsSync(vault) && readdirSync(vault).length > 0;
const onlyArg = (o) => (o.only ? o.only.split(',').map((x) => x.trim()).filter(Boolean) : undefined);

function planScaffold(o) {
  say('STEP scaffold');
  const vault = vaultArg(o); const only = onlyArg(o); const items = scaffoldItems(vault, only);
  say(`  vault    ${vault}${existsSync(vault) ? '' : ' (will be created)'}`);
  if (items.length && nonEmpty(vault) && !only) say('  STOP     the vault is not empty: name what to add with --only <role,...> (roles: ' + ONLY_ROLES.join(', ') + ')');
  else if (items.length && nonEmpty(vault)) say(existsSync(join(vault, '.git')) ? '  checkpoint  the vault must be clean; an empty "vault-kit checkpoint before scaffold" commit is made first' : '  STOP     the vault is not a git repository: run apply git first');
  for (const i of items) say(`  write    ${i.target}`);
  if (items.length) say(`  record   ${CREATED} (every file written, with sha256, and the practices version set)`);
  say(items.length ? `  ${items.length} file(s) to write, at the paths in ${CONVENTIONS} (defaults where it has none); existing files are never overwritten, moved or renamed.` : '  nothing to write: every file already exists.');
}
function applyScaffold(o) {
  const vault = vaultArg(o); const only = onlyArg(o); const items = scaffoldItems(vault, only);
  if (!items.length) return say('nothing written: every file already exists.');
  if (nonEmpty(vault) && !only) die(`${vault} is not empty. Scaffolding a whole template into an existing vault is refused: name what to add with --only <role,...> (roles: ${ONLY_ROLES.join(', ')}). Nothing was written.`);
  checkpoint(vault, 'scaffold'); mkdirSync(vault, { recursive: true });
  const made = {};
  for (const i of items) {
    const dest = at(vault, i.target); mkdirSync(dirname(dest), { recursive: true });
    const text = i.src ? fill(i.src, readFileSync(join(TEMPLATE, ...i.src.split('/')), 'utf8'), vault) : i.text;
    writeFileSync(dest, text, { flag: 'wx' }); made[i.target] = hashText(text);
    say(`wrote     ${i.target}`);
  }
  recordCreated(vault, (c) => { Object.assign(c.files, made); c.practices = { ...c.practices, ...practiceVersions() }; });
  say(`recorded  ${CREATED}`);
  say(`Next: open the folder as a vault in Obsidian once. The templates folder is already set (${TEMPLATES_JSON}) if it was missing. \`{{private files}}\` in CLAUDE.md is filled by the interview.`);
}

function applyConventions(o) {
  const vault = vaultArg(o); if (!existsSync(vault)) die(`${vault} does not exist.`);
  let cur = {}; try { cur = JSON.parse(readFileSync(join(vault, CONVENTIONS), 'utf8')); } catch { /* none yet */ }
  const next = { ...cur };
  for (const kv of o.sets ?? []) {
    const i = kv.indexOf('='); const role = kv.slice(0, i);
    if (i < 1 || !(role in DEFAULT_CONV)) die(`--set needs <role>=<path> with a role from: ${Object.keys(DEFAULT_CONV).join(', ')}`);
    next[role] = fwd(kv.slice(i + 1));
  }
  const text = JSON.stringify(next, null, 2) + '\n';
  if (existsSync(join(vault, CONVENTIONS)) && readFileSync(join(vault, CONVENTIONS), 'utf8') === text) return say(`unchanged ${CONVENTIONS}`);
  mkdirSync(join(vault, '.vault-kit'), { recursive: true }); writeFileSync(join(vault, CONVENTIONS), text);
  say(`wrote     ${CONVENTIONS}\n${text}Every step now reads these paths; roles not listed keep the vault-kit names.`);
}

// ---- synced vaults ----
const SYNC_DIRS = /^(OneDrive.*|Dropbox.*|Google ?Drive.*|My Drive|iCloud.*|Mobile Documents|com~apple~CloudDocs)$/i;
const pluginNames = (j) => (Array.isArray(j) ? j : j && typeof j === 'object' ? Object.keys(j).filter((k) => j[k]) : []);
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
function syncReason(vault) {
  const parts = vault.split(/[\\/]/); const hit = parts.find((p) => SYNC_DIRS.test(p));
  if (hit) return `the path passes through a synced folder (${hit})`;
  for (let d = vault, prev = ''; d && d !== prev; prev = d, d = dirname(d)) if (existsSync(join(d, '.stfolder'))) return `Syncthing marks ${d} (.stfolder)`;
  if (pluginNames(readJson(join(vault, '.obsidian', 'core-plugins.json'))).includes('sync')) return 'Obsidian Sync is turned on for this vault';
  return null;
}

function planGit(o) {
  say('STEP git');
  const vault = vaultArg(o);
  if (existsSync(join(vault, '.git'))) return say(`  skip     ${vault} is already a git repository`);
  const why = syncReason(vault);
  if (why) say(`  WARNING  ${why}. A .git folder inside a synced vault can break (conflicted or corrupted objects). apply git refuses unless you pass --synced-ok.`);
  say(`  run      git init -b main in ${vault} (no remote, never pushes)`);
  if (!existsSync(join(vault, '.gitignore'))) say('  write    .gitignore (Obsidian workspace files, .trash, .DS_Store)');
  say('  commit   only with --commit (after approval): one commit, `git add --` of the files vault-kit created, by explicit path');
}
function applyGit(o) {
  const vault = vaultArg(o);
  if (!existsSync(vault)) die(`${vault} does not exist; run apply scaffold first.`);
  if (existsSync(join(vault, '.git'))) return say(`already a git repository: ${vault} (nothing changed)`);
  const why = syncReason(vault);
  if (why && !o.syncedOk) die(`${vault}: ${why}. A .git folder inside a synced vault can break. Nothing was changed. Move the vault out of the synced folder, or pass --synced-ok if you accept that.`);
  const git = (...a) => gitIn(vault, ...a);
  let r = git('init', '-b', 'main'); if (r.status !== 0) die(r.stderr);
  say(`git init: ${vault}`);
  if (!existsSync(join(vault, '.gitignore'))) { copyFileSync(join(TEMPLATE, '.gitignore'), join(vault, '.gitignore')); say('wrote     .gitignore'); }
  if (!o.commit) return say('no commit made (pass --commit once the owner approves). No remote added; nothing pushed.');
  const paths = [...new Set([...Object.keys(readCreated(vault).files), CREATED, '.gitignore', '.gitattributes'])].filter((f) => existsSync(at(vault, f)));
  r = git('add', '--', ...paths); if (r.status !== 0) die(r.stderr);
  r = git('commit', '-m', 'Vault scaffold from vault-kit'); if (r.status !== 0) die(`commit failed (is git user.name / user.email set?): ${r.stderr || r.stdout}`);
  say(`committed ${paths.length} file(s) by explicit path. No remote added; nothing pushed.`);
}

// ---- survey ----
const SKIP_DIRS = new Set(['.obsidian', '.git', '.trash', 'node_modules', '.vault-kit']);
function inventory(vault) {
  const md = []; const other = []; const dirs = []; const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const d of readdirSync(at(vault, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name) && !d.name.startsWith('.')) { dirs.push(r); stack.push(r); } } else if (d.isFile()) (d.name.endsWith('.md') ? md : other).push(r);
    }
  }
  return { md: md.sort(), other: other.sort(), dirs: dirs.sort() };
}

function survey(o) {
  const vault = vaultArg(o); const exists = existsSync(vault) && statSync(vault).isDirectory();
  const ids = [...readFileSync(pluginFile('practices.md'), 'utf8').matchAll(/^## \d+\. (\S+)/gm)].map((m) => m[1]);
  const report = { vault, exists, obsidian: false, git: false, notes: 0, topFolders: [], practices: [], missingTemplates: [], synced: null, obsidianSettings: {}, suggestedConventions: {} };
  if (!exists) { report.practices = ids.map((id) => ({ id, status: 'missing', detected: false })); report.missingTemplates = templateFiles(); return report; }
  const { md, other, dirs } = inventory(vault);
  const conv = readConventions(vault); const hasConv = existsSync(join(vault, CONVENTIONS));
  const text = (f) => { try { return readFileSync(at(vault, f), 'utf8'); } catch { return ''; } };
  const base = (f) => basename(f, '.md');
  const named = (re) => md.find((f) => re.test(base(f)));
  const router = ['CLAUDE.md', 'AGENTS.md'].find((f) => existsSync(join(vault, f))); const rt = router ? text(router) : '';
  const says = (re) => (re.test(rt) ? router : undefined);
  const sample = md.slice(0, 400); const bodies = sample.map((f) => [f, text(f).slice(0, 6000)]);
  const skill = (n) => [join(vault, '.claude', 'skills'), join(HOME, '.claude', 'skills')].map((d) => join(d, n)).find((p) => existsSync(p));
  const core = pluginNames(readJson(join(vault, '.obsidian', 'core-plugins.json'))); const community = pluginNames(readJson(join(vault, '.obsidian', 'community-plugins.json')));
  const tj = readJson(join(vault, '.obsidian', 'templates.json'))?.folder;
  const templater = readJson(join(vault, '.obsidian', 'plugins', 'templater-obsidian', 'data.json'))?.templates_folder;
  const hasDataview = bodies.filter(([, b]) => /```dataview/i.test(b)); const bases = other.filter((f) => f.endsWith('.base'));
  const roleFile = (role) => (existsSync(at(vault, conv[role])) ? conv[role] : undefined);
  const hit = (evidence, equivalent) => (evidence ? { status: equivalent ? 'equivalent' : 'present', evidence, ...(equivalent ? { equivalent } : {}) } : null);
  const rootNotes = md.filter((f) => !f.includes('/'));
  const links = (f) => (text(f).match(/\[\[[^\]]+\]\]/g) ?? []).length;
  const hubs = rootNotes.map((f) => [f, links(f)]).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
  const archiveDir = dirs.find((d) => d === conv.archive) ?? null;
  const archiveAlt = dirs.find((d) => /(^|[\s_-])archive$/i.test(basename(d)));
  const dirNamed = (re) => dirs.find((d) => re.test(basename(d)));
  const mapName = conv.maps.replace(/\.md$/i, '');
  const maps = md.filter((f) => base(f) === mapName);
  const moc = md.filter((f) => /(^|[\s_-])moc$|map of content/i.test(base(f)));
  const folderNotes = md.filter((f) => f.includes('/') && base(f) === basename(dirname(f)));
  const idxSub = md.filter((f) => f.includes('/') && /^_?index$/i.test(base(f)));
  const typed = (re) => bodies.filter(([, b]) => new RegExp(`^---\\n(?:.*\\n)*?${re}\\s*:\\s*\\S`).test(b)).map(([f]) => f);
  const D = {
    'router-claude-md': () => hit(existsSync(join(vault, 'CLAUDE.md')) && 'CLAUDE.md') ?? hit(router, 'AGENTS.md'),
    'approval-tiers': () => hit(/tier/i.test(rt) && router) ?? hit(/approval|permission|ask (me )?before|confirm before/i.test(rt) && router, 'approval rules in the router'),
    'archive-not-delete': () => hit(archiveDir) ?? hit(archiveAlt, `archive folder "${archiveAlt ? basename(archiveAlt) : ''}"`) ?? hit(/archive/i.test(rt) && router, 'archive rule in the router'),
    'folder-maps': () => hit(maps.length >= 2 && maps.slice(0, 2).join(', ')) ?? hit(moc.length >= 1 && moc.slice(0, 2).join(', '), 'MOC notes') ?? hit(folderNotes.length >= 2 && folderNotes.slice(0, 2).join(', '), 'folder notes')
      ?? hit(idxSub.length >= 2 && idxSub.slice(0, 2).join(', '), 'index notes per folder') ?? hit(bases.length >= 1 && bases[0], 'Bases index') ?? hit(hasDataview.length >= 1 && hasDataview[0][0], 'Dataview index'),
    'note-templates': () => hit(dirs.includes(conv.templates) && conv.templates) ?? hit(tj && dirs.includes(fwd(tj)) && fwd(tj), 'folder set in .obsidian/templates.json')
      ?? hit(templater && dirs.includes(fwd(templater)) && fwd(templater), 'Templater folder setting') ?? hit(dirNamed(/^_?templates?$/i), 'folder named Templates'),
    'home-note': () => hit(roleFile('home')) ?? hit(rootNotes.find((f) => /^(index|home|readme|dashboard|start here)$/i.test(base(f))), 'root note') ?? hit(hubs[0]?.[0], 'root note with the most links'),
    'goals-document': () => hit(roleFile('goals')) ?? hit(named(/goals?|mission|about.?me|north.?star/i), 'goals/mission note'),
    'lessons-log': () => hit(roleFile('lessons')) ?? hit(named(/lessons|learnings?|mistakes|retro/i), 'learnings/retro note'),
    'claude-notes': () => hit(roleFile('claude-notes')) ?? hit(named(/notes from claude|claude notes|claude memory|ai notes/i), 'notes kept for Claude'),
    'current-state-note': () => hit(roleFile('current-state')) ?? hit(named(/current state|vault stats|status dashboard/i), 'status note'),
    'note-types-frontmatter': () => hit(typed('type').length >= 3 && typed('type').slice(0, 3).join(', ')) ?? hit(typed('(?:category|kind|class|note-type|noteType)').length >= 3 && typed('(?:category|kind|class|note-type|noteType)').slice(0, 3).join(', '), 'category/kind frontmatter'),
    'link-first-mention': () => hit(says(/wikilink|first mention/i)) ?? hit(bodies.reduce((n, [, b]) => n + (b.match(/\[\[[^\]]+\]\]/g) ?? []).length, 0) >= 20 && md[0], 'wikilinks used throughout'),
    'volatile-facts-generated': () => hit(says(/generated/i)) ?? hit(roleFile('current-state')) ?? hit(hasDataview[0]?.[0] ?? bases[0], 'Dataview/Bases views'),
    'large-note-rule': () => hit(says(/large notes|first 40 lines|too big to read/i)),
    'decision-log': () => hit(named(/^decisions$/i)) ?? hit(dirNamed(/^(adrs?|decisions)$/i), 'decision folder') ?? hit(named(/^adr[-_ ]?\d/i), 'ADR notes')
      ?? hit(bodies.find(([, b]) => /^#+\s*decisions?\b/im.test(b))?.[0], 'decisions section'),
    'progress-start-here': () => hit(md.find((f) => /^progress$/i.test(base(f)) && /start here/i.test(text(f)))) ?? hit(bodies.find(([f, b]) => /project/i.test(dirname(f)) && /^#+\s*(start here|status|next steps?)\b/im.test(b))?.[0], 'status heading in project notes'),
    'vault-in-git': () => hit(existsSync(join(vault, '.git')) && '.git'),
    'diff-before-apply': () => hit(skill('vault-change')) ?? hit(says(/\bdiff\b/i), 'diff step in the router'),
    'session-handover': () => hit(skill('session-handover')) ?? hit(says(/handover|wrap up|end of (the )?session/i), 'handover step in the router') ?? hit(named(/handover/i), 'handover note'),
    'subagents-draft-outside': () => hit(says(/subagent/i)),
    'repo-maps': () => hit(Object.keys(readConfig()?.maps ?? {}).length > 0 && configPath()),
  };
  report.obsidian = existsSync(join(vault, '.obsidian')); report.git = existsSync(join(vault, '.git')); report.notes = md.length;
  report.topFolders = readdirSync(vault, { withFileTypes: true }).filter((d) => d.isDirectory() && !SKIP_DIRS.has(d.name) && !d.name.startsWith('.')).map((d) => d.name).sort();
  report.practices = ids.map((id) => { const r = D[id]?.() ?? { status: 'missing' }; return { id, ...r, detected: r.status !== 'missing' }; });
  report.missingTemplates = missingForRoles(vault);
  report.synced = syncReason(vault);
  report.obsidianSettings = { templatesFolder: tj ?? null, templaterFolder: templater ?? null, corePlugins: core, communityPlugins: community, dataview: community.includes('dataview'), bases: core.includes('bases') };
  report.conventionsFile = hasConv;
  const sc = {}; const set = (role, v) => { if (v && !hasConv) sc[role] = v; };
  const ev = (id) => report.practices.find((p) => p.id === id);
  if (ev('archive-not-delete').equivalent) set('archive', archiveAlt);
  if (ev('note-templates').equivalent) set('templates', tj ? fwd(tj) : templater ? fwd(templater) : dirNamed(/^_?templates?$/i));
  for (const [id, role] of [['home-note', 'home'], ['goals-document', 'goals'], ['lessons-log', 'lessons'], ['claude-notes', 'claude-notes'], ['current-state-note', 'current-state']]) if (ev(id).equivalent) set(role, ev(id).evidence);
  set('projects', !existsSync(at(vault, conv.projects)) && dirNamed(/projects?$/i)); set('knowledge', !existsSync(at(vault, conv.knowledge)) && dirNamed(/knowledge|resources?|zettel|notes$/i)); set('ideas', !existsSync(at(vault, conv.ideas)) && dirNamed(/ideas?|inbox/i));
  report.suggestedConventions = sc;
  const rec = readCreated(vault).practices ?? {}; const cur = practiceVersions();
  report.practicesVersion = { recorded: rec, current: cur };
  report.newOrUpdated = Object.keys(cur).filter((id) => !(id in rec) || cur[id] > rec[id]);
  return report;
}
/** Template files absent from this vault at their convention paths (info only; scaffold decides what it writes). */
const missingForRoles = (vault) => scaffoldItems(vault, undefined).map((i) => i.target);

// ---------- guard (real enforcement in the vault's own project settings) ----------
const HOOK_MARK = 'vault-guard.py';
const ALLOW = ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(ls:*)', 'Bash(grep:*)', 'Bash(find:*)'];
// Edit(...) also covers the Write tool; Claude Code warns that a Write(path) rule never matches.
const denyRules = (privs, vault) => (privs ?? []).flatMap((p) => {
  const abs = resolve(vault, expand(p)); const fwd = (x) => x.split(/[\\/]/).join('/');
  const rel = relative(vault, abs); const inVault = rel !== '' && !rel.startsWith('..') && !/^([A-Za-z]:|[\\/])/.test(rel);
  const base = inVault ? `./${fwd(rel)}` : (abs.startsWith(HOME) ? `~${fwd(abs.slice(HOME.length))}` : `/${fwd(abs)}`);
  return ['Read', 'Edit'].flatMap((t) => [`${t}(${base})`, `${t}(${base}/**)`]);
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
    const cmd = `uv run -q --script "${join(PLUGIN, 'tools', 'vault-guard.py')}" "${vault}"`;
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
  const archive = readConventions(vault).archive; const dest = at(vault, `${archive}/vault-kit-undo-${today()}`);
  const moved = []; const kept = [];
  for (const [f, hash] of Object.entries(c.files)) {
    const src = at(vault, f);
    if (!existsSync(src)) { delete c.files[f]; continue; }
    if (hashText(readFileSync(src)) !== hash) { kept.push(f); continue; }
    const to = join(dest, ...f.split('/')); mkdirSync(dirname(to), { recursive: true }); renameSync(src, to); moved.push(f); delete c.files[f];
  }
  if ((c.timers ?? []).length) { applySchedule({ every: 'off', noEnable: o.noEnable }); c.timers = []; }
  mkdirSync(join(vault, '.vault-kit'), { recursive: true }); writeFileSync(join(vault, CREATED), JSON.stringify(c, null, 2) + '\n');
  for (const f of moved) say(`moved     ${f} -> ${archive}/vault-kit-undo-${today()}/${f}`);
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
const TASK = 'vault-kit-maps';
const BUILD = join(PLUGIN, 'tools', 'build-maps.py');
const win = () => process.platform === 'win32';
function scheduleFiles(every) {
  if (win()) return [];
  const cal = every === 'daily' ? 'daily' : 'weekly';
  return [
    [join(UNIT, 'vault-kit-maps.service'), `# ${MARK}\n[Unit]\nDescription=Rebuild vault-kit repo maps\n\n[Service]\nType=oneshot\nEnvironment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin\nExecStart=/usr/bin/env uv run -q --script ${BUILD}\n`],
    [join(UNIT, 'vault-kit-maps.timer'), `# ${MARK}\n[Unit]\nDescription=Rebuild vault-kit repo maps (${cal})\n\n[Timer]\nOnCalendar=${cal}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`],
  ];
}
/** schtasks argument arrays (no shell). /TR is one argument: the uv path and the script path are each quoted so spaces survive. */
function schtasksCreate(every, uvPath = 'uv') {
  const tr = `"${uvPath}" run -q --script "${BUILD}"`;
  return ['schtasks', '/Create', '/TN', TASK, '/SC', every === 'daily' ? 'DAILY' : 'WEEKLY', ...(every === 'daily' ? [] : ['/D', 'MON']), '/ST', '09:00', '/TR', tr, '/F'];
}
const schtasksDelete = () => ['schtasks', '/Delete', '/TN', TASK, '/F'];
const uvPath = () => findProgram('uv', { pathVar: [BIN, PREFIX, process.env.PATH ?? ''].join(win() ? ';' : ':') }) ?? 'uv';
const showArgv = (a) => a.map((x) => (/[\s"]/.test(x) ? `"${x.replace(/"/g, '\\"')}"` : x)).join(' ');
function planSchedule(o) {
  const every = o.every ?? 'weekly'; say('STEP schedule');
  if (!['weekly', 'daily', 'off'].includes(every)) die('--every must be weekly, daily or off.');
  if (win()) {
    say(`  run      ${showArgv(every === 'off' ? schtasksDelete() : schtasksCreate(every, uvPath()))}`);
    say(`  argv     ${JSON.stringify(every === 'off' ? schtasksDelete() : schtasksCreate(every, uvPath()))}`);
    say('  note     Windows Task Scheduler is written but untested; the task runs as you, only while you are logged on. `off` deletes only the task named vault-kit-maps.');
  } else if (every === 'off') {
    for (const [f] of scheduleFiles('weekly')) say(`  remove   ${f} (only if it carries the vault-kit marker)`);
  } else {
    for (const [f, text] of scheduleFiles(every)) say(`  write    ${f}:\n${text.replace(/^/gm, '           ')}`);
    say('  run      systemctl --user daemon-reload && systemctl --user enable --now vault-kit-maps.timer');
  }
  say('  note     the schedule records this plugin folder; run apply schedule again after a plugin update moves it.');
}
function applySchedule(o) {
  const every = o.every; if (!['weekly', 'daily', 'off'].includes(every)) die('apply schedule needs --every weekly|daily|off.');
  const ctl = (c) => { if (!o.noEnable) { const r = sh(c); say(`  $ ${c}${r.ok ? '' : `  -> ${r.out.slice(0, 120)}`}`); } };
  if (win()) {
    const a = every === 'off' ? schtasksDelete() : schtasksCreate(every, uvPath());
    if (o.noEnable) return say(`would run: ${showArgv(a)}`);
    const r = run(a[0], a.slice(1)); say(`${showArgv(a)}\n${r.out}`); if (!r.ok) die('schtasks failed (see above).');
  } else {
    const files = scheduleFiles(every === 'off' ? 'weekly' : every);
    if (every === 'off') {
      ctl('systemctl --user disable --now vault-kit-maps.timer');
      for (const [f] of files) if (existsSync(f)) { if (readFileSync(f, 'utf8').includes('vault-kit managed')) { rmSync(f); say(`removed   ${f}`); } else say(`kept      ${f} (not created by vault-kit)`); }
      ctl('systemctl --user daemon-reload');
      return;
    }
    for (const [f, text] of files) {
      if (existsSync(f) && readFileSync(f, 'utf8') === text) { say(`unchanged ${f}`); continue; }
      if (existsSync(f) && !readFileSync(f, 'utf8').includes('vault-kit managed')) die(`${f} exists and was not made by vault-kit; refusing to overwrite.`);
      mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); say(`wrote     ${f}`);
    }
    ctl('systemctl --user daemon-reload'); ctl('systemctl --user enable --now vault-kit-maps.timer');
  }
  try { const v = vaultArg(o); if (existsSync(join(v, CREATED))) recordCreated(v, (c) => { c.timers = win() ? [TASK] : ['vault-kit-maps.timer']; }); } catch { /* no vault known: nothing recorded */ }
  say('Maps will rebuild on that schedule. The schedule records this plugin folder; run this again after a plugin update moves it.');
}

// ---------- main ----------
const [cmd, step, ...rest] = process.argv.slice(2);
if (cmd === 'preflight') await preflight();
else if (cmd === 'survey') {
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
  if (step === 'repo-pointer') repoPointer(o, false); else if (step === 'conventions') say(`STEP conventions\n  write ${CONVENTIONS} (role -> path) in the vault; every step reads it`); else say('STEP undo\n  moves the files vault-kit created (listed in .vault-kit/created.json) that are unchanged into <archive folder>/vault-kit-undo-<date>/ (the archive folder from conventions.json, default 99 Archive), keeps and lists edited ones, removes the timer, deletes nothing.');
} else if (cmd === 'apply' && APPLY_ONLY.includes(step)) {
  if (step === 'undo') applyUndo(parseArgs(rest)); else if (step === 'conventions') applyConventions(parseArgs(rest)); else repoPointer(parseArgs(rest), true);
} else if (cmd === 'apply' && STEPS.includes(step)) {
  if (step === 'install') await applyInstall();
  else if (step === 'vault') applyVault(rest);
  else if (step === 'scaffold') applyScaffold(parseArgs(rest));
  else if (step === 'git') applyGit(parseArgs(rest));
  else if (step === 'guard') applyGuard(parseArgs(rest));
  else if (step === 'schedule') applySchedule(parseArgs(rest));
  else process.exit(execInherit(process.execPath, [pluginFile('scripts', 'check.mjs')]));
} else die('usage: setup.mjs survey --vault <path> | preflight | plan [step] | apply <install|vault|scaffold|git|guard|schedule|undo|repo-pointer|conventions|verify> [options]');
