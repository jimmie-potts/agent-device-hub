import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {readFile, symlink, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {REMOTE_SCHEMA} from '@jimmie-potts/sdk';
import {it, stateDir, waitFor} from './support.js';

const entry = fileURLToPath(new URL('../../bin/codex-with-cli.mjs', import.meta.url));

it('exec, ephemeral, unsupported options and non-terminal input keep native streams, arguments and exit code', async context => {
  const root = await stateDir(context), native = join(root, 'codex');
  await writeFile(native, `#!${process.execPath}
import {readFileSync} from 'node:fs';
if (process.env.BUNNY_CODEX_OBSERVER_PID || process.env.BUNNY_CODEX_LIFECYCLE_PRODUCER) process.exit(2);
process.stdout.write(JSON.stringify({args: process.argv.slice(2), input: readFileSync(0, 'utf8')}));
process.stderr.write('native');
process.exitCode = 7;
`, {mode: 0o700});
  for (const args of [['exec'], ['exec', '--ephemeral'], ['--remote', 'unix://other'], ['--profile', 'chosen'], []]) {
    const result = spawnSync(process.execPath, [entry, native, join(root, 'producer.json'), ...args], {
      input: 'fixture', encoding: 'utf8', timeout: 3000, env: {HOME: root, BUNNY_CODEX_OBSERVER_PID: '1', BUNNY_CODEX_LIFECYCLE_PRODUCER: '/other'},
    });
    assert.equal(result.status, 7);
    assert.equal(result.stderr, 'native');
    assert.deepEqual(JSON.parse(result.stdout), {args, input: 'fixture'});
  }
});

const preload = new URL('../../tests/fixtures/codex-cli-entry.mjs', import.meta.url);
const fixture = new URL('../../tests/fixtures/codex-cli.mjs', import.meta.url);

for (const scenario of ['normal', 'startup', 'unknown', 'wrong-alias', 'opt-out', 'reconnect', 'shim', 'cancel', 'stalled', 'stalled-receipt']) {
  it('the private terminal launcher handles ' + scenario + ' without relaunching or leaving its server behind', async context => {
    const root = await stateDir(context), producer = join(root, 'producer.json'), native = join(root, 'codex');
    const messages: string[] = [];
    const sdk = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8').on('data', data => {body += String(data);});
      request.on('end', () => {
        messages.push(body);
        response.end(JSON.stringify({schema: REMOTE_SCHEMA, status: 'published'}));
      });
    });
    sdk.listen(0, '127.0.0.1');
    await once(sdk, 'listening');
    context.after(() => {sdk.closeAllConnections(); sdk.close();});
    const address = sdk.address();
    assert.ok(address !== null && typeof address !== 'string');
    await writeFile(producer, JSON.stringify({enabled: true, qualified: true, token: 'x'.repeat(43),
      source: {provider: 'codex', client: 'local', hostId: 'test', sourceId: 'hooks'},
      endpoint: `http://127.0.0.1:${address.port}/api/monitor/v1/events`}), {mode: 0o600});
    const target = join(root, 'executable');
    // Simulate a symlink to a direct arm64 Mach-O executable or to an npm-style script.
    const executable = scenario === 'shim' ? `#!${process.execPath}
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const child = spawnSync(process.execPath, [fileURLToPath('${fixture.href}'), ...process.argv.slice(2)], {stdio: 'inherit'});
process.exit(child.status ?? 1);` : Buffer.from('cffaedfe0c000001000000000200000000000000000000000000000000000000', 'hex');
    await writeFile(target, executable, {mode: 0o700});
    await symlink(target, native);
    const stalled = scenario.startsWith('stalled');
    if (stalled) execFileSync('mkfifo', ['-m', '600', join(root, 'stalled-read')]);
    const child = spawn(process.execPath, ['--import', preload.href, entry, native, producer, '--no-alt-screen'],
      {env: {HOME: root, SCENARIO: scenario}, stdio: 'pipe'});
    const done = once(child, 'exit');
    context.after(() => {if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');});
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', data => {output += String(data);});
    const reached = stalled || ['normal', 'opt-out', 'reconnect'].includes(scenario);
    const expected = scenario === 'normal' ? 3 : scenario === 'reconnect' ? 2 : 0;
    if (scenario === 'cancel') {
      await waitFor(() => existsSync(join(root, 'terminating')), 7000);
      child.kill('SIGHUP');
    }
    if (reached) {
      await waitFor(() => messages.length >= expected && existsSync(join(root, 'ready')));
      child.kill('SIGTERM');
    }
    let forced = false;
    const deadline = setTimeout(() => {forced = true; child.kill('SIGKILL');}, 5000);
    await done;
    clearTimeout(deadline);
    if (stalled) assert.ok(existsSync(join(root, 'reading')));
    assert.equal(forced, false, 'the launcher must end without supervisor intervention');
    if (scenario === 'cancel' || stalled) {
      assert.equal(existsSync(join(root, 'fallback')), false, 'no new CLI during shutdown');
      assert.equal(child.signalCode, scenario === 'cancel' ? 'SIGHUP' : 'SIGKILL');
    } else assert.equal(child.exitCode, reached ? 9 : 7);
    assert.equal(output, stalled ? 'native finished' : '');
    assert.equal(existsSync(join(root, 'stopped')), reached || scenario === 'wrong-alias' || scenario === 'cancel');
    if (scenario === 'shim') assert.equal(existsSync(join(root, 'probed')), false, 'a version-matching shim must pass straight through');
    if (scenario === 'unknown' || scenario === 'shim') assert.equal(existsSync(join(root, 'directory')), false);
    else assert.equal(existsSync(await readFile(join(root, 'directory'), 'utf8')), false);
    assert.equal(messages.length, expected);
    if (scenario === 'reconnect') {
      assert.ok(messages.every(data => data.includes('attention-approval')), 'a later connection cannot resolve or replay earlier waits');
    }
    if (scenario === 'normal') {
      assert.deepEqual(messages.map(data => data.includes('attention-approval')), [true, true, false]);
      assert.equal(messages[2]?.includes('attention-resolved'), true);
    }
  });
}
