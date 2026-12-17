import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {coreValidator} from '../dist/v2/families.js';

const {valid} = JSON.parse(readFileSync(new URL('../fixtures/v2/families.json', import.meta.url), 'utf8'));
const validator = coreValidator();
const accepts = message => validator.validate(message, {nowMs: Date.parse(message.time)}).ok;

test('both local cameras have a closed, independently interruptible exchange', () => {
  for (const family of ['visual-endpoint', 'visual-work', 'visual-interrupt', 'visual-result', 'visual-lost']) {
    const sample = valid[family];
    assert.ok(sample, family);
    assert.equal(accepts(sample), true, family);
    for (const field of ['frame', 'template', 'personName', 'transcript', 'deviceId', 'file']) {
      assert.equal(accepts({...sample, data: {...sample.data, [field]: 'private'}}), false, field);
    }
    assert.equal(accepts({...sample, source: 'bunny/parts/unrelated'}), false);
  }
});

test('a request bounds sample count, time, purpose, track generations and eligible cameras', () => {
  const work = valid['visual-work']; assert.ok(work);
  const {startedAtMs} = work.data;
  for (const patch of [{deadlineAtMs: startedAtMs}, {deadlineAtMs: startedAtMs + 5001},
    {candidates: []}, {candidates: ['a', 'a']}, {candidates: ['a', 'b', 'c', 'd', 'e', 'f', 'g']},
    {generation: -1}, {purpose: 'record'}, {camera: 'default'}, {audio: true}, {frames: 2}]) {
    assert.equal(accepts({...work, data: {...work.data, ...patch}}), false);
  }
});

test('a result is tied to its source, expires promptly and carries no stable identity', () => {
  const result = valid['visual-result']; assert.ok(result);
  assert.equal(result.kind, 'command');
  assert.equal(accepts({...result, kind: 'occurrence'}), false);
  const {sampledAtMs} = result.data;
  for (const patch of [{camera: 'pc'}, {expiresAtMs: sampledAtMs}, {expiresAtMs: sampledAtMs + 2001},
    {uncertaintyMs: -1}, {release: 'uncertain'}, {candidates: []}, {profile: 'example'},
    {purpose: 'identity', posture: 'sitting'}, {candidates: ['x', 'y']}, {visibility: 'occluded'}]) {
    assert.equal(accepts({...result, data: {...result.data, ...patch}}), false, JSON.stringify(patch));
  }
  assert.equal(accepts({...result, source: 'bunny/parts/visual-windows', data: {...result.data, camera: 'pc'}}), true);
});
