import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import type {SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {ActivityConfig, LabelInput, Period, Interval} from '../src/activity/contract.js';
import {reduced, slices} from '../src/activity/features.js';
import {ActivityStore} from '../src/activity/store.js';
import {algorithm, variants} from '../src/activity/filter.js';
import {compare, type SignalRead} from '../src/activity/comparison.js';

const day = 86400000, a = day * 2, b = day * 3;
const map: ApartmentZonesRecord = {id: 'apartment', planId: 'plan', floorId: 'a'.repeat(64), revision: 3,
  zones: [{id: 'work', name: 'Desk', roomId: 'study', start: [0, 0], end: [2, 2]}]};
const config: ActivityConfig = {areas: [{area: 'desk', zoneId: 'work', reports: []}], singleOccupant: false};
const selection = {planId: map.planId, floorId: map.floorId, zoneRevision: map.revision};
const query = {fromDay: '1970-01-03', untilDay: '1970-01-05'};
const runId = '00000000-0000-0000-0000-000000000000';

function example(start: number, positive: boolean): LabelInput {
  return {action: 'label', expectedRevision: 0, id: 'label-' + String(start), zoneId: 'work', selection,
    fromAtMs: start, toAtMs: start + 3000, uncertaintyMs: 0, association: positive ? 'one-human' : 'other',
    posture: positive ? 'sitting' : 'standing', purpose: start >= b ? 'evaluation' : 'calibration', activity: positive ? 'stationary' : 'passing'};
}
function visit(id: string, fromAtMs: number, toAtMs: number, filtered = false): Interval {
  const source = {sensorId: 'east', channel: 'target-1', revision: 2, firstRevision: 1, receivedAtMs: toAtMs,
    firstReceivedAtMs: fromAtMs, mappingRevision: 1, calibrationRevision: 2};
  const links = [{sensorId: source.sensorId, channel: source.channel, runId, connection: 1, firstSequence: 1, sequence: 4}];
  return {id, continuityId: id, schema: 'activity-interval/1.0', fromAtMs, toAtMs, recordedAtMs: toAtMs,
    revision: 0, association: 'anonymous', posture: 'unknown', occupancy: 'occupied', basis: filtered ? 'estimate' : 'point',
    location: {zoneId: 'work', area: 'desk'}, evidence: {...selection, ambiguousTargets: false, areaZones: ['work'],
      sources: [source], algorithm: filtered ? algorithm : 'zone-v1',
      ...(filtered ? {filter: {parameters: variants.robust, reason: 'departure' as const, links, primary: 'east'}} : {})}};
}
function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  const batches: SignalBatch[] = [];
  const add = (input: LabelInput, duration = 3000, estimate = 0) => {
    const {fromAtMs: start, id} = input;
    if (duration > 0) store.save(visit('raw-' + id, start, start + duration));
    if (estimate > 0) store.save(visit('estimate-' + id, start + 250, start + 250 + estimate, true));
    store.label(input, 5 * day, config, map);
    for (let receivedAtMs = start; receivedAtMs < start + duration; receivedAtMs += 1000) {
      batches.push({sensorId: 'east', runId, sequence: batches.length + 1, connection: 1, mappingRevision: 1,
        calibrationRevision: {status: 'known', value: 2}, event: 'readings', receivedAtMs, dropped: 0,
        configured: ['occupancy', 'pir'], readings: [{channel: 'pir', receivedAtMs, possiblyCached: false,
          status: 'reported', value: input.activity === 'passing', unit: 'binary'}]});
    }
  };
  const read: SignalRead = windows => Promise.resolve(batches.filter(batch => windows.some(({fromAtMs, toAtMs}) =>
    batch.receivedAtMs >= fromAtMs && batch.receivedAtMs < toAtMs)));
  const run = (params: Record<string, string> = query, provider = read) =>
    compare(store, params, 'UTC', provider, new AbortController().signal);
  return {store, add, run, batches, read};
}

