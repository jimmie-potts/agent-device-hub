import {spawnSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

type Coverage = 'observing' | 'published' | 'degraded';
type Process = {pid: string; parent: string; name: string; active: boolean};

type Layout = 'direct' | 'delegated';
type ExecutionProbe = (parent: string, candidate: string, executable: string, layout: Layout) => boolean;

// Desktop also runs an exec-server from the same executable. Only the OS
// matches its complete launch form. Never request argument text or pass values
// from configuration to the launcher. A different layout stays ambiguous.
export function isDesktopExecutionHelper(parent: string, candidate: string, executable: string,
  layout: Layout = 'direct'): boolean {
  const literal = executable.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  // pgrep matches flattened arguments. Require the exact configuration pairs, the
  // known flag sequence, a remote URL and an ID longer than "app-server".
  const pairs = layout === 'direct' ? 1 : 2;
  const config = ' (-c|--config) [^[:space:]=]+=[^[:space:]]*';
  const pattern = '^' + literal + config.repeat(pairs) + ' exec-server' +
    ' --concurrent-requests [1-9][0-9]* --remote [[:alpha:]][[:alnum:]+.-]*://[^[:space:]]+' +
    ' --environment-id [[:alnum:]_-]{11,}$';
  const result = spawnSync('/usr/bin/pgrep', ['-P', parent, '-f', '-x', pattern],
    {encoding: 'utf8', timeout: 500, maxBuffer: 256, stdio: ['ignore', 'pipe', 'ignore']});
  if (result.status !== 0 || result.error || result.stdout.trim() !== candidate) return false;
  // A positional prompt can contain the entire apparent command. Check the
  // kernel's count separately. Avoid Apple's tool-install prompt if absent.
  const check = fileURLToPath(new URL('../../../bin/codex-execution-argc.py', import.meta.url));
  const count = spawnSync('/Library/Developer/CommandLineTools/usr/bin/python3', ['-I', '-B', '-S', check, candidate, String(8 + 2 * pairs)],
    {timeout: 750, env: {}, stdio: 'ignore'});
  return count.status === 0 && !count.error;
}

function isFrameworkHelper(name: string, application: string): boolean {
  const prefix = join(dirname(application), '../Frameworks/Codex Framework.framework/Versions/');
  return name.startsWith(prefix) &&
    /^(?:[0-9]+\.){3}[0-9]+\/Helpers\/Codex \(Aperitif\)\.app\/Contents\/MacOS\/Codex \(Aperitif\)$/u.test(name.slice(prefix.length));
}

function childrenOf(rows: Process[], parents: Process[]): Process[] {
  const pids = new Set(parents.map(row => row.pid));
  return rows.filter(row => pids.has(row.parent));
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
  // Inspect both launch layouts even when one looks healthy. A server under
  // an untitled sibling can bypass observation at either depth.
  const direct = childrenOf(rows, [app]);
  const nested = childrenOf(rows, direct);
  const descendants = [...direct, ...nested, ...childrenOf(rows, nested)];
  // Overlapping process identities cannot prove distinct connections.
  if (new Set([app.pid, ...descendants.map(row => row.pid)]).size !== descendants.length + 1) return 'degraded';
  const observers = descendants.filter(row => row.name.startsWith('Bunny'));
  const [first, second] = observers;
  if (!first || observers.length > 2 || observers.some(row =>
    !row.active || (row.name !== 'BunnyObserving' && row.name !== 'BunnyPublished'))) return 'degraded';

  if (second) {
    // The newer app hosts both stdio connections in the same framework helper.
    const host = direct.find(row => row.pid === first.parent);
    if (host?.active !== true || !isFrameworkHelper(host.name, application) ||
      second.parent !== host.pid) return 'degraded';
  } else if (first.parent !== app.pid) return 'degraded';

  // macOS can preserve the shim's literal bin/.. spelling.
  const relative = '../CodexCLI.app/Contents/MacOS/codex';
  const bin = dirname(native);
  const executables = new Set([native, join(bin, relative), bin + '/' + relative]);
  const servers = descendants.filter(row => executables.has(row.name));
  for (const observer of observers) {
    const owned = servers.filter(row => row.parent === observer.pid);
    if (owned.length !== 1 || owned[0]?.active !== true) return 'degraded';
  }
  if (servers.length !== observers.length) {
    const extra = servers.find(row => row.parent !== first.pid && row.parent !== second?.pid);
    if (extra?.active !== true || servers.length !== observers.length + 1) return 'degraded';
    if (second) {
      const delegate = direct.find(row => row.pid === extra.parent);
      if (delegate?.active !== true || delegate.name !== 'node') return 'degraded';
    } else if (extra.parent !== app.pid) return 'degraded';
    if (checkHelper?.(extra.parent, extra.pid, extra.name, second ? 'delegated' : 'direct') !== true) return 'degraded';
  }
  return observers.every(row => row.name === 'BunnyPublished') ? 'published' : 'observing';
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
