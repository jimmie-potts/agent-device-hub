// Exercise the delivered entry from a simulated Mac terminal. Only the fixture binary is substituted.
import child from 'node:child_process';
import fs from 'node:fs/promises';
import {constants, realpathSync, writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

Object.defineProperty(process, 'platform', {value: 'darwin'});
for (const stream of [process.stdin, process.stdout]) Object.defineProperty(stream, 'isTTY', {value: true});
const [selected, producer] = process.argv.slice(2);
const target = realpathSync(selected);
const script = fileURLToPath(new URL('./codex-cli.mjs', import.meta.url));
if (process.env.SCENARIO !== 'shim') {
  for (const method of ['spawn', 'spawnSync']) {
    const start = child[method];
    child[method] = (file, args, options) => file === target
      ? start(process.execPath, [script, ...args], options) : start(file, args, options);
  }
  const exec = process.execve;
  process.execve = (file, argv, env) => file === selected
    ? exec(process.execPath, [process.execPath, script, ...argv.slice(1)], env) : exec(file, argv, env);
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
