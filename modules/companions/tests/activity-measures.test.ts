import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {activityConfig} from '../src/activity/observations.js';
import {ActivityStore} from '../src/activity/store.js';
import {labelInput, selectionOf} from '../src/activity/labels.js';
import type {ActivityConfig, LabelInput} from '../src/activity/contract.js';

const map: ApartmentZonesRecord = {id: 'apartment', planId: 'plan', floorId: 'b'.repeat(64), revision: 4,
  zones: [{id: 'counter', roomId: 'studio', name: 'Counter', start: [0, 0], end: [1, 1]}]};
const config: ActivityConfig = {singleOccupant: false, areas: [{area: 'kitchen', zoneId: 'counter', reports: []}]};
const label: LabelInput = {action: 'label', id: 'example', expectedRevision: 0, selection: selectionOf(map), zoneId: 'counter',
  association: 'anonymous', posture: 'standing', activity: 'cooking', fromAtMs: 1000, toAtMs: 5000, purpose: 'evaluation', uncertaintyMs: 0};

const minute = 60000;
const hour = {fromAtMs: '0', toAtMs: String(60 * minute)};
function setup(t: import('node:test').TestContext) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = new ActivityStore(db);
  const add = (id: string, activity: string, from: number, to: number, overrides: Partial<LabelInput> = {}) => {
    const input = labelInput({...label, purpose: 'calibration', association: 'confirmed-owner', activity, id,
      fromAtMs: from * minute, toAtMs: to * minute, ...overrides});
    store.label(input, 2 * 86400000, config, map);
    return store.revision();
  };
  return {store, add, answer: (params = hour) => store.measures(params, 'UTC')};
}

void test('two dishes, hands-on preparation and a confirmed wait count each minute once', t => {
  const {add, answer} = setup(t);
  add('first', 'preparing', 0, 10);
  add('second', 'cooking', 10, 25);
  add('pan', 'cooking', 5, 20);
  add('oven', 'cooking-wait', 20, 60);
  const result = answer();
  assert.equal(result.cooking.activeMs, 25 * minute);
  assert.equal(result.cooking.elapsedMs, 60 * minute);
  assert.equal(result.cooking.ownerActiveMs, 25 * minute);
  assert.equal(result.cooking.ownerElapsedMs, 60 * minute);
  assert.equal(result.cooking.sessions.length, 1);
  assert.equal(result.kitchen.reportedMs, 0);
  assert.equal(result.pacing.estimatedMs, 0);
});

void test('a drink, cleaning, passing through, an ordinary wait and an imprecise note cannot supply a meal', t => {
  const {add, answer} = setup(t);
  add('drink', 'visiting', 0, 1);
  add('pass', 'passing', 1, 2);
  add('tidy', 'cleaning', 2, 10);
  add('wait', 'waiting', 10, 15);
  add('rough', 'preparing', 20, 47, {uncertaintyMs: minute});
  add('reference', 'cooking', 50, 60, {purpose: 'evaluation'});
  const result = answer();
  assert.equal(result.cooking.activeMs, 0);
  assert.equal(result.cooking.elapsedMs, 0);
  assert.equal(result.cooking.status, 'unknown');
  assert.equal(result.kitchen.presenceMs, 15 * minute);
  assert.equal(result.kitchen.reportedMs, 0);
  assert.equal(result.cooking.unknownMs, 50 * minute);
  assert.equal(result.kitchen.visits[0]?.kind, 'lingering');
  assert.equal(result.kitchen.visits[0]?.ids.includes('reference'), false);
});

void test('a corrected or deleted meal updates the answer and never gives the owner a guest’s time', t => {
  const {add, answer, store} = setup(t);
  const revision = add('meal', 'cooking', 0, 10);
  add('guest', 'preparing', 20, 30, {association: 'other'});
  const first = answer();
  assert.equal(first.cooking.sessions.length, 2);
  assert.equal(first.cooking.elapsedMs, 20 * minute);
  assert.equal(first.cooking.ownerElapsedMs, 10 * minute);
  const updated = add('meal', 'cleaning', 0, 10, {expectedRevision: revision});
  assert.equal(answer().cooking.ownerElapsedMs, 0);
  store.edit({action: 'delete', id: 'meal', expectedRevision: updated}, 60 * minute);
  assert.ok(answer().revision > updated);
  assert.equal(answer().cooking.activeMs, 10 * minute);
  assert.doesNotMatch(JSON.stringify(answer()), /"meal"/);
  assert.throws(() => add('meal', 'cooking', 0, 10));
});

