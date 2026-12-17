import {spawn, spawnSync, type ChildProcess} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync, closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, realpathSync, rmSync} from 'node:fs';
import {connect, createServer, type Socket} from 'node:net';
import {basename, dirname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {CodexAttentionPublisher} from '../read-receipts/codex-attention-publisher.js';
import {TerminalObserver, TERMINAL_VERSION} from './protocol.js';

const titles = {observing: 'BunnyObserving', published: 'BunnyPublished', degraded: 'BunnyDegraded'};
type Exit = {code: number | null; signal: NodeJS.Signals | null};

function exited(child: ChildProcess): Promise<Exit> {
  return new Promise(resolve => {
    child.once('error', () => {resolve({code: 1, signal: null});});
    child.once('exit', (code, signal) => {resolve({code, signal});});
  });
}

// An npm shim can print the same version while spawning the actual server as a
// grandchild. Only the direct 64-bit Mac executable can own the hook handoff.
function directExecutable(selected: string): string | undefined {
  try {
    const target = realpathSync(selected);
    const file = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const header = Buffer.alloc(32);
      if (!fstatSync(file).isFile() || readSync(file, header) !== header.length) return undefined;
      const cpu = header.readUInt32LE(4);
      // MH_MAGIC_64, CPU_TYPE_ARM64 or CPU_TYPE_X86_64, and MH_EXECUTE.
      if (header.readUInt32LE(0) === 0xfeedfacf && (cpu === 0x0100000c || cpu === 0x01000007) &&
          header.readUInt32LE(12) === 2) return target;
    } finally {closeSync(file);}
  } catch { /* An unrecognized entry still gets the original native invocation. */ }
  return undefined;
}

// Codex 0.163.0 publishes an alias in our directory. Its physical socket lives in
// a private per-user directory, named by the hash of the canonical alias path.
function privateSocket(path: string): boolean {
  const entry = lstatSync(path, {throwIfNoEntry: false});
  const uid = process.getuid?.();
  if (!entry || entry.uid !== uid) return false;
  if (entry.isSocket()) return (entry.mode & 0o077) === 0;
  if (!entry.isSymbolicLink()) return false;
  const target = realpathSync(path);
  if (basename(target) !== createHash('sha256').update(path).digest('hex')) return false;
  const dir = lstatSync(dirname(target)), file = lstatSync(target);
  return dir.isDirectory() && dir.uid === uid && (dir.mode & 0o077) === 0 &&
    file.isSocket() && file.uid === uid && (file.mode & 0o077) === 0;
}

/** Pipe the original bytes. A failed observer retires only its own evidence. */
function relay(path: string, observer: TerminalObserver) {
  const sockets = new Set<Socket>();
  const listener = createServer(client => {
    const server = connect(path);
    sockets.add(client);
    sockets.add(server);
    const fail = () => {
      observer.close();
      client.destroy();
      server.destroy();
    };
    for (const [socket, side] of [[client, 'client'], [server, 'server']] as const) {
      socket.on('error', fail);
      socket.on('close', () => {observer.close(); sockets.delete(socket);});
      socket.on('data', (bytes: Buffer) => {observer.observe(side, bytes);});
    }
    client.pipe(server);
    server.pipe(client);
  });
  listener.maxConnections = 1;
  listener.on('error', () => {observer.close();});
  return {listener, close: () => {
    listener.close();
    for (const socket of sockets) socket.destroy();
    observer.close();
  }};
}

/** Undefined permits native fallback only before launching a TUI. */
export async function launchTerminal(selected: string, producer: string, args: string[], env: NodeJS.ProcessEnv): Promise<Exit | undefined> {
  const native = directExecutable(selected);
  if (native === undefined) return undefined;
  const version = spawnSync(native, ['--version'], {env, encoding: 'utf8', timeout: 1500, killSignal: 'SIGKILL', maxBuffer: 4096, stdio: ['ignore', 'pipe', 'ignore']});
  if (version.status !== 0 || version.stdout.trim() !== 'codex-cli ' + TERMINAL_VERSION) return undefined;

  process.title = titles.degraded;
  const publisher = new CodexAttentionPublisher(producer, state => {process.title = titles[state];});
  let directory: string | undefined;
  let bridge: ReturnType<typeof relay> | undefined;
  let server: ChildProcess | undefined, terminal: ChildProcess | undefined;
  let stopped: Promise<Exit> | undefined;
  let cancelled: Exit | undefined, result: Exit | undefined;
  const interrupt = (signal: NodeJS.Signals) => {
    if (terminal) terminal.kill(signal);
    else cancelled = {code: null, signal};
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const signal of signals) process.on(signal, interrupt);
  try {
    // Keep Unix paths below the macOS limit even with a long per-user TMPDIR.
    directory = mkdtempSync(join(realpathSync('/tmp'), 'bunny-codex-'));
    const backend = join(directory, 'native'), front = join(directory, 'terminal');
    bridge = relay(backend, new TerminalObserver(publisher));
    bridge.listener.listen(front);
    await once(bridge.listener, 'listening');
    chmodSync(front, 0o600);

    // Only the direct server child gets the hook handoff. Give terminal control signals to the TUI.
    server = spawn(native, ['app-server', '--listen', 'unix://' + backend], {stdio: 'ignore', detached: true,
      env: {...env, BUNNY_CODEX_OBSERVER_PID: String(process.pid), BUNNY_CODEX_LIFECYCLE_PRODUCER: producer}});
    stopped = exited(server);
    let ended = false;
    void stopped.then(() => {ended = true;});
    const deadline = performance.now() + 3000;
    while (!cancelled && !ended && performance.now() < deadline && !privateSocket(backend)) await delay(20);
    if (!cancelled && !ended && privateSocket(backend)) {
      terminal = spawn(native, ['--remote', 'unix://' + front, ...args], {env, stdio: 'inherit'});
      result = await exited(terminal);
    }
  } catch {
    if (terminal) result = {code: 1, signal: null};
  } finally {
    publisher.close();
    bridge?.close();
    process.title = titles.degraded;
    if (server && stopped && server.exitCode === null && server.signalCode === null) {
      server.kill('SIGTERM');
      const force = setTimeout(() => {server?.kill('SIGKILL');}, 1500);
      await stopped;
      clearTimeout(force);
    }
    if (directory !== undefined) {
      try {rmSync(directory, {recursive: true, force: true, maxRetries: 2, retryDelay: 20});}
      catch { /* Preserve the native terminal's streams and exit status on cleanup failure. */ }
    }
    for (const signal of signals) process.removeListener(signal, interrupt);
  }
  // A signal received while stopping a failed server also cancels fallback.
  return result ?? cancelled;
}
