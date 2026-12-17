// Exercise the delivered entry from a simulated Mac terminal. Only the fixture binary is substituted.
import child from 'node:child_process';
import tty from 'node:tty';
import fs from 'node:fs/promises';
import {constants, realpathSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

Object.defineProperty(process, 'platform', {value: 'darwin'});
tty.isatty = fd => fd === 0 || fd === 1;
const [selected, producer] = process.argv.slice(2);
const target = realpathSync(selected);
const script = fileURLToPath(new URL('./codex-cli.mjs', import.meta.url));
if (process.env.SCENARIO !== 'shim') {
  for (const method of ['spawn', 'spawnSync']) {
    const start = child[method];
    child[method] = (file, args, options) => file === target || (file === selected && args[0] === '--no-alt-screen')
      ? start(process.execPath, [script, ...args], options) : start(file, args, options);
  }
}

if (process.env.SCENARIO.startsWith('stalled')) {
  const stalled = process.env.SCENARIO === 'stalled' ? producer : join(process.env.HOME, 'receipt.json');
  const original = fs.open;
  fs.open = (path, ...args) => {
    if (path !== stalled) return original(path, ...args);
    writeFileSync(join(process.env.HOME, 'reading'), '');
    return original(join(process.env.HOME, 'stalled-read'), constants.O_RDONLY);
  };
}
syncBuiltinESMExports();