void test('a label spanning midnight stays clipped to local-day bounds', t => {
  const {add, store} = setup(t);
  add('night', 'cooking', 1435, 1450);
  assert.equal(store.measures({day: '1970-01-01'}, 'UTC').cooking.activeMs, 5 * minute);
  assert.equal(store.measures({day: '1970-01-02'}, 'UTC').cooking.activeMs, 10 * minute);
  assert.throws(() => store.measures({...hour, destination: 'remote'}, 'UTC'));
  assert.throws(() => store.measures({...hour, activity: 'cooking'}, 'UTC'));
});

void test('only explicitly selected kitchen work areas support a movement opportunity', () => {
  const area = {area: 'kitchen', zoneId: 'counter', workArea: 'preparation'};
  const selected = activityConfig({areas: [area]});
  assert.deepEqual(selected?.areas, [{...area, reports: []}]);
  assert.equal(activityConfig({areas: [{...area, workArea: 'unknown'}]}), undefined);
  assert.equal(activityConfig({areas: [{...area, area: 'couch'}]}), undefined);
});

void test('a contradictory owner label leaves the overlapping work uncertain', t => {
  const {add, answer} = setup(t);
  add('hands', 'cooking', 0, 20);
  add('gone', 'passing', 15, 20);
  const {cooking} = answer();
  assert.equal(cooking.activeMs, 15 * minute);
  assert.equal(cooking.conflictingMs, 5 * minute);
  assert.equal(cooking.unknownMs, 45 * minute);
});

void test('a short pass and a longer visit are distinct even when the room alone cannot explain a task', t => {
  const {add, answer} = setup(t);
  add('quick', 'passing', 0, .25);
  add('stay', 'stationary', 1, 4, {association: 'other'});
  const value = answer();
  assert.deepEqual(value.kitchen.visits.map(visit => visit.kind), ['passing', 'lingering']);
  assert.equal(value.kitchen.presenceMs, 195000);
  assert.equal(value.cooking.status, 'unknown');
  assert.equal(value.pacing.status, 'unknown');
});

void test('daily answers keep confirmed sitting, assumptions and unknown coverage separate at each place', t => {
  const {store} = setup(t);
  const areas = (['couch', 'desk', 'floor'] as const).map(area => ({area, zoneId: area, reports: []}));
  const zones = {...map, zones: areas.map(({area}, index) => ({id: area, roomId: 'studio', name: area,
    start: [index, 0] as [number, number], end: [index + 1, 1] as [number, number]}))};
  const base = {...label, purpose: 'calibration' as const, activity: 'stationary' as const, posture: 'sitting' as const};
  for (const [i, {area}] of areas.entries()) {
    store.label({...base, id: area, zoneId: area, fromAtMs: i * minute, toAtMs: (i + 1) * minute,
      association: i === 0 ? 'confirmed-owner' : i === 1 ? 'one-human' : 'other'}, 60 * minute,
    {areas, singleOccupant: true}, zones);
  }
  const query = () => store.measures(hour, 'UTC', true).places;
  const {couch, desk, floor} = query();
  assert.equal(couch.ownerSittingMs, minute);
  assert.equal(couch.reportedPresenceMs, 0);
  assert.equal(couch.unknownMs, 59 * minute);
  assert.equal(desk.assumedOwnerSittingMs, minute);
  assert.equal(desk.ownerSittingMs, 0);
  assert.equal(store.measures(hour, 'UTC').places.desk.assumedOwnerSittingMs, 0);
  assert.equal(floor.sittingMs, minute);
  assert.equal(floor.ownerSittingMs, 0);
  assert.equal(floor.assumedOwnerSittingMs, 0);
  const original = store.document(hour, 'UTC', true).intervals[0]; assert.ok(original);
  store.label({...base, zoneId: 'couch', id: 'couch', posture: 'standing', expectedRevision: original.revision,
    association: 'confirmed-owner', fromAtMs: 0, toAtMs: minute}, 60 * minute, {areas, singleOccupant: true}, zones);
  assert.equal(query().couch.ownerSittingMs, 0);
  assert.equal(query().couch.presenceMs, minute);
});

void test('a kitchen visit has one category on both sides of midnight, including adjacent contributions', t => {
  const {store, add} = setup(t);
  add('before-midnight', 'stationary', 1439.75, 1440);
  add('after-midnight', 'stationary', 1440, 1440.25);
  for (const [day, id] of [['1970-01-01', 'before-midnight'], ['1970-01-02', 'after-midnight']] as const) {
    const {kitchen, inputs} = store.measures({day}, 'UTC');
    assert.equal(kitchen.presenceMs, 15000);
    assert.equal(kitchen.visits[0]?.kind, 'lingering');
    assert.deepEqual(kitchen.visits[0]?.ids, [id]);
    assert.deepEqual(inputs.map(row => row.id), [id]);
  }
  const day = 86400000;
  assert.equal(store.measures({fromAtMs: String(day - 3000), toAtMs: String(day - 1000)}, 'UTC').kitchen.visits[0]?.kind, 'lingering');
});

