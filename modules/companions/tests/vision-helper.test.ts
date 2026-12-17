import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Camera, VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import {LocalVideo, type CameraPort} from '../src/vision/local.js';
import {SdkError} from '@jimmie-potts/sdk';
import {errorBody} from '@jimmie-potts/event-contracts/v2/errors';
import {VideoHelper, clockMargin} from '../src/vision/helper.js';

const request = (camera: Camera): VisualWork => ({camera, requestId: 'unique', eventId: 'test', generation: 1, viewRevision: 2,
  zoneRevision: 3, zoneId: 'example', purpose: 'posture', candidates: ['candidate'], startedAtMs: 100, deadlineAtMs: 5100});
function setup(camera: Camera) {
  const calls: string[] = [];
  let now = 300;
  const policy = {authorized: true, idle: true, visible: true};
  const port: CameraPort = {
    permitted: work => {calls.push('authority'); return policy.authorized && work.camera === camera;},
    idle: () => {calls.push('idle'); return Promise.resolve(policy.idle);},
    openVideo: () => {
      calls.push('open');
      return Promise.resolve({
        sample: () => {calls.push('sample'); return Promise.resolve({sampledAtMs: now, hint: {purpose: 'posture', posture: 'standing'}});},
        valid: () => {calls.push('valid'); return Promise.resolve(policy.visible);},
        close: () => {calls.push('release'); return Promise.resolve(true);},
      });
    },
  };
  const input = new LocalVideo(camera, 2, port, {now: () => now}, 5);
  const control = new AbortController();
  return {calls, port, policy, input, control, advance: (ms: number) => {now += ms;}};
}
for (const camera of ['pc', 'reachy'] as const) {
  void test(camera + ' local video releases one sample before returning a closed purpose-specific result', async () => {
    const {input, calls, control} = setup(camera);
    assert.equal(calls.length, 0);
    const work = request(camera), result = await input.capture(work, control.signal);
    assert.equal(result.visibility, 'clear'); assert.equal(result.purpose, 'posture');
    assert.equal(result.posture, 'standing');
    assert.equal(result.sampledAtMs, 300);
    assert.equal(result.expiresAtMs, 2295);
    assert.equal(result.release, 'confirmed');
    assert.equal(calls.filter(item => item === 'sample').length, 1);
    assert.ok(calls.indexOf('idle') < calls.indexOf('open'));
    assert.ok(calls.includes('release'));
    assert.equal((await input.capture(work, control.signal)).visibility, 'unknown');
    assert.equal(calls.filter(item => item === 'open').length, 1);
    assert.doesNotMatch(JSON.stringify(result), /startedAtMs|deadlineAtMs|frame|pixel|jpeg|image|name|path|deviceId/);
  });

  void test(camera + ' refuses unqualified permission, contention, view or time before opening', async () => {
    for (const reason of ['permission', 'busy', 'unknown-idle', 'view', 'late', 'cancelled', 'wrong-source']) {
      const {input, control, calls, policy, port, advance} = setup(camera), work = request(camera);
      if (reason === 'permission') policy.authorized = false;
      if (reason === 'busy') policy.idle = false;
      if (reason === 'unknown-idle') port.idle = () => Promise.reject(new Error('private path'));
      if (reason === 'view') work.viewRevision++;
      if (reason === 'late') advance(4800);
      if (reason === 'cancelled') control.abort();
      if (reason === 'wrong-source') work.camera = camera === 'pc' ? 'reachy' : 'pc';
      const result = await input.capture(work, control.signal);
      assert.equal(result.visibility, 'unknown', reason);
      assert.doesNotMatch(JSON.stringify(result), /private path/);
      assert.ok(!calls.includes('open'), reason);
    }
  });
}
void test('local cancellation, occlusion, wrong purpose, late and failed sampling always release the session', async () => {
  for (const reason of ['late', 'stale', 'failure', 'purpose', 'revoked', 'hidden', 'aborted', 'unknown-release']) {
    const {port, input, advance, calls, control, policy} = setup('pc');
    const original = port.openVideo.bind(port);
    port.openVideo = async (...args) => {
      const session = await original(...args);
      const read = session.sample.bind(session);
      session.sample = async abort => {
        if (reason === 'failure') throw new Error('raw payload');
        if (reason === 'aborted') control.abort();
        if (reason === 'hidden') policy.visible = false;
        if (reason === 'revoked') policy.authorized = false;
        if (reason === 'purpose') return {sampledAtMs: 300, hint: {purpose: 'identity', match: 'recognized'}};
        if (reason === 'stale') return {sampledAtMs: 50, hint: {purpose: 'posture', posture: 'sitting'}};
        if (reason === 'late') advance(5200);
        return read(abort);
      };
      if (reason === 'unknown-release') session.close = () => {calls.push('release'); throw new Error('private fault');};
      return session;
    };
    const result = await input.capture(request('pc'), control.signal);
    assert.equal(result.visibility, 'unknown', reason);
    assert.equal(calls.filter(item => item === 'release').length, 1);
    if (reason === 'unknown-release') {
      assert.equal(result.release, 'uncertain');
      await input.capture({...request('pc'), eventId: 'fresh', candidates: ['different']}, control.signal);
      assert.equal(calls.filter(item => item === 'open').length, 1);
    }
    assert.doesNotMatch(JSON.stringify(result), /raw payload|private fault|standing/);
  }
});

