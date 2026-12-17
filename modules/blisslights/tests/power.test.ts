import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {Rotation} from '../src/rotation.js';
import {bluetooth} from '../src/mac/bluetooth.js';
import {Frames, sequence} from '../src/mac/protocol.js';
import {PowerSession, powerCandidate} from '../src/mac/power.js';

const enrolled = {id: 'synthetic', field: '01020304'};
const frames = () => new Frames(Buffer.alloc(16, 2), Buffer.from(enrolled.field, 'hex'), sequence(1));

void test('explicit projector Off and On use distinct candidate frames and never select a scene', () => {
  const codec = frames();
  for (const [enabled, expected] of [
    [false, '010000dd6e08c1a2e4831ebfb8923e3d7f127f0c'],
    [true, '020000d9e957dc5011a8e6c5c4a081fe82606790'],
  ] as const) {
    const body = powerCandidate(enabled);
    assert.deepEqual(body, Buffer.of(0x41, Number(enabled), 1));
    assert.equal(codec.encode(body).toString('hex'), expected);
  }
  for (const value of [0, 1, 'off', 'toggle', undefined, null, {}])
    assert.throws(() => powerCandidate(value as boolean));
});

// Fixed synthetic notifications for the key and field above. Each pair contains
// the same ten-byte reply under two different notification headers.
const packets = {
  light: ['0100000000f94f057cf119fd5972a48e7b9865da', '0200000000b3210a0b3e664ae74e824aded5b521'],
  scene: ['03000000002039d5036dcb9e96d0a2e7e638609d', '0400000000a26c2cbd24993cd1cb69abfc5500af'],
  dark: ['05000000002e7b84597c40bbb8f88259aead45e2', '060000000094b8ac0c1e79c0038694d0481e0b13'],
  zero: ['07000000004492d8c1ad2d5f14a0968d1aa4943d', '0800000000678943ad0f740185f891c9d2c9cbed'],
  breathing: ['09000000007d1877a9cd324314cc748229c0a0da', '0a00000000ea95fc74c3009b9e087d94debcc219'],
  paused: ['0b000000003202aee336691b9ba16f2150802406', '0c00000000adfc800791d257ac7fbfdb9673ef66'],
  otherDefault: ['0d000000006cb180f11e2e8deec49af12a3597f5', '0e000000002f434dc4c36eb74df4fb1f33c52166'],
  echo: ['0f000000008f17abe083e09b9627fd06458b9366', '100000000015efd7f5970ee9c45594096327461b'],
  tail: ['1100000000bd86a77ebea4a499ed7a37989ff9b6', '120000000075049063528f22184fb624051bcbc2'],
  push: ['1300000000ef2a69d6d362373cdf26601b36f092', '1400000000d6caf896c91839fb97b90284ca452e'],
  wrongQuery: ['1500000000941da0254d5e4e46b32c25554f6816', '1600000000f8e119d4543d859e98e8a3cf9434ca'],
} as const;

const device = {...enrolled, type: 0x68, firmware: 'v001.13'};
const key = Buffer.alloc(16, 2);
const baseline = {red: 23, green: 0, blue: 32, stars: 255, motor: 110, brightness: 2, breathing: 0};
function sample(led: keyof typeof packets, config: keyof typeof packets) {
  const [a, b] = packets[led];
  const [c, d] = packets[config];
  return {
    session: new PowerSession(device, key),
    replies: [a, c, b, d].map((data, i) => ({
      packet: Buffer.from(data, 'hex'), requestedAtMs: 1000 * i, receivedAtMs: 1000 * i + 50,
    })),
  };
}

function assess({session, replies}: ReturnType<typeof sample>, now = 4000) {
  return session.assess(enrolled, replies, baseline, now);
}

void test('scene zero tracks a synthetic shutoff but cannot prove standby, wake or a dark active effect', () => {
  for (const [led, config, sceneZero, matchesBaseline] of [
    ['light', 'scene', false, true], ['dark', 'zero', true, false], ['light', 'scene', false, true],
    ['paused', 'scene', false, false], ['breathing', 'zero', true, false],
    ['dark', 'scene', false, false], ['light', 'zero', true, true], ['light', 'otherDefault', false, true],
  ] as const) {
    const result = assess(sample(led, config));
    assert.deepEqual(result, {power: 'unknown', confidence: 'scene-only', sceneZero, matchesBaseline});
  }
});