void test('incompatible observations for one owner suppress personal work but allow another cook and a confirmed wait', t => {
  const {store, add, answer} = setup(t);
  const desk = {area: 'desk' as const, zoneId: 'work', reports: []};
  const zones: ApartmentZonesRecord = {...map, zones: [...map.zones,
    {id: 'work', roomId: 'studio', name: 'Desk', start: [2, 2], end: [3, 3]}]};
  add('counter', 'cooking', 0, 20);
  const atDesk = {...label, purpose: 'calibration' as const, id: 'desk', zoneId: 'work', fromAtMs: 5 * minute,
    toAtMs: 15 * minute, activity: 'stationary' as const, posture: 'sitting' as const, association: 'confirmed-owner' as const};
  store.label(atDesk, 60 * minute, {...config, areas: [...config.areas, desk]}, zones);
  assert.equal(answer().cooking.ownerActiveMs, 10 * minute);
  assert.equal(answer().cooking.conflictingMs, 10 * minute);
  assert.equal(answer().places.desk.ownerSittingMs, 0);
  add('guest', 'preparing', 7, 10, {association: 'other'});
  store.label({...atDesk, activity: 'cooking-wait', id: 'oven'}, 60 * minute, {...config, areas: [...config.areas, desk]}, zones);
  assert.equal(answer().cooking.activeMs, 13 * minute);
  assert.equal(answer().cooking.ownerElapsedMs, 20 * minute);
  assert.equal(answer().cooking.ownerActiveMs, 10 * minute);
});

function earlierReports(store: ActivityStore) {
  const original = store.document({day: '1970-01-01'}, 'UTC', false).intervals[0];
  assert.ok(original);
  const {label: _removed, ...sample} = original;
  for (let i = 0; i < 4096; i++) {
    const id = 'previous-' + String(i);
    store.save({...sample, fromAtMs: i, toAtMs: i + 1, id, continuityId: id, association: 'anonymous', revision: 0,
      posture: 'unknown', basis: 'point', evidence: {...sample.evidence, algorithm: 'reported',
        sources: [{sensorId: 'west', channel: 'target-1', mappingRevision: 1, calibrationRevision: 1,
          firstReceivedAtMs: i, receivedAtMs: i, firstRevision: 1, revision: 1}]}});
  }
}

void test('a held-out label cannot expand a daily read into unrelated history', t => {
  const {store, add} = setup(t);
  add('independent', 'visiting', 0, 1441, {purpose: 'evaluation', association: 'one-human'});
  earlierReports(store);
  assert.deepEqual(store.measures({day: '1970-01-02'}, 'UTC', true).inputs, []);
});

void test('a posture disagreement cannot erase an agreed location or supply sitting time', t => {
  const {add, answer, store} = setup(t);
  add('a', 'stationary', 0, 10, {posture: 'sitting'});
  add('b', 'stationary', 0, 10, {posture: 'standing'});
  assert.equal(answer().kitchen.presenceMs, 10 * minute);
  assert.equal(answer().kitchen.unknownMs, 50 * minute);
  const areas = [{area: 'desk' as const, zoneId: 'counter', reports: []}];
  for (const posture of ['sitting', 'standing'] as const) {
    store.label({...label, purpose: 'calibration', id: posture, activity: 'stationary', association: 'confirmed-owner',
      fromAtMs: 20 * minute, toAtMs: 30 * minute, posture}, 60 * minute, {singleOccupant: false, areas}, map);
  }
  const {desk} = answer().places;
  assert.equal(desk.presenceMs, 10 * minute);
  assert.equal(desk.unknownMs, 50 * minute);
  assert.equal(desk.ownerSittingMs, 0);
});

void test('work at a desk yesterday does not use today’s attribution or concurrency budget', t => {
  const {store} = setup(t);
  const areas = [{area: 'desk' as const, zoneId: 'counter', reports: []}];
  const example = {...label, purpose: 'calibration' as const, activity: 'stationary' as const, association: 'one-human' as const,
    fromAtMs: 0, toAtMs: 1439 * minute};
  const yesterday = {singleOccupant: true, areas};
  store.label(example, 1440 * minute, yesterday, map);
  earlierReports(store);
  assert.equal(store.measures({day: '1970-01-02'}, 'UTC', true).inputs.length, 0);
  for (let i = 0; i < 65; i++) store.label({...example, fromAtMs: 1438 * minute,
    id: 'late-' + String(i)}, 1440 * minute, yesterday, map);
  for (const single of [true, false]) {
    assert.equal(store.measures({day: '1970-01-02'}, 'UTC', single).inputs.length, 0);
    assert.equal(store.measures({fromAtMs: '86400000', toAtMs: '86400001'}, 'UTC', single).inputs.length, 0);
  }
});
