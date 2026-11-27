#!/usr/bin/env node
// Launcher: node run.mjs <program> [args...]
// Finds the program on PATH the way the platform does (Windows: .cmd, .exe, then bare; npm installs .cmd shims there that
// plain spawn cannot start), starts it with stdio inherited (so MCP and hook JSON flow through), forwards signals and exit code.
// Also exports the helpers check.mjs and setup.mjs use for every external program call.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import * as nodePath from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const P = (platform = process.platform) => (platform === 'win32' ? nodePath.win32 : nodePath.posix);
const WIN_EXTS = ['.cmd', '.exe', '.bat', ''];
const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };

/** Absolute path of `name` on the given PATH, or null. `exists` is injectable for tests. */
export function findProgram(name, { platform = process.platform, pathVar = process.env.PATH ?? process.env.Path ?? '', exists = isFile } = {}) {
  const p = P(platform); const exts = platform === 'win32' ? WIN_EXTS : [''];
  const hasDir = /[\\/]/.test(name);
  const dirs = hasDir ? [''] : pathVar.split(platform === 'win32' ? ';' : ':').filter(Boolean).map((d) => d.replace(/^"|"$/g, ''));
  for (const d of dirs) for (const x of exts) {
    const f = hasDir ? p.normalize(name) + x : p.join(d, name + x);
    if (exists(f)) return f;
  }
  return null;
}

const winQuote = (a) => (/^[\w.\-:\\/=@+,]+$/.test(a) ? a : `"${a.replace(/"/g, '""')}"`);

/** { file, args, options } that start `exe` with `args` without a shell on POSIX; through cmd.exe for .cmd/.bat shims on Windows. */
export function buildSpawn(exe, args, platform = process.platform, env = process.env) {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(exe)) {
    return { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${[exe, ...args].map(winQuote).join(' ')}"`], options: { windowsVerbatimArguments: true } };
  }
  return { file: exe, args, options: {} };
}

/** Split a command string into argv. Double quotes group; nothing else is special. */
export function parseCommand(s) {
  return [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

/** Run to completion. Returns { ok, out, status }. `extraPath` folders are searched first. */
export function exec(program, args = [], { input, cwd, env = process.env, extraPath = [], timeout = 300000, platform = process.platform } = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const pathVar = [...extraPath, env.PATH ?? env.Path ?? ''].filter(Boolean).join(sep);
  const exe = findProgram(program, { platform, pathVar });
  if (!exe) return { ok: false, out: `${program}: not found on PATH`, status: 127 };
  const b = buildSpawn(exe, args, platform, env);
  const r = spawnSync(b.file, b.args, { ...b.options, encoding: 'utf8', input, cwd, timeout, env: { ...env, PATH: pathVar } });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || (r.error ? String(r.error.message) : ''), status: r.status ?? 1 };
}

/** Run with the terminal attached (long builds). Returns the exit status. */
export function execInherit(program, args = [], { cwd, env = process.env, extraPath = [], platform = process.platform } = {}) {
  const pathVar = [...extraPath, env.PATH ?? env.Path ?? ''].filter(Boolean).join(platform === 'win32' ? ';' : ':');
  const exe = findProgram(program, { platform, pathVar });
  if (!exe) { console.error(`${program}: not found on PATH`); return 127; }
  const b = buildSpawn(exe, args, platform, env);
  return spawnSync(b.file, b.args, { ...b.options, stdio: 'inherit', cwd, env: { ...env, PATH: pathVar } }).status ?? 1;
}

function main() {
  const [program, ...args] = process.argv.slice(2);
  if (!program) { console.error('usage: node run.mjs <program> [args...]'); process.exit(2); }
  const exe = findProgram(program);
  if (!exe) { console.error(`vault-kit run.mjs: ${program} not found on PATH`); process.exit(127); }
  const b = buildSpawn(exe, args);
  const child = spawn(b.file, b.args, { ...b.options, stdio: 'inherit' });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => child.kill(sig));
  child.on('error', (e) => { console.error(`vault-kit run.mjs: ${program}: ${e.message}`); process.exit(126); });
  child.on('exit', (code, signal) => { if (signal) process.kill(process.pid, signal); else process.exit(code ?? 1); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