const unavailable = {power: 'unknown', confidence: 'none'};
void test('only the enrolled model, firmware and session can supply evidence', () => {
  for (const mismatch of [{id: 'other'}, {field: 'abcdef01'}, {type: 0x34}, {firmware: 'V001.14'}]) {
    const session = new PowerSession({...device, ...mismatch}, key);
    assert.deepEqual(assess({...sample('light', 'scene'), session}), unavailable);
  }
  for (const invalid of [Buffer.alloc(16), Buffer.alloc(0)]) {
    const session = new PowerSession(device, invalid);
    assert.deepEqual(assess({...sample('light', 'scene'), session}), unavailable);
  }
});

void test('missing, extra, replayed, altered or conflicting replies and command echoes cannot verify a change', () => {
  type Replies = ReturnType<typeof sample>['replies'];
  for (const change of [
    (r: Replies) => r.pop(),
    (r: Replies) => r.push(...sample('light', 'scene').replies),
    (r: Replies) => r.reverse(),
  ]) {
    const capture = sample('light', 'scene');
    change(capture.replies);
    assert.deepEqual(assess(capture), unavailable);
  }
  for (const [led, config] of [['echo', 'scene'], ['light', 'push'], ['scene', 'light'], ['light', 'wrongQuery']] as const)
    assert.deepEqual(assess(sample(led, config)), unavailable);
  for (const [index, hex] of [[2, packets.light[0]], [3, packets.scene[0]], [2, packets.paused[1]],
    [2, packets.tail[1]], [3, packets.otherDefault[1]], [3, packets.zero[1]], [1, ''],
    [0, 'ff' + packets.light[0].slice(2)]] as const) {
    const capture = sample('light', 'scene');
    const reply = capture.replies[index];
    assert.ok(reply);
    reply.packet = Buffer.from(hex, 'hex');
    assert.deepEqual(assess(capture), unavailable);
  }
  const capture = sample('light', 'scene');
  assert.equal(assess(capture).confidence, 'scene-only');
  assert.deepEqual(assess(capture), unavailable);
});

void test('a stale window, overlapping queries or a reply at the deadline yields no candidate', () => {
  for (const now of [3049, 120000, NaN, Infinity])
    assert.deepEqual(assess(sample('light', 'scene'), now), unavailable);
  for (const time of [{requestedAtMs: -1}, {requestedAtMs: NaN}, {requestedAtMs: 2050},
    {receivedAtMs: 2999}, {receivedAtMs: 6000}, {receivedAtMs: Infinity}]) {
    const capture = sample('light', 'scene');
    const last = capture.replies.at(-1);
    assert.ok(last);
    Object.assign(last, time);
    assert.deepEqual(assess(capture, 7000), unavailable);
  }
});

void test('the Mac adapter refuses both targets before any radio access, even with a fresh effect', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const unexpected = t.mock.fn((): never => assert.fail('unexpected radio or watchdog call'));
  const projector = bluetooth({
    waitForPoweredOnAsync: unexpected, startScanningAsync: unexpected, stopScanningAsync: unexpected,
    on: unexpected, removeListener: unexpected,
  }, {...enrolled, name: 'example', password: 'demo'}, unexpected);
  const now = Date.now();
  const writer = new Rotation(db, projector, enrolled.id, () => now);
  for (const enabled of [true, false]) {
    const result = await writer.run('candidate-' + String(enabled),
      {action: 'set-power', enabled, expected: baseline, observedAtMs: now}, now + 20000);
    assert.deepEqual(result, {code: 'invalid-state'});
  }
  assert.equal(unexpected.mock.callCount(), 0);
});

void test('the session must match all four enrollment bytes even though the notification uses three', () => {
  const capture = sample('light', 'scene');
  const other = {...device, field: '01020305'};
  capture.session = new PowerSession(other, key);
  other.field = enrolled.field; // Relabelling the input cannot change the bound session.
  assert.deepEqual(assess(capture), unavailable);
});