void test('identical days reproduce private scores, gaps, misses, boundary errors and each omitted feature', async t => {
  const {store, add, run, batches} = setup(t);
  add(example(a, true)); add(example(a + 5000, false));
  add(example(b, true), 3000, 2500); add(example(b + 5000, false), 3000, 500); add(example(b + 10000, true), 0);
  const revision = store.revision();
  const report = await run();
  assert.deepEqual(await run({...query, expected: report.fingerprint}), report);
  assert.equal(report.promoted, false);
  assert.equal(store.revision(), revision);
  const stationary = report.results.find(row => row.outcome === 'stationary');
  assert.ok(stationary);
  assert.equal(stationary.raw.falsePositives, 1);
  assert.equal(stationary.observedMs.pir, 6000);
  assert.equal(stationary.observedMs.static, 0);
  assert.equal(stationary.decision, 'lower-error');
  assert.equal(stationary.rules.missed, 1);
  assert.equal(stationary.rules.startErrorMs, 250);
  assert.equal(stationary.rules.endErrorMs, 250);
  assert.equal(stationary.rules.durationErrorMs, 4000);
  assert.equal(stationary.rules.falsePositives, 1);
  assert.equal(stationary.learned.unknownMs, 3000);
  assert.equal(stationary.learned.coveredMs, 6000);
  assert.equal(stationary.learned.falsePositives, 0);
  assert.ok(stationary.without.pir.durationErrorMs > stationary.learned.durationErrorMs);
  assert.equal(report.results.find(row => row.outcome === 'sitting')?.decision, 'insufficient-data');
  assert.equal(JSON.stringify(report).includes('label-'), false);
  const last = batches.at(-1); assert.ok(last);
  last.dropped = 1;
  await assert.rejects(run({...query, expected: report.fingerprint}), /revision-conflict/);
});

void test('ambiguous guest or pet observations and camera silence never give a personal posture result', async t => {
  const {add, run, store} = setup(t);
  add(example(a, true)); add(example(a + 5000, false));
  add(example(b, true)); add({...example(b + 5000, false), posture: 'unknown', association: 'anonymous'}, 0);
  const ambiguous = visit('another-target', b + 5000, b + 8000);
  ambiguous.evidence.ambiguousTargets = true;
  store.save(ambiguous);
  const report = await run();
  assert.equal(report.results.find(row => row.outcome === 'sitting')?.learned.coveredMs, 0);
  assert.ok(!JSON.stringify(report).includes('owner'));
});

void test('corrected, withdrawn and imprecise examples do not enter either group or the history reader', async t => {
  const {store, add, run} = setup(t);
  const calibration = example(a, true), evaluation = example(b, false);
  add(calibration); add(evaluation); add({...example(b + 9000, false), uncertaintyMs: 500});
  const first = await run();
  const edited = store.examples('calibration', {fromAtMs: a, toAtMs: b}).records[0]; assert.ok(edited);
  store.label({...calibration, expectedRevision: edited.revision, activity: 'passing'}, 5 * day, config, map);
  await assert.rejects(run({...query, expected: first.fingerprint}), /revision-conflict/);
  const seen: Period[] = [];
  const second = await run(query, windows => {seen.push(...windows); return Promise.resolve([]);});
  assert.deepEqual(seen, [{fromAtMs: b, toAtMs: b + 3000}]);
  const removed = store.examples('evaluation', {fromAtMs: b, toAtMs: b + day}).records.find(row => row.id === evaluation.id);
  assert.ok(removed);
  store.edit({action: 'delete', id: removed.id, expectedRevision: removed.revision}, 5 * day);
  await assert.rejects(run({...query, expected: second.fingerprint}), /revision-conflict/);
  assert.deepEqual((await run()).results, []);
});

void test('mixed days, shared visits, ambiguous overlapping windows and changes while reading refuse comparison', async t => {
  for (const mode of ['day', 'visit', 'overlap', 'during']) {
    const {store, add, run} = setup(t);
    add(example(a, true));
    if (mode === 'day') add({...example(a + 5000, false), purpose: 'evaluation'});
    if (mode === 'overlap') add(example(a + 1000, false));
    if (mode === 'visit') {
      add(example(b, false));
      store.save(visit('overnight', a, b + 3000));
    }
    await assert.rejects(run(query, () => {
      if (mode === 'during') add(example(b, false));
      return Promise.resolve([]);
    }), /revision-conflict/, mode);
  }
});

