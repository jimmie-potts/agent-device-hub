import type {SyncHandler, SyncOptions} from '@jimmie-potts/sdk';
import type {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createPresenceModule, presenceSchemas} from '@jimmie-potts/presence-pro';
import {SimulatedPresence, SYNTHETIC_SECTION} from '@jimmie-potts/presence-pro/testing';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {syntheticApartment} from './fixtures/apartment.js';
import {createCompanionsModule, type ActivityDocument, type ActivityMeasures} from '@jimmie-potts/companions';
import {createCoreModule} from './fixtures/core.js';
import {contextOf, edgeConfig, fixture, flush, it, manualClock, run, stateDir, waitFor} from './support.js';

const ingester = {source: 'bunny/parts/activity-ingester', token: 'synthetic-activity-ingest-token', scopes: ['ingest'] as const};
const reader = {source: 'bunny/parts/activity-reader', token: 'synthetic-activity-read-token', scopes: ['read'] as const};
const operator = {source: 'bunny/parts/activity-operator', token: 'synthetic-activity-control-token', scopes: ['read', 'control'] as const};
const endpoint = '/modules/companions/content/activity-history';

it('a local day without observations has full unknown coverage and requires read access', async context => {
  const files = await edgeConfig(context, [reader, operator, ingester], {launcher: false,
    modules: {companions: {assistant: {historyTimeZone: 'America/New_York'}}}});
  const {runtime} = await run(context, {modules: [createCoreModule(), createCompanionsModule()], configFile: files.config, edge: {schemas: {}}});
  const day = new URL(endpoint + '?day=2026-03-08', runtime.url);
  assert.equal((await fetch(day)).status, 401);
  assert.equal((await fetch(day, {headers: {authorization: `Bearer ${ingester.token}`}})).status, 403);
  const headers = {authorization: `Bearer ${reader.token}`};
  const answer = await fetch(day, {headers});
  assert.equal(answer.status, 200);
  const doc = await answer.json() as {schema: string; totals: {unknownMs: number; sittingMs: number}; sessions: unknown[]};
  assert.equal(doc.schema, 'activity-history/1.0');
  assert.equal(doc.totals.unknownMs, 23 * 3_600_000);
  assert.equal(doc.totals.sittingMs, 0);
  assert.deepEqual(doc.sessions, []);
  const measures = new URL('/modules/companions/content/activity-measures?day=2026-03-08', runtime.url);
  assert.equal((await fetch(measures)).status, 401);
  assert.equal((await fetch(measures, {headers: {authorization: `Bearer ${ingester.token}`}})).status, 403);
  const summary = await (await fetch(measures, {headers})).json() as {cooking: {unknownMs: number}};
  assert.equal(summary.cooking.unknownMs, 23 * 3_600_000);
  measures.searchParams.set('destination', 'assistant');
  assert.equal((await fetch(measures, {headers})).status, 403);
  day.searchParams.set('destination', 'assistant');
  assert.equal((await fetch(day, {headers})).status, 403);
});

