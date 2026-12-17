#!/usr/bin/env node
// Explicit selection only. Unsupported invocations keep native arguments and descriptors.
import {spawn} from 'node:child_process';
import {closeSync, constants, fstatSync, openSync, readSync, statSync, writeSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {isatty} from 'node:tty';

const [native, producer, ...args] = process.argv.slice(2);
if (!native || !isAbsolute(native) || !producer || !isAbsolute(producer) || native === process.argv[1]) {
  process.stderr.write('Usage: node codex-with-cli.mjs <absolute codex> <absolute producer.json> [codex arguments...]\n');
  process.exit(2);
}
const env = {...process.env};
delete env.BUNNY_CODEX_OBSERVER_PID;
delete env.BUNNY_CODEX_LIFECYCLE_PRODUCER;

// Some execvp implementations retry an unrecognized executable with /bin/sh.
// Accept native binaries and explicit interpreter scripts, never bare command text.
function hasExecutableHeader() {
  const file = openSync(native, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const selected = fstatSync(file, {bigint: true});
    const launcher = statSync(process.argv[1], {bigint: true});
    if (!selected.isFile() || (selected.dev === launcher.dev && selected.ino === launcher.ino)) return false;
    const bytes = Buffer.alloc(512);
    const header = bytes.subarray(0, readSync(file, bytes));
    const newline = header.indexOf(10);
    if (header[0] === 35 && header[1] === 33) {
      const interpreter = header.subarray(0, newline);
      return newline > 0 && !interpreter.includes(0) && /^#![ \t]*\/\S+(?:[ \t][^\r]*)?$/.test(interpreter.toString());
    }
    // Mach-O, universal Mach-O or ELF. An invalid image still has to pass the OS loader.
    return header.length >= 32 && [0xcffaedfe, 0xfeedfacf, 0xcafebabe, 0xcafebabf, 0x7f454c46].includes(header.readUInt32BE());
  } finally {closeSync(file);}
}

function delegate(finish) {
  const refuse = () => {
    try {writeSync(2, 'Could not start the selected Codex executable.\n');} catch { /* Closed stderr. */ }
    finish(127, null);
  };
  let child;
  try {
    if (!hasExecutableHeader()) return refuse();
    child = spawn(native, args, {env, stdio: 'inherit', shell: false});
  } catch {return refuse();}

  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
  const forward = signal => {child.kill(signal);};
  const detach = () => {for (const signal of signals) process.removeListener(signal, forward);};
  for (const signal of signals) process.on(signal, forward);
  child.on('error', () => {
    if (!child.pid) {detach(); refuse();}
  });
  child.once('exit', (code, signal) => {detach(); finish(code, signal);});
}

async function main() {
  // Constructing process.stdin or process.stdout can make an inherited pipe nonblocking.
  if (process.platform === 'darwin' && isatty(0) && isatty(1) &&
      (args.length === 0 || (args.length === 1 && args[0] === '--no-alt-screen'))) {
    const launcher = await import('../dist/src/codex-cli/launch.js').catch(() => undefined);
    const exit = await import('./codex-exit.mjs').catch(() => undefined);
    if (launcher && exit) {
      const result = await launcher.launchTerminal(native, producer, args, env);
      if (result) return exit.finish(result.code, result.signal);
      return delegate(exit.finish);
    }
  }

  delegate((code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
}

await main();
