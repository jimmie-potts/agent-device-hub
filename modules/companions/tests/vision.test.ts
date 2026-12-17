import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Camera, VisualResult, VisualWork} from '@jimmie-potts/event-contracts/v2/visual';
import {Vision, type Context, type Trigger} from '../src/vision/owner.js';

function observed(work: VisualWork, at: number): VisualResult {
  const {requestId, eventId, camera, viewRevision, zoneRevision, zoneId, generation, candidates} = work;
  const sample = {requestId, eventId, camera, viewRevision, zoneRevision, zoneId, generation, candidates,
    visibility: 'clear' as const, sampledAtMs: at, expiresAtMs: at + 1900, uncertaintyMs: 0, release: 'confirmed' as const};
  if (work.purpose === 'identity') return {...sample, purpose: 'identity', match: 'recognized'};
  if (work.purpose === 'posture') return {...sample, purpose: 'posture', posture: 'sitting'};
  return {...sample, purpose: 'kitchen', action: 'cooking'};
}
function setup() {
  let now = 10000;
  const timers = new Map<() => void, number>(), calls: VisualWork[] = [];
  const views: Context = {planId: 'studio', floorId: 'one', zoneId: 'counter', zoneRevision: 4, generation: 2,
    candidates: ['track-a'], views: [{camera: 'reachy', revision: 3, purposes: ['identity', 'posture', 'kitchen']},
      {camera: 'pc', revision: 5, purposes: ['identity', 'posture', 'kitchen']}]};
  const control = new AbortController();
  const input: Trigger = {eventId: 'arrival', atMs: now, reason: 'new', purpose: 'identity',
    current: () => views, signal: control.signal};
  let sample: (work: VisualWork, signal: AbortSignal) => Promise<VisualResult | undefined> =
    work => Promise.resolve(observed(work, now));
  const owner = new Vision({now: () => now}, {after(delay, callback) {
    timers.set(callback, now + delay); return () => {timers.delete(callback);};
  }}, {observe: (work, signal) => {calls.push(work); return sample(work, signal);}});
  return {input, owner, calls, views, timers, control, answer: (fn: typeof sample) => {sample = fn;},
    advance: (ms: number) => {now += ms; for (const [fire, due] of timers) if (due <= now) {timers.delete(fire); fire();}}};
}

for (const camera of ['pc', 'reachy'] as const) void test(camera + ' alone can supply a current recognition candidate, never a name', async () => {
  const {owner, input, views, calls, advance} = setup();
  views.views = views.views.filter(view => view.camera === camera);
  const evidence = await owner.observe(input); assert.ok(evidence);
  assert.equal(evidence.activity(), undefined);
  assert.deepEqual(evidence.identity(), {camera, candidate: 'track-a', match: 'recognized', sampledAtMs: 10000, receivedAtMs: 10000, expiresAtMs: 11900});
  assert.deepEqual(calls.map(call => call.camera), [camera]);
  assert.equal(await owner.observe(input), undefined);
  assert.equal(await owner.observe({...input, eventId: 'jitter'}), undefined);
  assert.equal(calls.length, 1);
  advance(1900); assert.equal(evidence.identity(), undefined);
});

void test('an unavailable view permits one fallback but no motion, retries, repeated sensor access or profile writes', async () => {
  const {owner, input, answer, calls, views} = setup();
  answer(work => Promise.resolve(work.camera === 'reachy' ? undefined : observed(work, 10000)));
  const evidence = await owner.observe({...input, purpose: 'kitchen', reason: 'ambiguous'});
  assert.equal(evidence?.activity()?.hint, 'cooking');
  assert.equal(evidence?.identity(), undefined);
  assert.deepEqual(calls.map(call => call.camera), ['reachy', 'pc']);
  assert.equal(new Set(calls.map(call => call.deadlineAtMs)).size, 1);
  views.generation++;
  assert.equal(evidence?.activity(), undefined);
});

void test('a refused or stale view cannot become a label after reconfiguration, crossing or shutdown', async () => {
  for (const change of ['blocked', 'generation', 'floor', 'zone', 'view', 'revocation', 'closed', 'candidate']) {
    const {owner, input, views, control} = setup();
    const evidence = await owner.observe({...input, purpose: 'posture', reason: 'ambiguous'});
    assert.equal(evidence?.activity()?.hint, 'sitting');
    if (change === 'blocked') views.views = [];
    if (change === 'generation') views.generation++;
    if (change === 'floor') views.floorId = 'other';
    if (change === 'zone') views.zoneRevision++;
    if (change === 'view') {const first = views.views[0]; assert.ok(first); first.revision++;}
    if (change === 'revocation') control.abort();
    if (change === 'closed') owner.stop();
    if (change === 'candidate') views.candidates.push('track-b');
    assert.equal(evidence?.activity(), undefined, change);
  }
});

void test('two candidates or a missing grant cannot acquire a view', async () => {
  const {owner, input, views, calls} = setup();
  assert.equal(await owner.observe({...input, current: () => undefined}), undefined);
  views.candidates.push('track-b');
  assert.equal(await owner.observe(input), undefined);
  assert.deepEqual(calls, []);
});

void test('a suspended or cancelled request expires once, interrupts local work and discards late answers', async () => {
  for (const reason of ['disconnect', 'expiry', 'stop']) {
    const {owner, input, advance, answer, calls, timers, control} = setup();
    let interrupted = 0, finish: (() => void) | undefined;
    answer((work, signal) => new Promise(resolve => {
      signal.addEventListener('abort', () => {interrupted++;});
      finish = () => resolve(observed(work, 10000));
    }));
    const pending = owner.observe(input);
    assert.equal(calls.length, 1);
    if (reason === 'expiry') advance(5001);
    else if (reason === 'stop') owner.stop();
    else control.abort();
    assert.equal(await pending, undefined);
    assert.equal(interrupted, 1);
    finish?.();
    assert.equal(timers.size, 0);
    assert.equal(calls.length, 1);
    assert.equal(await owner.observe(input), undefined);
  }
});