void test('the comparison accepts only bounded local days, a matching digest and an available history reader', async t => {
  const {run, add} = setup(t); add(example(a, false));
  for (const params of [{}, {...query, expected: 'bad'}, {...query, cloud: 'yes'}, {...query, untilDay: '1971-10-01'},
    {...query, fromDay: '1970-02-31'}, {...query, untilDay: query.fromDay}]) await assert.rejects(run(params), /invalid-request|capacity/);
  await assert.rejects(run({...query, destination: 'remote'}), /forbidden/);
  await assert.rejects(run(query, () => Promise.reject(new Error('unavailable'))), /unavailable/);
});

void test('a stored filtered result can change on fixed evidence without changing the independent input fingerprint', async t => {
  const {store, add, run, batches} = setup(t);
  add(example(a, true)); add(example(a + 5000, false)); add(example(b, true)); add(example(b + 5000, false));
  const before = await run();
  store.save(visit('filtered', b, b + 3000, true));
  const after = await run({...query, evidence: before.evidence});
  assert.notEqual(after.fingerprint, before.fingerprint);
  assert.equal(after.evidence, before.evidence);
  assert.equal(after.results[0]?.decision, 'insufficient-data');
  assert.deepEqual(after.results[0]?.learned, before.results[0]?.learned);
  const first = batches[0]; assert.ok(first);
  first.dropped++;
  await assert.rejects(run({...query, evidence: before.evidence}), /revision-conflict/);
});

void test('only calibration affects the fit and only qualified visual support enables a posture score', async t => {
  const {store, add, run} = setup(t);
  for (const start of [a, a + 5000, b, b + 5000]) {
    const positive = start % day === 0;
    add(example(start, positive));
    const parent = visit('visit-' + String(start), start, start + 3000, true);
    store.save(parent);
    const filter = parent.evidence.filter; assert.ok(filter);
    const cue = {camera: 'pc' as const, sampledAtMs: start + 1000, receivedAtMs: start + 1100, expiresAtMs: start + 2800};
    store.save({...parent, id: 'posture-' + String(start), fromAtMs: cue.sampledAtMs, toAtMs: start + 2000,
      recordedAtMs: start + 2100, posture: positive ? 'sitting' : 'standing', association: 'one-human',
      evidence: {...parent.evidence, visual: cue, filter: {...filter, reason: 'posture'}}});
  }
  const report = await run();
  const result = report.results.find(row => row.outcome === 'sitting'); assert.ok(result);
  assert.equal(result.raw.coveredMs, 0);
  assert.equal(result.learned.coveredMs, 2000);
  assert.equal(result.rules.unknownMs, 4000);
  assert.equal(result.learned.predictedMs, 1000);
  assert.equal(result.without.visual.coveredMs, 0);
  assert.equal(result.decision, 'no-improvement');
});

void test('a held-out target never supplies a missing training class or upgrades cached, conflicting or mismatched signals', async t => {
  const {add, run, batches} = setup(t);
  add(example(a, true)); add(example(b, true)); add(example(b + 5000, false));
  const initial = await run();
  assert.equal(initial.results[0]?.decision, 'insufficient-data');
  assert.equal(initial.results[0]?.learned.coveredMs, 0);
  add(example(a + 5000, false));
  for (const batch of batches) {
    const first = batch.readings[0]; assert.ok(first);
    if (batch.receivedAtMs < b || first.status !== 'reported') continue;
    switch (batch.receivedAtMs % 5000) {
      case 0: first.possiblyCached = true; break;
      case 1000: batch.mappingRevision++; break;
      default: batch.readings.push({...first, value: first.value !== true});
    }
  }
  const result = await run();
  assert.equal(result.results[0]?.learned.coveredMs, 0);
  assert.equal(result.results[0]?.decision, 'insufficient-data');
});

