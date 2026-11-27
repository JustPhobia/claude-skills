// Imported first by check.mjs and setup.mjs. `--platform win32|linux` (a flag of those scripts only, never of run.mjs)
// makes the scripts behave as on that platform, so `plan` and `check --dry` can show Windows commands on Linux.
const i = process.argv.indexOf('--platform');
if (i > 0) {
  const p = process.argv[i + 1];
  if (!['win32', 'linux'].includes(p)) { console.error('--platform must be win32 or linux'); process.exit(1); }
  Object.defineProperty(process, 'platform', { value: p });
  process.argv.splice(i, 2);
}
