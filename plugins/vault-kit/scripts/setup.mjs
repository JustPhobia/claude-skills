#!/usr/bin/env node
// vault-kit setup. Steps: install, vault, verify. (Hooks and MCP servers ship inside the plugin; nothing edits settings.json.)
//   node setup.mjs plan [step]            print every action (and the settings.json diff); changes nothing
//   node setup.mjs apply <step> [options] do one step; running it again changes nothing once it is done
//   options for `vault`: --vault <path>  --maps-dir <path>  --map <name>=<repo>[:<notes folder>,...] (repeatable)
// Never installs Obsidian, Node or uv: it stops and prints how to get them.
import { spawnSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  BIN, HOME, PATH_FIX, PLUGIN, configPath, duplicates, expand, installCmds, onPath, readConfig, runCheck, sh, sha256, tooling,
} from './check.mjs';

const STEPS = ['install', 'vault', 'verify'];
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

// ---------- main ----------
const [cmd, step, ...rest] = process.argv.slice(2);
if (cmd === 'plan') {
  const todo = step && STEPS.includes(step) ? [step] : STEPS;
  const args = step && STEPS.includes(step) ? rest : [step, ...rest].filter(Boolean);
  if (todo.includes('install')) planInstall();
  if (todo.includes('vault')) { if (args.length || readConfig()) planVault(args); else say('STEP vault\n  needs --vault <path> and --map <name>=<repo> (not planned without them)'); }
  if (todo.includes('verify')) say('STEP verify\n  run node scripts/check.mjs (report only)');
  say('\nPlugin-provided (no step): hooks/hooks.json and .mcp.json switch on with the plugin; restart Claude Code after enabling it.');
  if (!onPath('rtk')) say(`WARNING: rtk is not on PATH; the plugin calls programs by name. ${PATH_FIX}`);
  for (const w of duplicates(sh('claude mcp list').out)) say(`WARNING: ${w}`);
  say('\nPlan only: nothing was changed.');
} else if (cmd === 'apply' && STEPS.includes(step)) {
  if (step === 'install') await applyInstall();
  else if (step === 'vault') applyVault(rest);
  else process.exit(spawnSync(process.execPath, [join(PLUGIN, 'scripts', 'check.mjs')], { stdio: 'inherit' }).status ?? 1);
} else die('usage: setup.mjs plan [step] | setup.mjs apply <install|vault|verify> [options]');