void test('a range cannot hide evaluation days or visits that extend beyond the selection', async t => {
  for (const condition of ['day', 'visit', 'different'] as const) {
    const {store, add, run} = setup(t);
    const start = condition === 'day' ? a - 1500 : a - 6000;
    add({...example(start, false), purpose: 'evaluation'});
    add(example(a + 3000, true));
    add(example(b, false));
    if (condition === 'visit') store.save(visit('lasting', start, a + 6000));
    if (condition === 'different') assert.equal((await run()).results[0]?.calibration.on, 1);
    else await assert.rejects(run(), /revision-conflict/, condition);
  }
});

void test('other zones, old map revisions and vacancies do not connect occupied desk visits', async t => {
  const {store, add, run} = setup(t);
  add(example(a, true)); add(example(b, false));
  const baseline = await run();
  for (const kind of ['other-zone', 'old-floor', 'old-zone']) {
    const row = visit(kind, a, b + 3000);
    if (kind === 'other-zone') {
      row.location = {zoneId: 'floor', area: 'floor'};
      row.evidence.areaZones = ['floor'];
    } else if (kind === 'old-floor') row.evidence.floorId = 'b'.repeat(64);
    else row.evidence.zoneRevision--;
    store.save(row);
    assert.equal((await run()).fingerprint, baseline.fingerprint, kind);
  }
  store.save({...visit('vacant', a, b + 3000), occupancy: 'vacant'});
  assert.equal((await run()).results[0]?.raw.unknownMs, 3000);
});

void test('a saved deterministic visit is graded even when the raw checkpoint was delayed or deleted', async t => {
  const {store, add, run} = setup(t);
  add(example(b, true), 0);
  store.save(visit('rules-only', b, b + 3000, true));
  for (const lag of [3000, 250]) {
    if (lag !== 3000) store.save(visit('delayed-raw', b + lag, b + 3000));
    const outcome = (await run()).results[0]; assert.ok(outcome);
    assert.equal(outcome.raw.unknownMs, lag);
    assert.equal(outcome.rules.predictedMs, 3000);
    assert.equal(outcome.rules.startErrorMs, 0);
    assert.equal(outcome.rules.missed, 0);
  }
});

void test('no eligible labels give an explicit outcome and unavailable inputs cast no votes', async t => {
  const {add, batches, run} = setup(t);
  const empty: {decision?: string; results: unknown[]} = await run();
  assert.equal(empty.decision, 'insufficient-data');
  add(example(a, true)); add(example(a + 5000, false), 1000);
  add(example(b, true)); add(example(b + 5000, false));
  batches.length = 0;
  const result = (await run()).results[0]; assert.ok(result);
  assert.equal(result.observedMs.point, 6000);
  assert.equal(result.observedMs.stock, 0);
  assert.equal(result.observedMs.secondPro, 0);
  assert.equal(result.without.point.coveredMs, 0);
});

void test('target detail groups qualify independently by slot, unit, freshness and receipt time', async t => {
  const {add, batches, run} = setup(t);
  for (const start of [a, a + 5000, b, b + 5000]) add(example(start, start % day === 0));
  for (const batch of batches) {
    batch.readings = [];
    const {receivedAtMs} = batch;
    for (const [field, unit] of [['angle', 'deg'], ['resolution', 'mm'], ['distance', 'cm']] as const) {
      for (const offset of [0, 100]) {
        batch.readings.push({channel: 'target-1-' + field, value: 5 + (receivedAtMs % day >= 5000 ? offset / 100 : 0),
          receivedAtMs: receivedAtMs + offset, status: 'reported', possiblyCached: false, unit});
      }
    }
  }
  const result = (await run()).results[0]; assert.ok(result);
  for (const key of ['angle', 'distance', 'resolution']) {
    assert.equal((result.observedMs as Record<string, number>)[key], 6000);
    assert.ok(Object.hasOwn(result.without, key));
  }
  assert.equal(result.learned.durationErrorMs, 0);
  for (const batch of batches) for (const item of batch.readings) {
    if (item.channel.endsWith('-distance')) item.possiblyCached = true;
    if (item.channel.endsWith('-angle')) item.unit = 'unknown';
    if (item.channel.endsWith('-resolution')) item.channel = 'target-2-resolution';
  }
  const unavailable = (await run()).results[0]; assert.ok(unavailable);
  for (const key of ['angle', 'distance', 'resolution']) assert.equal((unavailable.observedMs as Record<string, number>)[key], 0);
  assert.equal(unavailable.learned.coveredMs, 0);
});

