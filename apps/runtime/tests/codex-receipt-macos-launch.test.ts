import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {stateDir} from './support.js';

const LAUNCHER = fileURLToPath(new URL('../../bin/codex-with-read.mjs', import.meta.url));

void test('the Mac launcher enrolls updated Codex bundles and preserves normal launch for another bundle', {skip: process.platform !== 'darwin'}, async context => {
  const root = await stateDir(context), bundle = join(root, 'Synthetic.app'), contents = join(bundle, 'Contents');
  const nativeDir = join(contents, 'Resources/codex-cli/bin'), appDir = join(contents, 'MacOS');
  await mkdir(nativeDir, {recursive: true}); await mkdir(appDir);
  const env = {...process.env};
  delete env.CODEX_CLI_PATH; delete env.CODEX_APP_SERVER_FORCE_CLI;
  delete env.BUNNY_CODEX_NATIVE; delete env.BUNNY_CODEX_RECEIPT_PRODUCER;
  await writeFile(join(appDir, 'Synthetic'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({
    observer: process.env.CODEX_CLI_PATH?.endsWith('/bin/codex-observer.mjs') ?? false,
    native: process.env.BUNNY_CODEX_NATIVE, producer: process.env.BUNNY_CODEX_RECEIPT_PRODUCER,
    lifecycle: process.env.BUNNY_CODEX_LIFECYCLE_PRODUCER, pid: process.env.BUNNY_CODEX_OBSERVER_PID,
  }));\n`, {mode: 0o700});
  const producer = join(root, 'absent-producer.json');
  env.BUNNY_CODEX_OBSERVER_PID = '12345';
  env.BUNNY_CODEX_LIFECYCLE_PRODUCER = '/unselected.json';
  // Never register or open a synthetic duplicate of Codex in LaunchServices.
  const stub = join(root, 'launch-services.mjs');
  await writeFile(stub, `import child from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {strict as assert} from 'node:assert';
import {join} from 'node:path';
const original = child.spawnSync;
const [, launcher, mode, bundle, producer, lifecycle] = process.argv;
const selected = process.env.EXPECT_OBSERVER === 'yes';
const native = join(bundle, 'Contents/Resources/codex-cli/bin/codex');
const paired = process.env.TEST_PAIRED_LAYOUT === 'yes';
let activations = 0;
child.spawnSync = (file, args, options) => {
  if (file === '/usr/libexec/PlistBuddy') return original(file, args, options);
  if (file === '/usr/bin/open') {
    assert.notEqual(process.env.EXPECT_OBSERVER, 'no-activation');
    assert.equal(++activations, 1);
    assert.deepEqual(args.slice(-2), ['-a', bundle]);
    if (selected) {
      const env = args.slice(0, -2).filter((_, index) => index % 2 === 1);
      assert.equal(env.length, lifecycle ? 6 : 5);
      if (lifecycle) assert.ok(env.includes('BUNNY_CODEX_LIFECYCLE_PRODUCER=' + lifecycle));
      assert.ok(env.includes('CODEX_CLI_PATH=' + join(launcher, '../codex-observer.mjs')));
      assert.ok(env.includes('CODEX_APP_SERVER_FORCE_CLI=1'));
      assert.ok(env.includes('BUNNY_CODEX_NATIVE=' + native));
      assert.ok(env.includes('BUNNY_CODEX_RECEIPT_PRODUCER=' + producer));
      assert.ok(env.some(value => value.startsWith('PATH=')));
    } else assert.equal(args.length, 2);
    return {status: 0};
  }
  if (file === '/Library/Developer/CommandLineTools/usr/bin/python3') {
    assert.deepEqual(args, ['-I', '-B', '-S', join(launcher, '../codex-execution-argc.py'), '14', paired ? '12' : '10']);
    assert.equal(options.stdio, 'ignore');
    assert.deepEqual(options.env, {});
    assert.ok(options.timeout > 0 && options.timeout <= 1000);
    return process.env.COUNT_UNAVAILABLE ? {status: null, error: new Error('unavailable')} : {status: 0};
  }
  if (file === '/usr/bin/pgrep') {
    assert.deepEqual(args.slice(0, -1), ['-P', paired ? '20' : '11', '-f', '-x']);
    assert.ok(args.at(-1).includes(' exec-server '));
    return {status: 0, stdout: '14'};
  }
  assert.equal(file, '/bin/ps');
  assert.equal(args.at(-1), 'pid=,ppid=,state=,comm=');
  assert.equal(activations, mode === '--dock' ? 1 : 0);
  if (paired) {
    const helper = join(bundle, 'Contents/Frameworks/Codex Framework.framework/Versions/159.0.1.2/Helpers',
      'Codex (Aperitif).app/Contents/MacOS/Codex (Aperitif)');
    return {status: 0, stdout: ['11 1 S ' + join(bundle, 'Contents/MacOS/Synthetic'), '20 11 S node', '14 20 S ' + native,
      '15 11 S ' + helper, '16 15 S BunnyObserving', '17 16 S ' + native, '18 15 S BunnyPublished', '19 18 S ' + native].join('\\n')};
  }
  return {status: 0, stdout: ['11 1 S ' + join(bundle, 'Contents/MacOS/Synthetic'),
    '12 11 S BunnyPublished', '13 12 S ' + native, '14 11 S ' + native].join('\\n')};
};
syncBuiltinESMExports();
`);
  const missing = spawnSync(process.execPath, ['--import', stub, LAUNCHER, '--dock', join(root, 'Missing.app'), producer], {
    env: {...env, EXPECT_OBSERVER: 'no-activation'}, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, '');
  assert.deepEqual(JSON.parse(missing.stdout), {launch: 'unavailable', coverage: 'degraded'});
  for (const [version, build, cli] of [['26.1027.30824', '22943', '0.166.0-alpha.5.1'],
    ['26.1027.51404', '23880', '0.166.0-alpha.5.1'], ['27.1.0', '30000', '1.0.0']]) {
    await writeFile(join(nativeDir, 'codex'), `#!/bin/sh\nprintf '%s\\n' 'codex-cli ${cli}'\n`, {mode: 0o700});
    for (const bundleId of ['com.openai.codex', 'example.unrelated']) {
      await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
        <key>CFBundleIdentifier</key><string>${bundleId}</string>
        <key>CFBundleExecutable</key><string>Synthetic</string>
        <key>CFBundleShortVersionString</key><string>${version}</string>
        <key>CFBundleVersion</key><string>${build}</string></dict></plist>`);
      const selected = bundleId === 'com.openai.codex';
      const check = spawnSync(process.execPath, [LAUNCHER, '--check', bundle, producer], {env, encoding: 'utf8', timeout: 5000});
      assert.equal(check.status, selected ? 0 : 2);
      assert.deepEqual(JSON.parse(check.stdout), {status: selected ? 'observer-ready' : 'observer-unavailable', bundleId,
        desktop: version, build, native: selected ? `codex-cli ${cli}` : '', compatibility: 'checked-per-action', installedAcceptance: false});
      for (const extra of [[], [join(root, 'local.json')]]) {
        const inspected = spawnSync(process.execPath, [LAUNCHER, '--status', bundle, producer, ...extra], {env, encoding: 'utf8', timeout: 5000});
        assert.equal(inspected.status, 0);
        assert.deepEqual(JSON.parse(inspected.stdout), {launch: 'not-requested', coverage: 'degraded'});
        assert.equal(inspected.stderr, '');
        if (version === '27.1.0') {
          const result = spawnSync(process.execPath, ['--import', stub, LAUNCHER, '--dock', bundle, producer, ...extra], {
            env: {...env, EXPECT_OBSERVER: selected ? 'yes' : 'no'}, encoding: 'utf8', timeout: 5000,
          });
          assert.equal(result.status, 0, result.stderr);
          assert.deepEqual(JSON.parse(result.stdout), {launch: 'accepted', coverage: selected ? 'published' : 'degraded'});
          assert.equal(result.stderr, '');
          if (selected && extra.length > 0) {
            const pair = spawnSync(process.execPath, ['--import', stub, LAUNCHER, '--status', bundle, producer, ...extra], {
              env: {...env, TEST_PAIRED_LAYOUT: 'yes'}, encoding: 'utf8', timeout: 5000,
            });
            assert.equal(pair.status, 0, pair.stderr);
            assert.deepEqual(JSON.parse(pair.stdout), {launch: 'not-requested', coverage: 'observing'});
            assert.equal(pair.stderr, '');
            const failed = spawnSync(process.execPath, ['--import', stub, LAUNCHER, '--status', bundle, producer, ...extra], {
              env: {...env, COUNT_UNAVAILABLE: '1'}, encoding: 'utf8', timeout: 5000,
            });
            assert.equal(failed.status, 0);
            assert.deepEqual(JSON.parse(failed.stdout), {launch: 'not-requested', coverage: 'degraded'});
            assert.equal(failed.stderr, '');
          }
        }
        const launched = spawnSync(process.execPath, [LAUNCHER, bundle, producer, ...extra], {env, encoding: 'utf8', timeout: 5000});
        assert.equal(launched.status, 0);
        assert.deepEqual(JSON.parse(launched.stdout), selected
          ? {observer: true, native: join(nativeDir, 'codex'), producer, ...(extra.length > 0 ? {lifecycle: extra[0]} : {})} : {observer: false});
      }
    }
  }
});
