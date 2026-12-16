import type {SyncHandler, SyncOptions} from '@jimmie-potts/sdk';
import type {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createPresenceModule, presenceSchemas} from '@jimmie-potts/presence-pro';
import {SimulatedPresence, SYNTHETIC_SECTION} from '@jimmie-potts/presence-pro/testing';
import type {ApartmentZonesRecord} from '@jimmie-potts/event-contracts/v2/families';
import {syntheticApartment} from './fixtures/apartment.js';
import {createCompanionsModule, type ActivityDocument} from '@jimmie-potts/companions';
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
  day.searchParams.set('destination', 'assistant');
  assert.equal((await fetch(day, {headers})).status, 403);
});

async function apartment(context: Parameters<Parameters<typeof it>[1]>[0]) {
  const dir = await stateDir(context), model = syntheticApartment(), folder = join(dir, 'modules/core/apartment');
  await mkdir(folder, {recursive: true, mode: 0o700});
  await writeFile(join(folder, 'active.json'), JSON.stringify(model), {mode: 0o600});
  const section = structuredClone(SYNTHETIC_SECTION);
  for (const sensor of section.sensors) {
    sensor.roomId = 'studio';
    assert.ok(sensor.calibration);
    sensor.calibration.tx = 1;
  }
  const files = await edgeConfig(context, [reader, operator], {launcher: false, modules: {
    'presence-pro': section, companions: {activity: {areas: [{area: 'couch', zoneId: 'sofa'}], singleOccupant: true}},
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
    modules: [core, watcher, createPresenceModule({native: device.native}), companions], edge: {schemas: presenceSchemas}});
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
        expectedRevision, zones: [{id: 'sofa', roomId: 'studio', name, start: [2.5, 1], end: [3.5, 2.5]}]}}});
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
  const report = async (id = 'presence-a') => {
    device.act({device: 'presence-pro', action: 'report', id, key: 2, value: 1000});
    device.act({device: 'presence-pro', action: 'report', id, key: 3, value: 2000});
    await advance(0);
  };
  assert.ok(db);
  assert.ok(syncGap);
  return {device, start, clock, runtime, logs, db, route, query, advance, report, dir, files, select, revision, syncGap};
}

it('two Pros, the private zone owner and a replacement activity client agree on one anonymous visit', async context => {
  const {device, start, clock, runtime, logs, db, route, query, advance, report, dir, files} = await apartment(context);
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
  const change = async (token: string, requestId: string, input: object) => fetch(new URL(
    '/api/v2/modules/companions/upload?' + new URLSearchParams({family: 'assistant-input', target: 'activity', requestId, name: 'activity.json'}).toString(), runtime.url),
  {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream'}, body: JSON.stringify(input)});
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