async function apartment(context: Parameters<Parameters<typeof it>[1]>[0], stock = false, kitchen = false, stations = false) {
  const dir = await stateDir(context), model = syntheticApartment(), folder = join(dir, 'modules/core/apartment');
  await mkdir(folder, {recursive: true, mode: 0o700});
  await writeFile(join(folder, 'active.json'), JSON.stringify(model), {mode: 0o600});
  const section = structuredClone(SYNTHETIC_SECTION);
  for (const sensor of section.sensors) {
    sensor.roomId = 'studio';
    if (stock) for (const zone of sensor.zones) zone.roomId = 'studio';
    assert.ok(sensor.calibration);
    sensor.calibration.tx = 1;
  }
  const reports = stock ? [{sensorId: 'presence-b', zoneId: 'zone-one'}] : [];
  const files = await edgeConfig(context, [reader, operator], {launcher: false, modules: {
    'presence-pro': section, companions: {activity: {areas: stations ?
      [{area: 'kitchen', zoneId: 'sofa', workArea: 'sink'}, {area: 'kitchen', zoneId: 'work', workArea: 'preparation'}] :
      [{area: 'couch', zoneId: 'sofa', reports}, {area: kitchen ? 'kitchen' : 'desk', zoneId: 'work'}], singleOccupant: true}},
  }});
  const device = new SimulatedPresence(), core = createCoreModule(), watcher = fixture('zone-viewer');
  const start = Date.now(), clock = manualClock(start);
  const companions = createCompanionsModule();
  let db: DatabaseSync | undefined;
  const startCompanions = companions.start.bind(companions);
  let syncGap: (() => void) | undefined;
  companions.start = value => {
    db = value.database();
    return startCompanions({...value, sdk: {...value.sdk, sync<T extends object>(families: readonly string[], handler: SyncHandler<T>, options: SyncOptions) {
      if (families.includes('presence-observation')) syncGap = options.onRestarted;
      return value.sdk.sync(families, handler, options);
    }}});
  };
  const {runtime, logs} = await run(context, {stateDir: dir, configFile: files.config, clock, scheduler: clock.scheduler,
    modules: [core, watcher, createPresenceModule({native: (sensor, secrets, callbacks) =>
      device.native(sensor, secrets, {...callbacks, report: reading => callbacks.report(
        reading.key === 2 || reading.key === 3 ? {...reading, unit: 'mm'} : reading)})}), companions], edge: {schemas: presenceSchemas}});
  const advance = async (ms: number) => { clock.advance(ms); for (let i = 0; i < 8; i++) await flush(); };
  await advance(0);
  const result = await contextOf(watcher).sdk.sync<ApartmentZonesRecord>(['apartment-zones'], () => {}, {owner: 'bunny/core', timeoutMs: 2000});
  assert.equal(result.status, 'synced');
  const initial = result.copy.states()[0]?.data; assert.ok(initial);
  context.after(() => result.copy.close());
  const select = async (expectedRevision: number, name: string) => {
    const selected = await core.operatorActions.dispatch({key: 'bunny.cmd.apartment-zones-set.apartment', requestedBy: 'bunny/parts/operator',
      requestId: 'activity-zone-' + String(expectedRevision), draft: {type: 'org.bunny.apartment-zones.set.requested', subject: 'apartment',
      dataschema: 'https://bunny.invalid/events/apartment-zones-set/2.0', data: {planId: initial.planId, floorId: initial.floorId,
        expectedRevision, zones: [{id: 'sofa', roomId: 'studio', name, start: [2.5, 1], end: [3.5, 2.5]},
          {id: 'work', roomId: 'studio', name: 'Desk', start: [1, 1], end: [2, 2.5]}]}}});
    assert.ok(!('error' in selected), JSON.stringify(selected));
    await waitFor(() => result.copy.states()[0]?.data.revision !== expectedRevision);
    const current = result.copy.states()[0]?.data;
    assert.ok(current);
    return current.revision;
  };
  const revision = await select(initial.revision, 'Seat');
  await advance(50);
  const route = new URL(endpoint + `?fromAtMs=${start}&toAtMs=${start + 10_000}&view=export`, runtime.url);
  const query = async () => {
    const response = await fetch(route, {headers: {authorization: `Bearer ${reader.token}`}});
    assert.equal(response.status, 200);
    return await response.json() as ActivityDocument;
  };
  const report = async (id = 'presence-a', y = 2000) => {
    device.act({device: 'presence-pro', action: 'report', id, key: 2, value: 1000});
    device.act({device: 'presence-pro', action: 'report', id, key: 3, value: y});
    await advance(0);
  };
  assert.ok(db);
  assert.ok(syncGap);
  const change = async (token: string, requestId: string, input: object) => fetch(new URL(
    '/api/v2/modules/companions/upload?' + new URLSearchParams({family: 'assistant-input', target: 'activity', requestId, name: 'activity.json'}).toString(), runtime.url),
  {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream'}, body: JSON.stringify(input)});
  return {device, start, clock, runtime, logs, db, companions, route, query, advance, report, dir, files, change, select, revision, syncGap};
}

it('two Pros, the private zone owner and a replacement activity client agree on one anonymous visit', async context => {
  const {device, start, clock, runtime, logs, db, route, query, advance, report, dir, files, change} = await apartment(context);
  await report();
  await report('presence-b');
  await advance(2000);
  for (const id of ['presence-a', 'presence-b']) device.act({device: 'presence-pro', action: 'offline', id});
  await advance(0);
  await waitFor(async () => (await query()).intervals.length > 0, 2000, 'recorded visit');
  const view = await query();
  assert.equal(view.totals.presenceMs, 2000);
  assert.equal(view.totals.unknownMs, 8000);
  assert.equal(view.totals.sittingMs, 0);
  assert.equal(view.totals.ownerSittingMs, 0);
  assert.equal(view.intervals.length, 1);
  const visit = view.intervals[0]; assert.ok(visit);
  assert.equal(visit.evidence.sources.length, 2);
  const edit = {id: visit.id, expectedRevision: visit.revision, action: 'correct', replacement: {fromAtMs: visit.fromAtMs,
    toAtMs: visit.toAtMs, association: 'confirmed-owner', posture: 'sitting', occupancy: 'occupied'}};
  assert.equal((await change(reader.token, 'deny-edit', edit)).status, 403);
  db.exec("CREATE TEMP TRIGGER reject_correction BEFORE UPDATE ON activity_intervals BEGIN SELECT RAISE(ABORT, 'simulated-private-failure'); END");
  const failed = await change(operator.token, 'rollback-edit', edit);
  assert.ok(!failed.ok);
  assert.doesNotMatch(await failed.text(), /simulated-private-failure/);
  db.exec('DROP TRIGGER reject_correction');
  assert.deepEqual(await query(), view, 'failed edit rolls back the revision, prior copy and current row');
  const approved = await change(operator.token, 'approve-edit', edit);
  assert.equal(approved.status, 200, await approved.text());
  const corrected = await query();
  assert.equal(corrected.totals.ownerSittingMs, 2000);
  assert.equal(corrected.corrections?.length, 1);
  const assistant = await fetch(new URL('/modules/companions/content/companion-context?profile=reachy', runtime.url),
    {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(assistant.status, 200);
  const prompt = await assistant.text();
  assert.ok(!prompt.includes(visit.id));
  assert.doesNotMatch(prompt, /activity-history|confirmed-owner/);
  assert.ok(!JSON.stringify(logs).includes(visit.id));
  assert.doesNotMatch(JSON.stringify(logs), /simulated-private-failure|confirmed-owner/);
  assert.ok(!(await change(operator.token, 'repeat-edit', edit)).ok);
  assert.ok(!(await change(operator.token, 'approve-edit', edit)).ok);
  const removal = await change(operator.token, 'remove-edit', {id: visit.id, action: 'delete', expectedRevision: corrected.intervals[0]?.revision});
  assert.equal(removal.status, 200, await removal.text());
  const remaining = await query();
  assert.deepEqual(remaining.intervals, []);
  assert.deepEqual(remaining.corrections, []);
  assert.equal(remaining.totals.unknownMs, 10_000);
  await runtime.stop();
  clock.advance(60_000);
  const restarted = await run(context, {stateDir: dir, configFile: files.config, clock, scheduler: clock.scheduler,
    modules: [createCoreModule(), createPresenceModule({native: new SimulatedPresence().native}), createCompanionsModule()],
    edge: {schemas: presenceSchemas}});
  const readAgain = await fetch(new URL(route.pathname + route.search, restarted.runtime.url), {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(readAgain.status, 200);
  assert.deepEqual(await readAgain.json(), remaining);
  const lostWindow = new URL(endpoint + `?fromAtMs=${start + 10_000}&toAtMs=${start + 60_000}`, restarted.runtime.url);
  const lost = await fetch(lostWindow, {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(lost.status, 200);
  assert.equal((await lost.json() as ActivityDocument).totals.unknownMs, 50_000);
});

it('zone revisions invalidate both axes, timeouts end visits and loss of SDK freshness closes the interval', async context => {
  const {query, advance, select, report, revision, syncGap} = await apartment(context);
  await report();
  await advance(500);
  const changed = await select(revision, 'New seat');
  await advance(0);
  await advance(200);
  await report();
  await advance(5300);
  await report();
  await advance(500);
  syncGap();
  await advance(1000);
  await report();
  await advance(2000);
  const answer = await query();
  assert.equal(answer.totals.presenceMs, 6000);
  assert.equal(answer.totals.unknownMs, 4000);
  assert.deepEqual(answer.sessions.map(entry => entry.totals.presenceMs), [500, 5000, 500]);
  assert.deepEqual(answer.intervals.map(row => row.evidence.zoneRevision), [revision, changed, changed]);
});

it('a lost activity transaction surfaces without private values and fresh support starts after recovery', async context => {
  const {db, device, route, advance, report, query, logs} = await apartment(context);
  db.exec("CREATE TEMP TRIGGER reject_reading BEFORE INSERT ON activity_intervals BEGIN SELECT RAISE(ABORT, 'synthetic-private-reading'); END");
  await report();
  await advance(500);
  const hold = async (value: boolean) => {
    device.act({device: 'presence-pro', action: 'report', id: 'presence-a', key: 5, value});
    await advance(0);
  };
  await hold(true);
  const denied = await fetch(route, {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(denied.status, 503);
  assert.doesNotMatch(await denied.text(), /synthetic-private-reading/);
  db.exec('DROP TRIGGER reject_reading');
  await advance(300);
  await hold(false);
  await report();
  await advance(450);
  await hold(true);
  const restored = await query();
  assert.equal(restored.totals.presenceMs, 450);
  assert.equal(restored.totals.unknownMs, 9550);
  assert.doesNotMatch(JSON.stringify(logs), /synthetic-private-reading/);
});

it('an older couch commit cannot clear failure of the desk write in the same update', async context => {
  const {db, advance, route, report, syncGap} = await apartment(context);
  db.exec("CREATE TEMP TRIGGER reject_desk BEFORE INSERT ON activity_intervals WHEN json_extract(NEW.record,'$.location.area')='desk' BEGIN SELECT RAISE(ABORT, 'synthetic-desk-failure'); END");
  await report();
  await report('presence-b', 500);
  await advance(400);
  syncGap();
  await advance(0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM activity_intervals').get()?.count, 1);
  const response = await fetch(route, {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /synthetic-desk-failure/);
});

for (const delay of [0, 1, 750]) it(`a Pro expiring keeps one continuous visit when its timer runs ${String(delay)} ms late`, async context => {
  const {advance, report, query, syncGap} = await apartment(context);
  await report();
  await report('presence-b');
  await advance(3000);
  await report();
  await advance(2000 + delay);
  await report();
  await advance(1000 - delay);
  syncGap();
  await advance(0);
  const result = await query();
  assert.equal(result.totals.presenceMs, 6000);
  assert.deepEqual(result.sessions.map(row => row.totals.presenceMs), [6000]);
  assert.equal(result.sessions[0]?.ids.length, 2);
  assert.deepEqual(result.intervals.map(row => [row.toAtMs - row.fromAtMs, row.evidence.sources.length]), [[5000, 2], [1000, 1]]);
});

it('a delayed timer accounts for both expiries without counting silence or joining a later visit', async context => {
  const {advance, report, query, syncGap} = await apartment(context);
  await report();
  await report('presence-b');
  await advance(2000);
  await report();
  await advance(5500);
  await report('presence-b');
  await advance(500);
  syncGap();
  await advance(0);
  const result = await query();
  assert.deepEqual(result.sessions.map(row => row.totals.presenceMs), [7000, 500]);
  assert.equal(result.totals.unknownMs, 2500);
});

it('an expired stock disagreement releases the fresh point even without another report', async context => {
  const {advance, report, query, device, syncGap, start} = await apartment(context, true);
  device.act({device: 'presence-pro', action: 'report', id: 'presence-b', key: 6, value: false});
  await advance(0);
  await report();
  await advance(3000);
  await report();
  await advance(2000);
  await advance(2000);
  syncGap();
  await advance(0);
  const result = await query();
  assert.equal(result.totals.presenceMs, 2000);
  assert.equal(result.sessions[0]?.fromAtMs, start + 5050);
  assert.equal(result.totals.unknownMs, 8000);
});

for (const both of [false, true]) for (const action of ['correct', 'delete'] as const)
  it(`a live ${action} with ${both ? 'two Pros' : 'one Pro'} preserves only fresh evidence under a new interval ID`, async context => {
    const {advance, report, query, change, syncGap} = await apartment(context);
    await report();
    if (both) await report('presence-b');
    await advance(3000);
    await report();
    if (both) await report('presence-b');
    await advance(2000);
    const first = (await query()).intervals[0]; assert.ok(first);
    assert.equal(first.toAtMs - first.fromAtMs, 5000);
    const edit = {action, id: first.id, expectedRevision: first.revision, ...(action === 'correct' ? {replacement: {
      fromAtMs: first.fromAtMs, toAtMs: first.toAtMs, occupancy: 'occupied', posture: 'standing', association: 'anonymous'}} : {})};
    const response = await change(operator.token, 'live-' + action, edit);
    assert.equal(response.status, 200, await response.text());
    await advance(200);
    await report();
    await advance(850);
    syncGap();
    await advance(0);
    const result = await query();
    const followup = result.intervals.filter(row => row.id !== first.id);
    assert.equal(followup.length, 1);
    assert.deepEqual(followup[0]?.evidence.sources.map(source => source.sensorId), ['presence-a']);
    assert.equal(followup[0]?.fromAtMs, first.toAtMs + 200);
    assert.equal(followup[0]?.toAtMs, first.toAtMs + 1050);
    assert.equal(result.totals.presenceMs, action === 'delete' ? 850 : 5850);
    assert.equal(result.intervals.find(row => row.id === first.id)?.posture, action === 'delete' ? undefined : 'standing');
  });

it('a private manual label records an independent reference even with no sensor coverage', async context => {
  const {runtime, query, revision, advance, change, start} = await apartment(context);
  const url = new URL('/modules/companions/content/activity-labels', runtime.url);
  const read = async () => {
    const response = await fetch(url, {headers: {authorization: `Bearer ${reader.token}`}});
    assert.equal(response.status, 200);
    return await response.json() as {schema: string; selection: {planId: string; floorId: string; zoneRevision: number};
      zones: {zoneId: string; area: string}[]; revision: number; records: {id: string; revision: number}[]};
  };
  const before = await read();
  assert.equal(before.schema, 'activity-labels/1.0');
  assert.equal(before.selection.zoneRevision, revision);
  assert.deepEqual(before.zones.map(zone => zone.zoneId).sort(), ['sofa', 'work']);
  await advance(4000);
  const input = {action: 'label', id: 'manual-timing', expectedRevision: 0, selection: before.selection, zoneId: 'work',
    fromAtMs: start + 100, toAtMs: start + 3100, posture: 'standing', association: 'confirmed-owner',
    activity: 'stationary', purpose: 'evaluation', uncertaintyMs: 0};
  assert.equal((await change(reader.token, 'deny-label', input)).status, 403);
  const result = await change(operator.token, 'save-label', input);
  assert.equal(result.status, 200, await result.text());
  assert.ok(!(await change(operator.token, 'save-label', input)).ok);
  assert.ok(!(await change(operator.token, 'duplicate-label', input)).ok);
  const saved = await read();
  assert.ok(saved.revision > before.revision);
  assert.deepEqual(saved.records.map(record => record.id), [input.id]);
  const answer = await query();
  assert.equal(answer.totals.reportedPresenceMs, 0);
  assert.equal(answer.totals.presenceMs, 3000);
  assert.equal(answer.totals.sittingMs, 0);
  assert.equal(answer.intervals[0]?.basis, 'reference');
  assert.equal(answer.intervals[0]?.evidence.sources.length, 0);
  const current = saved.records[0]; assert.ok(current);
  const edit = {...input, expectedRevision: current.revision, posture: 'sitting', fromAtMs: start + 1100};
  assert.equal((await change(operator.token, 'revise-label', edit)).status, 200);
  assert.ok(!(await change(operator.token, 'stale-label', edit)).ok);
  const updated = await query();
  assert.equal(updated.totals.ownerSittingMs, 2000);
  assert.equal(updated.corrections?.length, 1);
  assert.equal((await change(operator.token, 'delete-label', {action: 'delete', id: input.id,
    expectedRevision: updated.intervals[0]?.revision})).status, 200);
  assert.ok(!(await change(operator.token, 'restore-label', input)).ok);
  assert.deepEqual((await read()).records, []);
  assert.deepEqual((await query()).corrections, []);
});

it('private label failures roll back the interval and revision, then a lost reply can be reconciled after restart', async context => {
  const {db, clock, dir, files, logs, runtime, start, advance, change, query} = await apartment(context);
  const path = '/modules/companions/content/activity-labels', headers = {authorization: 'Bearer ' + reader.token};
  const read = async (base: string) => {
    const result = await fetch(new URL(path, base), {headers});
    assert.equal(result.status, 200);
    return await result.json() as {selection: object; revision: number; records: {id: string; revision: number}[]};
  };
  assert.equal((await fetch(new URL(path, runtime.url))).status, 401);
  const before = await read(runtime.url);
  await advance(2000);
  const input = {action: 'label', id: 'private-rollback-id', zoneId: 'sofa', selection: before.selection, expectedRevision: 0,
    fromAtMs: start + 50, toAtMs: start + 1000, posture: 'sitting', association: 'confirmed-owner',
    activity: 'stationary', purpose: 'calibration', uncertaintyMs: 0};
  db.exec("CREATE TEMP TRIGGER refuse_labels BEFORE UPDATE ON activity_label_meta BEGIN SELECT RAISE(ABORT, 'private-storage-fault'); END");
  const denied = await change(operator.token, 'label-failure', input);
  assert.equal(denied.ok, false);
  assert.doesNotMatch(await denied.text(), /private-storage-fault|private-rollback-id/);
  assert.equal((await read(runtime.url)).revision, before.revision);
  assert.deepEqual((await query()).intervals, []);
  db.exec('DROP TRIGGER refuse_labels');
  await (await change(operator.token, 'lost-reply-label', input)).arrayBuffer();
  const approved = await read(runtime.url);
  assert.equal(approved.records.length, 1);
  assert.ok(approved.revision > before.revision);
  assert.doesNotMatch(JSON.stringify(logs), /private-storage-fault|private-rollback-id|confirmed-owner/);
  await runtime.stop(); clock.advance(3600000);
  const restarted = await run(context, {stateDir: dir, configFile: files.config, clock, scheduler: clock.scheduler,
    modules: [createCoreModule(), createPresenceModule({native: new SimulatedPresence().native}), createCompanionsModule()],
    edge: {schemas: presenceSchemas}});
  const after = await read(restarted.runtime.url);
  assert.equal(after.revision, approved.revision);
  assert.deepEqual(after.records, approved.records);
});

it('a filtered client sees independent evidence and can review a correction after a map edit', async context => {
  const {report, advance, route, query, select, revision, change, logs} = await apartment(context);
  route.searchParams.set('mode', 'filtered');
  assert.equal((await fetch(route)).status, 401);
  assert.deepEqual((await query()).intervals, []);
  for (let second = 0; second < 4; second++) {
    await report();
    await report('presence-b');
    await advance(1000);
  }
  await select(revision, 'Revised couch');
  await advance(30);
  const document = await query();
  assert.equal(document.totals.estimatedPresenceMs, 3000);
  assert.equal(document.totals.sittingMs, 0);
  const [row] = document.intervals;
  assert.ok(row);
  assert.equal(row.evidence.zoneRevision, revision);
  assert.equal(row.evidence.filter?.links.length, 2);
  assert.deepEqual(await query(), document);
  const input = {id: row.id, expectedRevision: row.revision, action: 'correct', replacement: {
    fromAtMs: row.fromAtMs, toAtMs: row.toAtMs, posture: 'standing', occupancy: 'occupied', association: 'other'}};
  assert.equal((await change(reader.token, 'filtered-denied', input)).status, 403);
  assert.equal((await change(operator.token, 'filtered-accepted', input)).status, 200);
  const edited = await query();
  assert.equal(edited.totals.estimatedPresenceMs, 0);
  assert.equal(edited.totals.presenceMs, 3000);
  assert.equal(edited.corrections?.[0]?.evidence.algorithm, 'zone-filter-v1');
  assert.doesNotMatch(JSON.stringify(logs), /Revised couch|zone-filter-v1|apartmentMeters/);
});

it('a private operator can separate cooking, time away and ordinary waiting without device or speech calls', async context => {
  const {runtime, change, advance, start, logs} = await apartment(context, false, true);
  const headers = {authorization: 'Bearer ' + reader.token};
  const labels = await fetch(new URL('/modules/companions/content/activity-labels', runtime.url), {headers});
  const {selection} = await labels.json() as {selection: object};
  await advance(6000);
  const base = {action: 'label', expectedRevision: 0, selection, zoneId: 'work', posture: 'standing',
    association: 'confirmed-owner', purpose: 'calibration', uncertaintyMs: 0};
  const first = {...base, id: 'synthetic-task', activity: 'cooking', fromAtMs: start, toAtMs: start + 2500};
  const wait = {...base, id: 'synthetic-wait', activity: 'cooking-wait', zoneId: 'sofa', fromAtMs: start + 2500, toAtMs: start + 6000};
  assert.equal((await change(operator.token, 'task', first)).status, 200);
  assert.equal((await change(operator.token, 'simmer', wait)).status, 200);
  const read = async () => {
    const result = await fetch(new URL(`/modules/companions/content/activity-measures?fromAtMs=${start}&toAtMs=${start + 6000}&view=export`, runtime.url), {headers});
    assert.equal(result.status, 200);
    return await result.json() as {schema: string; revision: number; inputs: {id: string; revision: number}[];
      kitchen: {presenceMs: number}; cooking: {activeMs: number; elapsedMs: number; ownerElapsedMs: number}};
  };
  const before = await read();
  assert.equal(before.schema, 'activity-measures/1.0');
  assert.equal(before.kitchen.presenceMs, 2500);
  assert.equal(before.cooking.activeMs, 2500);
  assert.equal(before.cooking.ownerElapsedMs, 6000);
  const saved = before.inputs.find(row => row.id === wait.id); assert.ok(saved);
  assert.equal((await change(operator.token, 'correct-wait', {...wait, activity: 'waiting', expectedRevision: saved.revision})).status, 200);
  const after = await read();
  assert.ok(after.revision > before.revision);
  assert.equal(after.cooking.elapsedMs, 2500);
  assert.doesNotMatch(JSON.stringify(logs), /synthetic-task|synthetic-wait|cooking-wait/);
});

it('one simulated Pro delivers three return trips through the runtime and a private correction breaks the path', async context => {
  const {device, report, advance, start, runtime, change, select, revision, logs} = await apartment(context);
  device.act({device: 'presence-pro', action: 'report', id: 'presence-b', key: 4, value: false});
  await advance(500);
  for (let zone = 0; zone < 7; zone++) {
    for (let second = 0; second < 8; second++) {
      await report('presence-a', zone % 2 === 0 ? 2000 : 500);
      await advance(1000);
    }
  }
  await select(revision, 'New mapping');
  await advance(100);
  const headers = {authorization: `Bearer ${reader.token}`};
  const measure = async () => {
    const result = await fetch(new URL(`/modules/companions/content/activity-measures?fromAtMs=${start}&toAtMs=${start + 60000}`,
      runtime.url), {headers});
    assert.equal(result.status, 200);
    return await result.json() as ActivityMeasures;
  };
  const {pacing, cooking} = await measure();
  assert.equal(pacing.estimatedMs, 50000);
  assert.equal(cooking.status, 'unknown');
  const path = pacing.paths[0];
  assert.ok(path && path.ids[3] !== undefined);
  const removal = {action: 'delete', id: path.ids[3], expectedRevision: path.revisions[3]};
  assert.equal((await change(operator.token, 'retract-step', removal)).status, 200);
  assert.equal((await measure()).pacing.estimatedMs, 0);
  assert.ok(!JSON.stringify(logs).includes(path.ids[3]));
});

async function kitchenWalk(context: Parameters<Parameters<typeof it>[1]>[0]) {
  const home = await apartment(context, false, true, true);
  const {companions, device, report, advance} = home;
  device.act({device: 'presence-pro', action: 'report', id: 'presence-b', key: 4, value: false});
  await advance(500);
  const state = () => structuredClone([companions.inspect(), companions.inspectAssistant(), companions.inspectSpeech()]);
  const baseline = state();
  for (let zone = 0; zone < 7; zone++) {
    for (let second = 0; second < 8; second++) {
      await report('presence-a', zone % 2 === 0 ? 2000 : 500);
      await advance(1000);
    }
  }
  return {...home, state, baseline};
}

it('an operator vacancy correction withdraws a current kitchen suggestion and the disputed pacing path', async context => {
  const {companions, change, start, query, route, runtime} = await kitchenWalk(context);
  const hint = companions.kitchenOpportunity();
  assert.ok(hint);
  route.searchParams.set('toAtMs', String(start + 60000));
  const raw = (await query()).intervals.find(row => row.occupancy === 'occupied' &&
    row.fromAtMs >= start + 40000 && row.toAtMs <= start + 50000 && row.basis === 'point');
  assert.ok(raw);
  const input = {action: 'correct', id: raw.id, expectedRevision: raw.revision,
    replacement: {fromAtMs: raw.fromAtMs, toAtMs: raw.toAtMs, occupancy: 'vacant', association: 'anonymous', posture: 'unknown'}};
  assert.equal((await change(reader.token, 'deny-kitchen-vacancy', input)).status, 403);
  assert.deepEqual(companions.kitchenOpportunity(), hint);
  assert.equal((await change(operator.token, 'correct-kitchen-vacancy', input)).status, 200);
  assert.equal(companions.kitchenOpportunity(), undefined);
  const measures = new URL('/modules/companions/content/activity-measures' + route.search, runtime.url);
  const response = await fetch(measures, {headers: {authorization: 'Bearer ' + reader.token}});
  assert.equal(response.status, 200);
  assert.equal((await response.json() as ActivityMeasures).pacing.estimatedMs, 0);
});

it('the public kitchen suggestion and path cannot start a turn, grant permission or assert posture', async context => {
  const {companions, advance, runtime, start, state, baseline} = await kitchenWalk(context);
  const hint = companions.kitchenOpportunity();
  assert.equal(hint?.reason, 'kitchen-work-area-change');
  assert.deepEqual(companions.kitchenOpportunity(), hint);
  await advance(3500);
  assert.equal(companions.kitchenOpportunity(), undefined);
  const response = await fetch(new URL(`/modules/companions/content/activity-measures?fromAtMs=${start}&toAtMs=${start + 65000}`,
    runtime.url), {headers: {authorization: `Bearer ${reader.token}`}});
  assert.equal(response.status, 200);
  const value = await response.json() as ActivityMeasures;
  assert.equal(value.pacing.estimatedMs, 50000);
  assert.equal(value.cooking.status, 'unknown');
  assert.ok(Object.values(value.places).every(place => place.sittingMs === 0 && place.estimatedSittingMs === 0));
  assert.deepEqual(state(), baseline);
});