void test('lost release evidence quarantines only that host, even for a later unrelated event', async () => {
  const {owner, input, answer, calls, advance} = setup();
  const unavailable = (work: VisualWork): VisualResult => ({...work, visibility: 'unknown', reason: 'busy', release: 'uncertain'});
  answer(work => Promise.resolve(work.camera === 'reachy' ? unavailable(work) : observed(work, work.startedAtMs)));
  await owner.observe(input);
  advance(31000);
  await owner.observe({...input, eventId: 'another', atMs: 41000});
  assert.equal(calls.filter(work => work.camera === 'reachy').length, 1);
  assert.equal(calls.at(-1)?.camera, 'pc');
});

void test('a mismatched host, sample, track or request cannot be consumed', async () => {
  for (const patch of [{camera: 'pc' as Camera}, {sampledAtMs: 9000}, {requestId: 'stale'}, {generation: 7},
    {candidates: ['track-b']}, {expiresAtMs: 15000}, {zoneId: 'elsewhere'}, {viewRevision: 2}]) {
    const {owner, input, answer, views} = setup();
    views.views = views.views.slice(0, 1);
    answer(work => Promise.resolve({...observed(work, 10000), ...patch}));
    assert.equal(await owner.observe(input), undefined);
  }
});

void test('two overlapping identity views cannot resolve disagreement by preferring the second source', async () => {
  const {input, owner, calls, answer} = setup();
  answer(work => {
    const observation = observed(work, 10000);
    return Promise.resolve(work.camera === 'reachy' && observation.visibility === 'clear' && observation.purpose === 'identity'
      ? {...observation, match: 'unknown' as const} : observation);
  });
  assert.equal(await owner.observe(input), undefined);
  assert.deepEqual(calls.map(work => work.camera), ['reachy', 'pc']);
});

void test('unknown sightings stay unnamed even with repeat coverage, and restart rejects an earlier trigger', async () => {
  const {input, owner, answer} = setup();
  answer(work => {
    const observation = observed(work, 10000);
    return Promise.resolve(observation.visibility === 'clear' && observation.purpose === 'identity'
      ? {...observation, match: 'unknown' as const} : observation);
  });
  const evidence = await owner.observe(input);
  assert.equal(evidence?.identity()?.match, 'unknown');
  const afterRestart = new Vision({now: () => 10001}, {after: () => assert.fail()}, {observe: () => assert.fail()});
  assert.equal(await afterRestart.observe(input), undefined);
});

void test('a retired endpoint invalidates held evidence even if the replacement view has the same revision', async () => {
  const {owner, input, views} = setup();
  const read = await owner.observe(input); assert.ok(read); assert.ok(read.identity());
  views.views = views.views.map(view => ({...view}));
  assert.equal(read.identity()?.candidate, 'track-a');
  owner.retire('reachy');
  assert.equal(read.identity(), undefined);
});

void test('a timeout and a refusal leave only counts, never trigger or track data', async () => {
  const {owner, input, answer, advance, views} = setup();
  views.views = views.views.slice(0, 1);
  answer(() => Promise.resolve(undefined));
  assert.equal(await owner.observe(input), undefined);
  advance(30001);
  answer(() => new Promise(() => {}));
  const pending = owner.observe({...input, atMs: 40001, eventId: 'private-second'});
  advance(5000);
  assert.equal(await pending, undefined);
  assert.deepEqual(owner.counts(), {unavailable: 1, expired: 1, interrupted: 0, uncertain: 1});
});

void test('ambiguity and cancellation stay terminal when the first camera cannot confirm release', async () => {
  for (const reason of ['ambiguous', 'cancelled'] as const) {
    const {owner, input, answer, calls} = setup();
    answer(work => Promise.resolve(work.camera === 'pc' ? observed(work, work.startedAtMs) :
      {...work, visibility: 'unknown', reason, release: 'uncertain'}));
    assert.equal(await owner.observe(input), undefined);
    assert.equal(calls.length, 1);
    assert.equal(owner.counts().uncertain, 1);
  }
});

void test('reusing a trigger cannot repurpose or restore revoked evidence', async () => {
  const {owner, input, views, control} = setup();
  const evidence = await owner.observe(input);
  assert.equal(evidence?.identity()?.match, 'recognized');
  const previous = structuredClone(views);
  for (const view of views.views) view.purposes = ['posture'];
  assert.equal(evidence?.identity(), undefined);
  Object.assign(input, {purpose: 'posture', current: () => previous, signal: new AbortController().signal});
  assert.equal(evidence?.identity(), undefined);
  control.abort();
  views.views = previous.views;
  assert.equal(evidence?.identity(), undefined);
});

void test('methods on either an object or its prototype read the current receiver after admission', async () => {
  for (const prototype of [false, true]) {
    const {owner, views, input} = setup();
    class Live {
      live: Context | undefined = views;
      readonly signal = input.signal;
      readonly atMs = input.atMs;
      readonly eventId = input.eventId;
      readonly reason = 'new' as const;
      readonly purpose = 'identity' as const;
      current() {return this.live;}
    }
    const source = prototype ? new Live() : {...new Live(), current() {return this.live;}};
    const evidence = await owner.observe(source);
    assert.equal(evidence?.identity()?.match, 'recognized');
    source.live = {...views, generation: 99, candidates: ['different']};
    assert.equal(evidence?.identity(), undefined);
  }
});
