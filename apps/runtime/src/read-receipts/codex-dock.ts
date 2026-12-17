import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

type Coverage = 'observing' | 'published' | 'degraded';
type Process = {pid: string; parent: string; name: string; active: boolean};

type ExecutionProbe = (parent: string, candidate: string, executable: string) => boolean;

// Desktop also runs a direct exec-server from the same executable. Only the OS
// matches its complete launch form. Never request argument text or pass values
// from configuration to the launcher. A different layout stays ambiguous.
export function isDesktopExecutionHelper(parent: string, candidate: string, executable: string): boolean {
  const literal = executable.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  // pgrep matches flattened arguments. Require a single config field, the
  // known flag sequence, a remote URL and an ID longer than "app-server".
  const pattern = '^' + literal + ' (-c|--config) [^[:space:]=]+=[^[:space:]]* exec-server' +
    ' --concurrent-requests [1-9][0-9]* --remote [[:alpha:]][[:alnum:]+.-]*://[^[:space:]]+' +
    ' --environment-id [[:alnum:]_-]{11,}$';
  const result = spawnSync('/usr/bin/pgrep', ['-P', parent, '-f', '-x', pattern],
    {encoding: 'utf8', timeout: 500, maxBuffer: 256, stdio: ['ignore', 'pipe', 'ignore']});
  if (result.status !== 0 || result.error || result.stdout.trim() !== candidate) return false;
  // A positional prompt can contain the entire apparent command. Check the
  // kernel's count separately. Avoid Apple's tool-install prompt if absent.
  const check = fileURLToPath(new URL('../../../bin/codex-execution-argc.py', import.meta.url));
  const count = spawnSync('/Library/Developer/CommandLineTools/usr/bin/python3', ['-I', '-B', '-S', check, candidate],
    {timeout: 750, env: {}, stdio: 'ignore'});
  return count.status === 0 && !count.error;
}

/** Only advisory. The observer owns its title. No title or process identity authorizes a lifecycle event. */
export function desktopCoverage(table: string, application: string, native: string,
  checkHelper?: ExecutionProbe): Coverage {
  const rows: Process[] = [];
  for (const line of table.split('\n')) {
    const row = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/u.exec(line);
    if (!row) continue;
    const [, pid, parent, state, name] = row;
    if (pid === undefined || parent === undefined || state === undefined || name === undefined) continue;
    // Preserve stopped rows when checking uniqueness. Only known live Mac states can indicate coverage.
    rows.push({pid, parent, name, active: /^[RISU]/u.test(state)});
  }
  const apps = rows.filter(row => row.name === application);
  const [app] = apps;
  if (!app || !app.active || apps.length !== 1) return 'degraded';
  const direct = rows.filter(row => row.parent === app.pid);
  const observers = direct.filter(row => row.name.startsWith('Bunny'));
  const [observer] = observers;
  if (!observer || !observer.active || observers.length !== 1) return 'degraded';
  // The bundled bin/codex shim execs CodexCLI.app. A direct native server can also indicate a bypass.
  // On macOS ps can preserve the shim's literal bin/.. spelling. Match only that exact alternative.
  const relative = '../CodexCLI.app/Contents/MacOS/codex';
  const bin = dirname(native);
  const executables = new Set([native, join(bin, relative), bin + '/' + relative]);
  const isNative = (row: Process) => executables.has(row.name);
  // Even a sibling without an observer title can own a competing connection.
  const parents = new Set([app.pid, ...direct.map(row => row.pid)]);
  const servers = rows.filter(row => parents.has(row.parent) && isNative(row));
  const owned = servers.filter(row => row.parent === observer.pid);
  if (owned.length !== 1 || owned[0]?.active !== true) return 'degraded';
  if (servers.length > 1) {
    const extra = servers.find(row => row.parent === app.pid);
    if (servers.length !== 2 || extra?.active !== true || checkHelper?.(app.pid, extra.pid, extra.name) !== true) return 'degraded';
  }
  if (observer.name === 'BunnyObserving') return 'observing';
  if (observer.name === 'BunnyPublished') return 'published';
  return 'degraded';
}

export type DesktopLaunch = {
  bundle: string; application: string; native: string; selection?: Record<string, string>;
};

function activate({bundle, selection}: DesktopLaunch): boolean {
  // LaunchServices arbitrates simultaneous clicks and activates a running singleton. Never use -n or force a quit.
  const options = Object.entries(selection ?? {}).flatMap(([key, value]) => ['--env', key + '=' + value]);
  return spawnSync('/usr/bin/open', [...options, '-a', bundle], {stdio: 'ignore', timeout: 5000}).status === 0;
}

function inspect({application, native}: DesktopLaunch): Coverage {
  // comm deliberately excludes arguments. Discard the snapshot after this check.
  const ps = spawnSync('/bin/ps', ['-ww', '-ax', '-o', 'pid=,ppid=,state=,comm='],
    {encoding: 'utf8', timeout: 1000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore']});
  return ps.status === 0 ? desktopCoverage(ps.stdout, application, native, isDesktopExecutionHelper) : 'degraded';
}

/** A launch request accepted by macOS says nothing about the observer or delivery. */
export async function checkDesktop(target: DesktopLaunch, open: boolean,
  host = {activate, inspect, pause: () => wait(250), now: () => performance.now()}):
  Promise<{launch: 'not-requested' | 'accepted' | 'unavailable'; coverage: Coverage}> {
  if (open && !host.activate(target)) return {launch: 'unavailable', coverage: 'degraded'};
  const launch = open ? 'accepted' : 'not-requested';
  if (target.selection === undefined) return {launch, coverage: 'degraded'};
  const deadline = host.now() + 6000;
  for (;;) {
    const coverage = host.inspect(target);
    if (!open || coverage !== 'degraded' || host.now() >= deadline) return {launch, coverage};
    await host.pause();
  }
}
