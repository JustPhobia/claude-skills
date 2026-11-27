#!/usr/bin/env node
// Self-test for the Windows code paths. It cannot start Windows, so it checks what the scripts would run:
// the launcher with a simulated platform and a fake PATH, and setup/check run with `--platform win32` and a fake Windows HOME.
// Prints "selftest ok" or the failed assertions. Writes only inside a temp folder it removes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSpawn, findProgram, parseCommand } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)); const PLUGIN = join(HERE, '..');
let n = 0; const check = (name, fn) => { fn(); n++; };

// --- launcher: fake PATH, simulated Windows ---
const npm = 'C:\\Profiles\\Test User\\AppData\\Roaming\\npm'; const bin = 'C:\\Profiles\\Test User\\.local\\bin';
const PATH = `${bin};${npm};C:\\Windows\\System32`;
const files = new Set([`${npm}\\codegraph.cmd`, `${npm}\\codegraph`, `${bin}\\rtk.exe`, `${npm}\\context-mode.cmd`, 'C:\\Windows\\System32\\tar.exe', `${bin}\\bare`]);
const find = (name) => findProgram(name, { platform: 'win32', pathVar: PATH, exists: (f) => files.has(f) });
check('cmd shim wins over bare file', () => assert.equal(find('codegraph'), `${npm}\\codegraph.cmd`));
check('exe found in an earlier folder', () => assert.equal(find('rtk'), `${bin}\\rtk.exe`));
check('bare name last', () => assert.equal(find('bare'), `${bin}\\bare`));
check('missing is null', () => assert.equal(find('nothing'), null));
check('explicit path gets an extension tried', () => assert.equal(findProgram(`${bin}\\rtk`, { platform: 'win32', pathVar: '', exists: (f) => files.has(f) }), `${bin}\\rtk.exe`));
check('linux search uses colons and no extensions', () => assert.equal(findProgram('git', { platform: 'linux', pathVar: '/x:/usr/bin', exists: (f) => f === '/usr/bin/git' }), '/usr/bin/git'));
check('cmd shim is started through cmd.exe, verbatim, quoted', () => {
  const b = buildSpawn(`${npm}\\codegraph.cmd`, ['serve', '--mcp', 'a b'], 'win32', { ComSpec: 'C:\\Windows\\System32\\cmd.exe' });
  assert.equal(b.file, 'C:\\Windows\\System32\\cmd.exe'); assert.deepEqual(b.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(b.args[3], `""${npm}\\codegraph.cmd" serve --mcp "a b""`);
  assert.equal(b.options.windowsVerbatimArguments, true);
});
check('exe is started directly', () => { const b = buildSpawn(`${bin}\\rtk.exe`, ['hook', 'claude'], 'win32'); assert.equal(b.file, `${bin}\\rtk.exe`); assert.deepEqual(b.args, ['hook', 'claude']); });
check('parseCommand keeps quoted words', () => assert.deepEqual(parseCommand('uv run --script "C:\\a b\\c.py" selftest'), ['uv', 'run', '--script', 'C:\\a b\\c.py', 'selftest']));

// --- plugin files: hooks call rtk and uv directly (real .exe on Windows, no Node start per call); MCP servers go through run.mjs for npm .cmd shims ---
const text = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');
check('hooks call rtk/uv directly, servers go through run.mjs', () => {
  const hooks = JSON.parse(text('hooks', 'hooks.json')); const mcp = JSON.parse(text('.mcp.json'));
  for (const g of Object.values(hooks.hooks).flat()) for (const h of g.hooks) assert.match(h.command, /^(rtk hook claude|uv run -q --script ")/);
  for (const s of Object.values(mcp.mcpServers)) { assert.equal(s.command, 'node'); assert.match(s.args[0], /run\.mjs$/); }
});
check('no python3, no which in scripts, hooks or tooling', () => {
  for (const f of [['hooks', 'hooks.json'], ['tooling.json'], ['scripts', 'setup.mjs'], ['scripts', 'check.mjs'], ['scripts', 'run.mjs']]) assert.doesNotMatch(text(...f), /python3 -I|\bwhich\b/, f.join('/'));
});

// --- setup and check as Windows, with a fake Windows profile that has a space in it ---
const tmp = mkdtempSync(join(tmpdir(), 'vk-selftest-')); const env = { ...process.env, HOME: 'C:\\Profiles\\Test User', USERPROFILE: 'C:\\Profiles\\Test User', VAULT_KIT_CONFIG: join(tmp, 'none.json') };
const node = (args) => spawnSync(process.execPath, args, { env, encoding: 'utf8' });
try {
  check('plan schedule weekly (win32)', () => {
    const o = node([join(HERE, 'setup.mjs'), 'plan', 'schedule', '--every', 'weekly', '--platform', 'win32']).stdout;
    const argv = JSON.parse(o.match(/argv\s+(\[.*\])/)[1]);
    assert.deepEqual(argv.slice(0, 7), ['schtasks', '/Create', '/TN', 'vault-kit-maps', '/SC', 'WEEKLY', '/D']);
    const tr = argv[argv.indexOf('/TR') + 1]; assert.match(tr, /^"[^"]+" run -q --script ".*build-maps\.py"$/); assert.equal(argv.at(-1), '/F');
  });
  check('plan schedule daily has no /D', () => assert.ok(!JSON.parse(node([join(HERE, 'setup.mjs'), 'plan', 'schedule', '--every', 'daily', '--platform', 'win32']).stdout.match(/argv\s+(\[.*\])/)[1]).includes('/D')));
  check('plan schedule off deletes only vault-kit-maps', () => assert.deepEqual(JSON.parse(node([join(HERE, 'setup.mjs'), 'plan', 'schedule', '--every', 'off', '--platform', 'win32']).stdout.match(/argv\s+(\[.*\])/)[1]), ['schtasks', '/Delete', '/TN', 'vault-kit-maps', '/F']));
  check('apply schedule on win32 would run schtasks', () => assert.equal(node([join(HERE, 'setup.mjs'), 'apply', 'schedule', '--every', 'weekly', '--no-enable', '--platform', 'win32']).stdout.startsWith('would run: schtasks /Create'), true));
  check('check --dry builds Windows paths', () => {
    const o = node([join(HERE, 'check.mjs'), '--dry', '--platform', 'win32']).stdout;
    assert.match(o, /platform win32; HOME C:\\Profiles\\Test User/); assert.match(o, /extra PATH C:\\Profiles\\Test User\\\.local\\bin;C:\\Profiles\\Test User\\\.local/);
    assert.match(o, /codegraph\s+codegraph --version/); assert.match(o, /rtk-rewrite\s+"C:\\Profiles\\Test User\\\.local\\bin\\rtk" hook claude/);
  });
  check('plan guard --hook (win32) runs vault-guard through uv', () => {
    const v = join(tmp, 'v'); mkdirSync(v);
    const o = node([join(HERE, 'setup.mjs'), 'plan', 'guard', '--vault', v, '--hook', '--platform', 'win32']).stdout;
    assert.match(o, /uv run -q --script \\"[^"]*vault-guard\.py\\"/); assert.doesNotMatch(o, /run\.mjs/);
  });
  // --- synced vaults: git is refused without --synced-ok ---
  check('synced vault is refused', () => {
    const v = join(tmp, 'OneDrive - Test', 'vault'); mkdirSync(v, { recursive: true });
    const r = node([join(HERE, 'setup.mjs'), 'apply', 'git', '--vault', v]);
    assert.notEqual(r.status, 0); assert.match(r.stderr, /synced/i);
    const st = join(tmp, 'sync', 'vault'); mkdirSync(join(tmp, 'sync', '.stfolder'), { recursive: true }); mkdirSync(st);
    assert.match(node([join(HERE, 'setup.mjs'), 'apply', 'git', '--vault', st]).stderr, /Syncthing/);
    mkdirSync(join(st, '.obsidian'), { recursive: true });
  });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(`selftest ok (${n} checks)`);
