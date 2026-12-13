import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Frames, login, sequence} from '../src/mac/protocol.js';
import {acquire} from '../src/mac/host.js';

const hex = (value: string) => Buffer.from(value, 'hex');
void test('synthetic reference session, encrypted read and authenticated notification reject repeated data', () => {
  const challenge = login('example', 'demo', hex('0001020304050607'));
  assert.equal(challenge.request.toString('hex'), '0c0001020304050607a56d559fec34f90d');
  assert.throws(() => challenge.verify(Buffer.alloc(17)));
  const key = challenge.verify(hex('0d08090a0b0c0d0e0f40061edc40a296ac'));
  assert.equal(key.toString('hex'), '9f56c003d380ec9f4cb22e1726fbd4f1');
  const frames = new Frames(key, hex('01020304'), sequence(1));
  assert.equal(frames.encode(Buffer.of(72)).toString('hex'), '010000631b97445109cc5ef1679da863f5661cd9');
  const notify = hex('01020304058421af94dd3edcad2216afe4854225');
  const corrupt = Buffer.from(notify);
  corrupt[7] = 0;
  assert.equal(frames.decode(corrupt), undefined);
  assert.deepEqual(frames.decode(notify), Buffer.of(72,11,23,0,42,139,98,0,0,0));
  assert.equal(frames.decode(notify), undefined);
});

void test('a second writer cannot acquire the host lock until the first closes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sky-lock-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const first = acquire(dir);
  assert.throws(() => acquire(dir));
  first.close();
  acquire(dir).close();
});