void test('a clipped label reserves visits inside the range without becoming an example', async t => {
  for (const side of ['start', 'end']) {
    const {add, run, store} = setup(t);
    const start = side === 'start' ? a - 1000 : b + day - 1000;
    add(example(start, side === 'start'), 0);
    add(example(side === 'start' ? b : a, false), 0);
    store.save(visit('shared', a, b + day));
    await assert.rejects(run(), /revision-conflict/, side);
  }
});

void test('a receipt during a raw disagreement cannot leak to either side of that disagreement', async t => {
  const {add, batches, run, store} = setup(t);
  add(example(b, true), 1000);
  store.save({...visit('gap', b + 200, b + 800), occupancy: 'vacant'});
  const batch = batches[0]; assert.ok(batch);
  batch.readings = [{channel: 'pir', value: true, unit: 'binary', receivedAtMs: b + 500, status: 'reported', possiblyCached: false},
    ...[500, 600].map(offset => ({channel: 'target-1-distance', value: offset, unit: 'mm' as const,
      receivedAtMs: b + offset, status: 'reported' as const, possiblyCached: false}))];
  const result = (await run()).results[0]; assert.ok(result);
  assert.equal(result.observedMs.pir, 0);
  assert.equal(result.observedMs.distance, 0);
  const first = batch.readings[0]; assert.ok(first);
  first.receivedAtMs = b + 100;
  assert.equal((await run()).results[0]?.observedMs.pir, 200);
});

void test('a learner abstaining on one class cannot beat rules covering disjoint evidence', async t => {
  for (const mode of ['no-negative', 'disjoint', 'partial']) {
    const {add, batches, run, store} = setup(t);
    add(example(a, true)); add(example(a + 5000, false));
    add(example(b, true)); add(example(b + 5000, false));
    store.save(visit('negative-only', b + 5000, b + 6000, true));
    if (mode !== 'no-negative') store.save(visit('positive-too', b, b + 1000, true));
    for (const batch of batches) if (batch.receivedAtMs >= b + 5000 &&
      (mode === 'no-negative' || batch.receivedAtMs < b + 6000 || mode === 'partial' && batch.receivedAtMs > b + 6000)) batch.dropped++;
    assert.equal((await run()).results[0]?.decision, 'insufficient-data', mode);
  }
});

void test('day and visit isolation applies before selecting activity or posture examples', async t => {
  for (const mode of ['day', 'visit', 'outside']) {
    const {add, run, store} = setup(t);
    const start = mode === 'outside' ? a - 6000 : a;
    add({...example(start, false), purpose: 'calibration', activity: 'waiting'});
    const held = mode === 'day' ? a + 6000 : b;
    add({...example(held, true), purpose: 'evaluation'});
    if (mode !== 'day') store.save(visit('both', start, held + 3000));
    await assert.rejects(run(), /revision-conflict/, mode);
  }
});