void test('a stalled local sample is interrupted and a stuck release quarantines the source', async () => {
  const {port, calls, control} = setup('pc');
  const never = new Promise<never>(() => {});
  port.openVideo = () => {
    calls.push('open');
    return Promise.resolve({
      valid: () => Promise.resolve(true),
      sample: signal => {
        signal.addEventListener('abort', () => {calls.push('interrupted');}, {once: true});
        return never;
      },
      close: () => {calls.push('release'); return never;},
    });
  };
  const input = new LocalVideo('pc', 2, port, {now: Date.now}, 0);
  const now = Date.now();
  const work = {...request('pc'), startedAtMs: now, deadlineAtMs: now + 500};
  const result = await input.capture(work, control.signal);
  assert.equal(result.visibility, 'unknown');
  assert.equal(result.release, 'uncertain');
  assert.ok(calls.includes('interrupted'));
  assert.ok(calls.includes('release'));
  const next = Date.now();
  await input.capture({...work, eventId: 'fresh', candidates: ['other'], startedAtMs: next, deadlineAtMs: next + 5000}, control.signal);
  assert.equal(calls.filter(call => call === 'open').length, 1);
});

void test('a malformed native answer cannot smuggle text or binary output into a structured hint', async () => {
  const {port, input, control} = setup('pc');
  const original = port.openVideo.bind(port);
  port.openVideo = async (...args) => {
    const session = await original(...args);
    session.sample = () => Promise.resolve({sampledAtMs: 300, hint: {purpose: 'posture', posture: 'private-value' as 'standing'}});
    return session;
  };
  const result = await input.capture(request('pc'), control.signal);
  assert.equal(result.visibility, 'unknown');
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
});

void test('registration qualifies bounded skew only with continuous local clocks', () => {
  const sent = {wall: 1000, monotonic: 10}, received = {wall: 1020, monotonic: 30};
  assert.equal(clockMargin(sent, received, 998), 47);
  assert.equal(clockMargin(sent, received, 2030), undefined);
  assert.equal(clockMargin(sent, {...received, wall: 1120}, 1020), undefined);
  assert.equal(clockMargin(sent, {...received, monotonic: 9}, 1020), undefined);
  assert.equal(clockMargin(sent, received, NaN), undefined);
});

void test('registration preserves the registry outcome and correlation without external detail', async () => {
  for (const code of ['unauthenticated', 'forbidden', 'invalid-state', 'uncertain-result'] as const) {
    const ids = {requestId: 'register-1', traceId: 'a'.repeat(32)};
    const error = errorBody(code, {...ids, detail: 'private identity'});
    const {port} = setup('pc');
    const helper = new VideoHelper({camera: 'pc', viewRevision: 2, port, participant: {
      close: async () => {},
      openEndpoint: () => {
        if (code === 'unauthenticated' || code === 'forbidden') return Promise.reject(new SdkError(error));
        return Promise.resolve({id: 'one', close: async () => {}, publish: () => {throw new Error();},
          request: () => Promise.resolve({status: code === 'uncertain-result' ? 'uncertain' as const : 'rejected' as const,
            requestId: ids.requestId, error})});
      },
    }});
    await assert.rejects(helper.start(), (value: SdkError) => {
      assert.deepEqual(value.body, errorBody(code, ids));
      return true;
    });
    await helper.closed;
  }
});

void test('a failed open without a session cannot prove release', async () => {
  const {port, input, control} = setup('pc');
  port.openVideo = () => Promise.reject(new Error('unconfirmed handle'));
  assert.equal((await input.capture(request('pc'), control.signal)).release, 'uncertain');
});
