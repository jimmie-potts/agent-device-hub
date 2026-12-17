#!/usr/bin/env node
// Explicit selection only. Unsupported invocations replace the wrapper with the native CLI.
import {isAbsolute} from 'node:path';

const [native, producer, ...args] = process.argv.slice(2);
if (!native || !isAbsolute(native) || !producer || !isAbsolute(producer) || native === process.argv[1]) {
  process.stderr.write('Usage: node codex-with-cli.mjs <absolute codex> <absolute producer.json> [codex arguments...]\n');
  process.exit(2);
}
const env = {...process.env};
delete env.BUNNY_CODEX_OBSERVER_PID;
delete env.BUNNY_CODEX_LIFECYCLE_PRODUCER;

async function main() {
  if (process.platform === 'darwin' && process.stdin.isTTY && process.stdout.isTTY &&
      (args.length === 0 || (args.length === 1 && args[0] === '--no-alt-screen'))) {
    const launcher = await import('../dist/src/codex-cli/launch.js').catch(() => undefined);
    const exit = await import('./codex-exit.mjs').catch(() => undefined);
    if (launcher && exit) {
      const result = await launcher.launchTerminal(native, producer, args, env);
      if (result) return exit.finish(result.code, result.signal);
    }
  }

  try {process.execve(native, [native, ...args], env);}
  catch {process.stderr.write('Could not start the selected Codex executable.\n'); process.exitCode = 127;}
}

await main();