void test('a standing visitor supplies posture alone and the same cue survives a rules change', async t => {
  function replay(id: string, posture: 'standing' | 'sitting', evidence?: string) {
    const {store, add, run} = setup(t);
    add({...example(b, false), activity: 'visiting'});
    const parent = visit('visit-' + id, b, b + 3000, true);
    store.save(parent);
    const filter = parent.evidence.filter; assert.ok(filter);
    const cue = {camera: 'pc' as const, sampledAtMs: b + 1000, receivedAtMs: b + 1100, expiresAtMs: b + 2800};
    assert.ok(store.save({...parent, id: 'posture-' + id, fromAtMs: cue.sampledAtMs, toAtMs: b + 2000,
      recordedAtMs: b + (id === 'before' ? 2100 : 2200), posture, association: 'one-human',
      evidence: {...parent.evidence, visual: cue, filter: {...filter, reason: 'posture'}}}));
    return run(evidence !== undefined ? {...query, evidence} : query);
  }
  const before = await replay('before', 'standing');
  assert.deepEqual(before.results.find(row => row.outcome === 'stationary')?.evaluation, {on: 0, off: 0});
  assert.equal(before.results.find(row => row.outcome === 'sitting')?.evaluation.off, 1);
  const after = await replay('after', 'standing', before.evidence);
  assert.notEqual(before.fingerprint, after.fingerprint);
  assert.deepEqual(before.results[1]?.learned, after.results[1]?.learned);
  await assert.rejects(replay('changed', 'sitting', before.evidence), /revision-conflict/);
});

void test('a prior rule version stays readable when the working thresholds change', async t => {
  const {add, run} = setup(t);
  add(example(b, true), 3000, 2500);
  const before = await run();
  const old = variants.robust;
  try {
    variants.robust = {...old, settleMs: old.settleMs + 500};
    const after = await run({...query, evidence: before.evidence});
    assert.notEqual(before.fingerprint, after.fingerprint);
    assert.deepEqual(before.results[0]?.rules, after.results[0]?.rules);
    assert.deepEqual(after.methods.parameters, old);
    assert.deepEqual(Reflect.get(after.methods, 'working'), {algorithm, parameters: variants.robust});
  } finally {variants.robust = old;}
});

void test('omitting the second Pro or the only matching location source removes its PIR evidence', async t => {
  for (const channel of ['target-1', 'zone-desk']) {
    const {add, run, store, batches} = setup(t);
    for (const start of [a, a + 5000, b, b + 5000]) {
      add(example(start, start % day === 0));
      const other = visit('west-' + String(start), start, start + 3000);
      const source = other.evidence.sources[0]; assert.ok(source);
      other.evidence.sources = [{...source, sensorId: 'west', channel}];
      if (channel === 'zone-desk') other.basis = 'stock-zone';
      store.save(other);
    }
    for (const batch of batches) batch.sensorId = 'west';
    const result = (await run()).results[0]; assert.ok(result);
    assert.equal(result.learned.coveredMs, 6000);
    assert.equal(result.without.secondPro.coveredMs, 0);
    assert.equal(result.without[channel === 'target-1' ? 'point' : 'stock'].coveredMs, 0);
    if (channel === 'zone-desk') assert.equal(result.without.point.coveredMs, 6000);
  }
});

void test('fragmented visits outside the selected days use one bounded label lookup', async t => {
  const {store, add, run} = setup(t);
  add(example(a, true));
  for (let i = 1; i <= 100; i++) {
    store.save({...visit('earlier-' + String(i), a - i * 1000, a - i * 1000 + 999), continuityId: 'raw-label-' + String(a)});
  }
  const lookups = t.mock.method(store, 'comparisonLabels');
  await run();
  assert.ok(lookups.mock.callCount() <= 2);
});

void test('declining part of a rule-covered negative is not an improvement with both classes covered', async t => {
  const {add, run, store, batches} = setup(t);
  for (const start of [a, a + 5000, b, b + 5000]) add(example(start, start % day === 0));
  store.save(visit('positive', b, b + 2000, true));
  store.save(visit('negative', b + 5000, b + 7000, true));
  const missing = batches.find(batch => batch.receivedAtMs === b + 6000); assert.ok(missing);
  missing.dropped++;
  const result = (await run()).results[0]; assert.ok(result);
  assert.equal(result.learned.coveredMs, 5000);
  assert.equal(result.rules.coveredMs, 4000);
  assert.equal(result.decision, 'no-improvement');
});

