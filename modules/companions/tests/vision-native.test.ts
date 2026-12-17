import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import type {Camera, VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import {LocalVideo} from '../src/vision/local.js';
import {selectedVideo, type Launch} from '../src/vision/native.js';
import {startSelectedVideo} from '../src/vision/helper.js';

function fixture(camera: Camera, output = '1000 unknown\n', probe = 0) {
  const calls: string[] = [], inputs: string[] = [];
  let interrupted = false, allowed = true;
  const launch: Launch = mode => {
    calls.push(mode);
    const child = new EventEmitter(), stdin = new PassThrough(), stdout = new PassThrough();
    stdin.on('data', (bytes: Buffer) => {inputs.push(bytes.toString());});
    stdin.on('data', () => {
      if (mode === 'check') child.emit('close', probe, null);
      else if (output === 'ambiguous') child.emit('close', 4, null);
      else if (output !== 'held') {stdout.end(output); child.emit('close', 0, null);}
    });
    return {stdin, stdout, stop: () => {interrupted = true; child.emit('close', null, 'SIGTERM');},
      closed: handler => {child.once('close', handler);}, failed: handler => {child.once('error', handler);}};
  };
  const selection = {camera, viewRevision: 5, deviceId: 'private-camera', ...(camera === 'pc' ? {groupId: 'private-group'} : {}),
    zoneRevision: 2, zones: [{zoneId: 'room', region: {left: 0.1, top: 0.2, right: 0.4, bottom: 0.8}, purposes: ['identity' as const]}]};
  const work: VisualWork = {camera, zoneId: 'room', zoneRevision: 2, purpose: 'identity', viewRevision: 5,
    candidates: ['track'], eventId: 'one', generation: 2, requestId: 'random', startedAtMs: 800, deadlineAtMs: 5800};
  const port = selectedVideo(selection, () => allowed, launch);
  const local = new LocalVideo(camera, 5, port, {now: () => 1000}, 0);
  const controller = new AbortController();
  return {calls, inputs, work, local, controller, revoked: () => {allowed = false;}, interrupted: () => interrupted};
}

for (const camera of ['reachy', 'pc'] as const) {
  void test(camera + ' selected native helper is idle until needed and accepts only a single derived sample', async () => {
    const {calls, inputs, local, work, controller} = fixture(camera);
    assert.deepEqual(calls, []);
    const result = await local.capture(work, controller.signal);
    assert.equal(result.visibility, 'clear');
    assert.equal(result.purpose, 'identity');
    assert.equal(result.match, 'unknown');
    assert.deepEqual(calls, ['check', 'identity']);
    assert.equal(inputs.length, 2);
    const device = camera === 'pc' ? 'private-camera\nprivate-group\n' : 'private-camera\n';
    assert.deepEqual(inputs, Array<string>(2).fill(device + '5550 0.1 0.2 0.4 0.8\n'));
    assert.doesNotMatch(JSON.stringify(result), /private/);
  });
}

void test('busy, revoked, moved, wrong-purpose and unselected views cannot launch capture', async () => {
  for (const reason of ['revoked', 'view', 'purpose', 'zone', 'revision', 'busy']) {
    const {work, revoked, calls, local, controller} = fixture('pc', undefined, reason === 'busy' ? 2 : 0);
    if (reason === 'revoked') revoked();
    if (reason === 'view') work.viewRevision++;
    if (reason === 'purpose') work.purpose = 'kitchen';
    if (reason === 'zone') work.zoneId = 'elsewhere';
    if (reason === 'revision') work.zoneRevision++;
    const result = await local.capture(work, controller.signal);
    assert.equal(result.visibility, 'unknown', reason);
    assert.deepEqual(calls, reason === 'busy' ? ['check'] : []);
  }
});

void test('extra bytes, malformed time, wrong purpose and duplicate native results cannot enter the handoff', async () => {
  for (const output of ['1000 image-bytes\n', '1000 unknown\n1000 unknown\n', '1000 unknown\nextra', '10.17 unknown\n',
    '1000 standing\n', 'x'.repeat(4096), '99999999999999999999999 unknown\n']) {
    const {work, local, controller} = fixture('pc', output);
    const result = await local.capture(work, controller.signal);
    assert.equal(result.visibility, 'unknown');
    assert.doesNotMatch(JSON.stringify(result), /extra|standing|image-bytes/);
  }
});

void test('interrupting a stalled native child signals that child and refuses a result', async () => {
  const {work, local, calls, controller, interrupted} = fixture('reachy', 'held');
  const result = local.capture(work, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['check', 'identity']);
  controller.abort();
  assert.equal((await result).visibility, 'unknown');
  assert.ok(interrupted());
});

void test('host source activation refuses absent authority, insecure remote origins and unsupported devices before connecting', async () => {
  const selection = {camera: 'pc' as const, deviceId: 'synthetic', groupId: 'fictional', viewRevision: 3, zoneRevision: 2,
    zones: [{zoneId: 'kitchen', region: {left: 0.1, top: 0.2, right: 0.4, bottom: 0.8}, purposes: ['identity' as const]}]};
  for (const reason of ['cancelled', 'disabled', 'untrusted', 'credentials', 'device', 'port', 'revision', 'empty']) {
    const controller = new AbortController();
    if (reason === 'cancelled') controller.abort();
    const origin = reason === 'untrusted' ? 'http://other.invalid' : reason === 'credentials'
      ? 'https://token@example.invalid' : 'https://example.invalid';
    await assert.rejects(startSelectedVideo({
      selection: {...selection, deviceId: reason === 'device' ? '\n' : selection.deviceId, viewRevision: reason === 'revision' ? -1 : 3,
        zones: reason === 'empty' ? [] : selection.zones},
      executable: reason === 'port' ? 'relative' : '/not-installed/fictional', origin,
      permitted: () => reason !== 'disabled', signal: controller.signal, token: 'synthetic-only-test-credential',
    }), (error: Error) => !/token|synthetic|fictional|example.invalid/.test(error.message));
  }
});

void test('a valid native refusal for a crowd is ambiguous, with no capture retry or unknown release', async () => {
  const {work, local, calls, controller} = fixture('pc', 'ambiguous');
  const result = await local.capture(work, controller.signal);
  assert.equal(result.visibility, 'unknown');
  assert.equal(result.reason, 'ambiguous');
  assert.equal(result.release, 'confirmed');
  assert.deepEqual(calls, ['check', 'identity']);
});

void test('invalid or overlapping image regions cannot qualify a view', () => {
  const first = {zoneId: 'one', region: {left: .1, top: .1, right: .6, bottom: .9}, purposes: ['identity' as const]};
  for (const region of [{...first.region, right: .05}, {...first.region, left: -1}, {...first.region, top: NaN}, first.region]) {
    assert.throws(() => selectedVideo({camera: 'reachy', deviceId: 'synthetic', zoneRevision: 1, viewRevision: 1,
      zones: [first, {...first, zoneId: 'two', region}]}, () => true, () => {throw new Error('unexpected launch');}));
  }
});

void test('a failed probe quarantines the host while a clean busy refusal leaves it available', async () => {
  for (const probe of [2, 3]) {
    const {work, local, controller, calls} = fixture('pc', undefined, probe);
    const result = await local.capture(work, controller.signal);
    assert.equal(result.visibility, 'unknown');
    assert.equal(result.release, probe === 2 ? 'confirmed' : 'uncertain');
    await local.capture({...work, eventId: 'different', candidates: ['new-track']}, controller.signal);
    assert.deepEqual(calls, probe === 2 ? ['check', 'check'] : ['check']);
  }
});