void test('an omitted Pro cannot split a retained distance pair, but real gaps and track changes still can', async t => {
  for (const mode of ['continuous', 'omitted-ambiguity', 'gap', 'slot', 'session', 'revision']) {
    const {add, store, batches, run} = setup(t);
    for (const start of [a, a + 5000, b, b + 5000]) {
      add({...example(start, start % day === 0), toAtMs: start + 1000}, 0);
      const first = visit('visit-' + String(start), start, start + 200);
      store.save(first);
      const both = visit('both-' + String(start), start + (mode === 'gap' ? 201 : 200), start + 1000);
      if (mode !== 'session') both.continuityId = first.continuityId;
      both.basis = 'combined';
      const source = both.evidence.sources[0]; assert.ok(source);
      if (mode === 'omitted-ambiguity') {
        both.evidence.ambiguousTargets = true;
        for (const channel of ['target-1', 'target-2']) both.evidence.sources.push({...source, sensorId: 'west', channel});
      }
      if (mode === 'slot') source.channel = 'target-2';
      if (mode === 'revision') source.mappingRevision++;
      both.evidence.sources.push({...source, sensorId: 'west', channel: 'zone-hall'});
      store.save(both);
      batches.push({sensorId: 'east', runId, sequence: batches.length + 1, connection: 1, mappingRevision: 1,
        calibrationRevision: {status: 'known', value: 2}, event: 'readings', receivedAtMs: start + 100, dropped: 0,
        configured: ['target-1-distance'], readings: [100, 900].map(offset => ({channel: 'target-1-distance',
          receivedAtMs: start + offset, possiblyCached: false, status: 'reported', unit: 'mm',
          value: start % day === 0 ? 500 : offset}))});
    }
    const row = (await run()).results[0]; assert.ok(row);
    for (const group of ['stock', 'secondPro'] as const) {
      if (mode === 'omitted-ambiguity' && group === 'stock') continue;
      assert.equal(row.without[group].coveredMs, mode === 'continuous' || mode === 'omitted-ambiguity' ? 2000 : 0, mode + '/' + group);
    }
  }
});

void test('a held-out posture label cannot select the training sensor for a stationary run', async t => {
  const {add, run, store} = setup(t);
  for (const start of [a, a + 5000, b, b + 5000]) add(example(start, start % day === 0));
  const before = await run();
  const extra = visit('other', b + 10000, b + 13000);
  for (const source of extra.evidence.sources) source.sensorId = 'alpha';
  store.save(extra);
  add({...example(b + 10000, false), activity: 'waiting'}, 0);
  assert.deepEqual((await run()).results[0]?.without.secondPro, before.results[0]?.without.secondPro);
});

void test('all reference windows share one bounded lookup including evidence spanning a window', async t => {
  const {add, store, run} = setup(t);
  for (let i = 0; i < 64; i++) add(example(b + 5000 * i, true), 0);
  store.save(visit('spanning', b - 5000, b + 400000));
  const reads = t.mock.method(store, 'comparisonEvidence');
  const report = await run();
  assert.equal(report.results[0]?.raw.coveredMs, 64 * 3000);
  assert.equal(reads.mock.callCount(), 1);
});

void test('omitting a target never removes the ambiguity veto on a visual posture cue', t => {
  const {add, store} = setup(t);
  add(example(a, true), 0);
  const label = store.examples('calibration', {fromAtMs: a, toAtMs: b}).records[0]; assert.ok(label);
  const first = visit('point', a, a + 500);
  const second = {...visit('ambiguous', a + 500, a + 1000), continuityId: first.id};
  second.evidence.ambiguousTargets = true;
  const source = second.evidence.sources[0]; assert.ok(source);
  second.evidence.sources.push({...source, sensorId: 'west'});
  const cue = visit('visual', a, a + 1000, true);
  cue.posture = 'sitting';
  cue.evidence.visual = {camera: 'pc', sampledAtMs: a, receivedAtMs: a + 100, expiresAtMs: a + 1700};
  const parts = slices(reduced({label, rows: [first, second, cue]}, 'secondPro', 'east'), []);
  assert.deepEqual(parts.slice(0, 2).map(part => [part.fromAtMs, part.toAtMs, part.features.visual]),
    [[a, a + 500, true], [a + 500, a + 1000, undefined]]);
});
