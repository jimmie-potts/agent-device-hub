import assert from 'node:assert/strict';
import type {HomeArrangements, HomeLayoutRecord, HomePlacement} from '@jimmie-potts/event-contracts/v2/families';
import {createCoreModule} from '../src/core/core.js';
import type {Action} from '../src/core/tracker.js';
import {contextOf, edgeConfig, fixture, it, run, stateDir, waitFor, manualClock} from './support.js';
import {World} from './fixtures/store-world.js';

type Saved = {id: string; revision: number; version: number; layouts: object | null};
const arrangements = (): HomeArrangements => ({desktop: [{widget: 'hub-mode', size: 'medium', hidden: false}, {widget: 'art', size: 'medium', hidden: false, art: {format: 'banner', pinned: true}}],
  phone: [{widget: 'inbox', size: 'small', hidden: false}, {widget: 'art', size: 'small', hidden: true, art: {format: 'square', pinned: false}}]});
const action = (requestId: string, expectedRevision: number, layouts: object = arrangements()): Action => ({key: 'bunny.cmd.home-layout-set.home', requestedBy: 'bunny/parts/operator', requestId,
  draft: {type: 'org.bunny.home-layout.set.requested', subject: 'home', dataschema: 'https://bunny.invalid/events/home-layout-set/2.0', data: {expectedRevision, layouts}}});

it('Home layouts and independent art options persist with guarded operator admission and no device effects', async context => {
  let refuse = false;
  const core = createCoreModule({parts: [{tracked: ({operation, outcome}) => {if (refuse && operation.family === 'home-layout-set' && outcome !== undefined) throw new Error('synthetic-home-commit-refusal');}}]}), watcher = fixture('home-watcher');
  const files = await edgeConfig(context, []), dir = await stateDir(context);
  const {runtime} = await run(context, {modules: [core, watcher], configFile: files.config, stateDir: dir});
  const read = async (source = watcher): Promise<Saved> => {
    const result = await contextOf(source).sdk.sync<Saved>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
    assert.equal(result.status, 'synced');if (result.status !== 'synced') throw new Error('home-layout-sync-refused');
    const current = result.copy.states()[0]?.data;await result.copy.close();assert.ok(current);return current;
  };
  const initial = await read();assert.equal(initial.layouts, null);
  const raw = await contextOf(watcher).sdk.request('bunny.cmd.home-layout-set.home', action('raw-home', 0).draft, {timeoutMs: 2000});
  assert.equal(raw.status === 'rejected' && raw.error.error.code, 'forbidden');
  const ordinary = await core.actions.dispatch(action('ordinary-home', 0));assert.ok('error' in ordinary);assert.equal(ordinary.error.code, 'forbidden');
  assert.deepEqual(await core.operatorActions.dispatch(action('save-home', initial.revision)), {status: 'accepted', requestId: 'save-home'});
  const saved = await read();assert.deepEqual(saved.layouts, arrangements());assert.ok(saved.revision > initial.revision);
  const stale = await core.operatorActions.dispatch(action('stale-home', 0));assert.ok('error' in stale);assert.equal(stale.error.code, 'revision-conflict');
  await core.operatorActions.dispatch(action('save-home', 0));assert.deepEqual(await read(), saved);
  refuse = true;assert.ok('error' in await core.operatorActions.dispatch(action('failed-home', saved.revision)));assert.deepEqual(await read(), saved);refuse = false;
  const duplicate = {desktop: [...arrangements().desktop, ...arrangements().desktop], phone: []};
  assert.ok('error' in await core.operatorActions.dispatch(action('invalid-home', saved.revision, duplicate)));assert.deepEqual(await read(), saved);
  const operations = await contextOf(watcher).sdk.sync<{family: string}>(['operation'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(operations.status, 'synced');if (operations.status === 'synced') {assert.ok(operations.copy.states().every(state => state.data.family === 'home-layout-set'));await operations.copy.close();}
  await runtime.stop();const next = fixture('home-after-restart');await run(context, {modules: [createCoreModule(), next], configFile: files.config, stateDir: dir});assert.deepEqual(await read(next), saved);
});

it('ignored Home or Lighting owner updates roll back the paired placement edit', async context => {
  const clock = manualClock(), watcher = fixture('placement-watcher');
  let database: import('node:sqlite').DatabaseSync | undefined;
  const core = createCoreModule({parts: [{open: db => {database = db;}}]});
  await run(context, {modules: [core, watcher], clock, scheduler: clock.scheduler});
  const db = database;
  assert.ok(db);
  const entries = ['light:device:lamp-a', 'light:device:lamp-b'].map(widget => ({widget, size: 'medium', hidden: false}));
  const home = action('paired-home', 0, {desktop: entries, phone: entries});
  const save = (input: Action) => core.operatorActions.dispatch(input);
  const changes = () => {
    const rows = core.history.read({kind: 'change'});
    assert.ok(Array.isArray(rows));
    return rows.filter(row => row.record.family === 'lighting-layout' || row.record.family === 'home-layout');
  };
  db.exec('CREATE TRIGGER ignore_owner BEFORE UPDATE ON home_layout BEGIN SELECT RAISE(IGNORE); END');
  assert.ok('error' in await save(home));
  const initial = changes();
  assert.deepEqual(initial, []);
  db.exec('DROP TRIGGER ignore_owner');
  assert.ok('status' in await save({...home, requestId: 'paired-home-retry'}));
  const layout = {rooms: [], assignments: [], groups: [{id: 'pair', name: 'Pair', scope: 'home', devices: ['lamp-a', 'lamp-b']}],
    home: [{kind: 'group', id: 'pair'}]};
  const lighting: Action = {key: 'bunny.cmd.lighting-layout-set.lighting', requestedBy: 'bunny/parts/operator', requestId: 'paired-lighting',
    draft: {type: 'org.bunny.lighting-layout.set.requested', subject: 'lighting',
      dataschema: 'https://bunny.invalid/events/lighting-layout-set/2.0', data: {expectedRevision: 0, layout}}};
  const placements = () => ['home_layout', 'lighting_layout'].map(table => db.prepare(`SELECT record FROM ${table}`).get()?.record);
  const before = changes(), saved = placements();
  for (const [i, table] of ['lighting_layout', 'home_layout'].entries()) {
    db.exec(`CREATE TRIGGER ignore_owner BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(IGNORE); END`);
    const requestId = `paired-refusal-${i}`;
    assert.ok('error' in await save({...lighting, requestId}));
    assert.deepEqual(placements(), saved);
    assert.deepEqual(changes(), before);
    const operations = core.history.read({kind: 'operation'});
    assert.ok(Array.isArray(operations));
    assert.ok(operations.some(row => row.requestId === requestId && row.record.status === 'rejected' && row.record.result === 'failed'));
    db.exec('DROP TRIGGER ignore_owner');
  }
  assert.ok('status' in await save(lighting));
  const [lightingChange, homeChange] = changes().slice(-2);
  assert.deepEqual([lightingChange?.record.family, homeChange?.record.family], ['lighting-layout', 'home-layout']);
  assert.equal(lightingChange?.revision, homeChange?.revision);
});

it('lighting grouping and ungrouping preserve saved Home placement in the same metadata transaction', async context => {
  let refuse = false;
  const core = createCoreModule({parts: [{tracked: ({operation, outcome}) => {if (refuse && operation.family === 'lighting-layout-set' && outcome !== undefined) throw new Error('synthetic-lighting-home-rollback');}}]}), watcher = fixture('home-light-watcher'), files = await edgeConfig(context, []);
  await run(context, {modules: [core, watcher], configFile: files.config});
  const entries = ['light:device:lamp-a', 'light:device:lamp-b'].map(widget => ({widget, size: 'medium', hidden: false}));
  await core.operatorActions.dispatch(action('home-light-setup', 0, {desktop: entries, phone: entries}));
  const layout = {rooms: [], assignments: [], groups: [{id: 'pendants', name: 'Pendants', scope: 'home', devices: ['lamp-a', 'lamp-b']}], home: [{kind: 'group', id: 'pendants'}]};
  const group: Action = {key: 'bunny.cmd.lighting-layout-set.lighting', requestedBy: 'bunny/parts/operator', requestId: 'group-home-lights',
    draft: {type: 'org.bunny.lighting-layout.set.requested', subject: 'lighting', dataschema: 'https://bunny.invalid/events/lighting-layout-set/2.0', data: {expectedRevision: 0, layout}}};
  const combined = await contextOf(watcher).sdk.sync<{id: string; layout?: {groups: {id: string}[]}; layouts?: {desktop: {widget: string}[]}}>(['home-layout', 'lighting-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(combined.status, 'synced');if (combined.status !== 'synced') throw new Error('combined-home-sync-refused');
  assert.deepEqual(await core.operatorActions.dispatch(group), {status: 'accepted', requestId: 'group-home-lights'});
  await waitFor(() => combined.copy.states().some(state => state.data.layout?.groups[0]?.id === 'pendants') && combined.copy.states().some(state => state.data.layouts?.desktop[0]?.widget === 'light:group:pendants'));
  await combined.copy.close();
  const result = await contextOf(watcher).sdk.sync<Saved>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(result.status, 'synced');if (result.status !== 'synced') throw new Error('home-sync-refused');
  const saved = result.copy.states()[0]?.data as Saved & {layouts: {desktop: {widget: string}[]; phone: {widget: string}[]}};
  assert.deepEqual(saved.layouts.desktop.map(entry => entry.widget), ['light:group:pendants']);
  assert.deepEqual(saved.layouts.phone.map(entry => entry.widget), ['light:group:pendants']);await result.copy.close();
  const light = await contextOf(watcher).sdk.sync<{revision: number}>(['lighting-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(light.status, 'synced');if (light.status !== 'synced') throw new Error('lighting-sync-refused');
  const revision = light.copy.states()[0]?.data.revision;assert.ok(revision !== undefined);await light.copy.close();
  const ungroup: Action = {...group, requestId: 'ungroup-home-lights', draft: {...group.draft, data: {expectedRevision: revision, layout: {...layout, groups: [], home: [{kind: 'device', id: 'lamp-a'}, {kind: 'device', id: 'lamp-b'}]}}}};
  refuse = true;assert.ok('error' in await core.operatorActions.dispatch(ungroup));
  const rollback = await contextOf(watcher).sdk.sync<Saved>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(rollback.status, 'synced');if (rollback.status !== 'synced') throw new Error('home-rollback-sync-refused');assert.deepEqual(rollback.copy.states()[0]?.data, saved);await rollback.copy.close();
  refuse = false;assert.deepEqual(await core.operatorActions.dispatch({...ungroup, requestId: 'ungroup-home-retry'}), {status: 'accepted', requestId: 'ungroup-home-retry'});
  const restored = await contextOf(watcher).sdk.sync<Saved>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(restored.status, 'synced');if (restored.status !== 'synced') throw new Error('home-restored-sync-refused');
  const data = restored.copy.states()[0]?.data as Saved & {layouts: {desktop: {widget: string}[]}};
  assert.deepEqual(data.layouts.desktop.map(entry => entry.widget), entries.map(entry => entry.widget));await restored.copy.close();
});

it('grouping visible lights preserves unrelated hidden and phone placements', async context => {
  const core = createCoreModule(), watcher = fixture('home-hidden-watcher'), files = await edgeConfig(context, []);
  await run(context, {modules: [core, watcher], configFile: files.config});
  const initial = {rooms: [], assignments: [], groups: [], home: ['a', 'b', 'c'].map(id => ({kind: 'device', id}))};
  const lighting = (requestId: string, expectedRevision: number, layout: object): Action => ({key: 'bunny.cmd.lighting-layout-set.lighting', requestedBy: 'bunny/parts/operator', requestId,
    draft: {type: 'org.bunny.lighting-layout.set.requested', subject: 'lighting', dataschema: 'https://bunny.invalid/events/lighting-layout-set/2.0', data: {expectedRevision, layout}}});
  await core.operatorActions.dispatch(lighting('hidden-initial', 0, initial));
  const entries = ['a', 'b', 'c'].map(id => ({widget: `light:device:${id}`, size: 'medium', hidden: false}));
  const art = {widget: 'art', size: 'medium', hidden: false, art: {format: 'tall', pinned: true}};
  const layouts = {desktop: [...entries.map(entry => ({...entry, hidden: entry.widget.endsWith(':b')})), art], phone: [...entries, {...art, hidden: true}]};
  await core.operatorActions.dispatch(action('hidden-home', 0, layouts));
  const read = await contextOf(watcher).sdk.sync<{revision: number}>(['lighting-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(read.status, 'synced');if (read.status !== 'synced') throw new Error('lighting-hidden-sync');
  const revision = read.copy.states()[0]?.data.revision;assert.ok(revision !== undefined);await read.copy.close();
  const grouped = {...initial, groups: [{id: 'ac', name: 'AC', scope: 'home', devices: ['a', 'c']}], home: [{kind: 'group', id: 'ac'}]};
  assert.deepEqual(await core.operatorActions.dispatch(lighting('hidden-group', revision, grouped)), {status: 'accepted', requestId: 'hidden-group'});
  const saved = await contextOf(watcher).sdk.sync<HomeLayoutRecord>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(saved.status, 'synced');if (saved.status !== 'synced') throw new Error('saved-hidden-sync');
  const value = saved.copy.states()[0]?.data.layouts;assert.ok(value != null);
  assert.deepEqual(value.desktop.find(entry => entry.widget === 'light:device:b'), layouts.desktop[1]);
  assert.deepEqual(value.desktop.find(entry => entry.widget === 'art'), art);
  assert.deepEqual(value.phone.find(entry => entry.widget === 'art'), {...art, hidden: true});
  assert.deepEqual(value.phone.find(entry => entry.widget === 'light:device:b'), layouts.phone[1]);await saved.copy.close();
});

it('authenticated Home saves require a browser session and preserve trace context', async context => {
  const core = createCoreModule(), files = await edgeConfig(context, [], {browserAccess: 'trusted-loopback'});
  const {runtime, logs} = await run(context, {modules: [core], configFile: files.config, edge: {schemas: {}}});
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const headers = {origin: runtime.url, 'bunny-request': '1', 'content-type': 'application/json', traceparent};
  const payload = JSON.stringify({target: 'home', requestId: 'browser-home', data: {expectedRevision: 0, layouts: arrangements()}});
  const unauthorized = await fetch(new URL('/api/v2/commands/home-layout-set', runtime.url), {method: 'POST', headers, body: payload});
  assert.equal(unauthorized.status, 401); await unauthorized.body?.cancel();
  const signed = await fetch(new URL('/api/v2/browser/session', runtime.url), {method: 'POST', headers, body: '{}'});
  assert.equal(signed.status, 200); const cookie = signed.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie !== undefined); await signed.body?.cancel();
  const answer = await fetch(new URL('/api/v2/commands/home-layout-set', runtime.url), {method: 'POST', headers: {...headers, cookie}, body: payload});
  assert.equal(answer.status, 200); await answer.body?.cancel();
  assert.ok(logs.some(record => record.trace_id === '4bf92f3577b34da6a3ce929d0e0e4736'), 'the operator request retains its incoming trace');
});

// The command expires after admission but before the transaction starts.
import {DatabaseSync} from 'node:sqlite';
import type {Command, Responder, Sdk} from '@jimmie-potts/sdk';
import type {HomeLayoutSetRequest} from '@jimmie-potts/event-contracts/v2/families';
import type {CoreHandle} from '../src/core/core.js';
import type {CoreTransaction} from '../src/core/store.js';
import {HomeLayoutPart} from '../src/core/home-layout.js';

it('Home expiry is checked at the transaction boundary without a saved metadata effect', async () => {
  const db = new DatabaseSync(':memory:'); let responder: Responder<HomeLayoutSetRequest> | undefined; let completed = 0, ended = 0;
  const part = new HomeLayoutPart({admit: () => true, complete: () => {completed++; return () => {};}, end: () => {ended++;}});
  const now = Date.now();
  const command: Command<HomeLayoutSetRequest> = {specversion: '1.0', bunnyprofile: '2.0', id: 'expiring-home', source: 'bunny/core',
    type: 'org.bunny.home-layout.set.requested', subject: 'home', time: new Date(now).toISOString(), expiresat: new Date(now + 1000).toISOString(),
    kind: 'command', datacontenttype: 'application/json', dataschema: 'https://bunny.invalid/events/home-layout-set/2.0',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01', data: {requestId: 'expiring-home', expectedRevision: 0, layouts: arrangements()}};
  try {
    part.open(db);
    const sdk = {respond: (_pattern: string, receive: Responder<HomeLayoutSetRequest>) => {responder = receive; return Promise.resolve();}} as unknown as Sdk;
    const core = {sdk, initialAttempt: Promise.resolve(), available: true, transaction: (work: (tx: CoreTransaction) => unknown) => Promise.resolve(work({atMs: now + 2000} as CoreTransaction))} as CoreHandle;
    await part.start(core); assert.ok(responder);
    const reply = await responder(command); assert.ok('error' in reply); assert.equal(reply.error.code, 'expired');
    assert.deepEqual((part.states(['home-layout'])[0]?.data as HomeLayoutRecord).layouts, null);
    assert.equal(completed, 0); assert.equal(ended, 1);
  } finally {db.close();}
});

it('older Home saves preserve art options and original command identity while explicit changes remain deliberate', async context => {
  const world = await World.open(context);let responder: Responder<HomeLayoutSetRequest> | undefined, sequence = 0;
  const part = new HomeLayoutPart({admit: () => true, complete: () => () => {}, end: () => {}});
  const now = world.clock.now();
  const sdk = {respond: (_pattern: string, receive: Responder<HomeLayoutSetRequest>) => {responder = receive;return Promise.resolve();}} as unknown as Sdk;
  const core = {sdk, initialAttempt: Promise.resolve(), available: true, transaction: world.store.transaction.bind(world.store)} as CoreHandle;
  const saved = (): HomeLayoutRecord => part.states(['home-layout'])[0]?.data as HomeLayoutRecord;
  const save = async (layouts: HomeArrangements): Promise<void> => {
    assert.ok(responder !== undefined);
    const requestId = `art-options-${sequence++}`;
    const command: Command<HomeLayoutSetRequest> = {specversion: '1.0', bunnyprofile: '2.0', id: requestId, source: 'bunny/core',
      type: 'org.bunny.home-layout.set.requested', subject: 'home', time: new Date(now).toISOString(), expiresat: new Date(now + 1000).toISOString(),
      kind: 'command', datacontenttype: 'application/json', dataschema: 'https://bunny.invalid/events/home-layout-set/2.0',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01', data: {requestId, expectedRevision: saved().revision, layouts}};
    const original = JSON.stringify(command);
    assert.deepEqual(await responder(command), {status: 'accepted'});
    const intake = world.db.prepare('SELECT message FROM core_taken WHERE source = ? AND id = ?').get(command.source, command.id) as {message: string};
    assert.equal(intake.message, original, 'the durable intake keeps the exact command, independently of normalized layout metadata');
    assert.equal(world.store.received(command), 'duplicate', 'redelivery of the original envelope remains a duplicate');
  };
  try {
    part.open(world.db);await part.start(core);await save(arrangements());
    const legacy = arrangements();
    for (const breakpoint of ['desktop', 'phone'] as const) for (const entry of legacy[breakpoint]) {delete entry.art;if (entry.widget !== 'art') entry.size = 'large';}
    await save(legacy);
    assert.deepEqual(saved().layouts?.desktop.find(entry => entry.widget === 'art')?.art, {format: 'banner', pinned: true});
    assert.deepEqual(saved().layouts?.phone.find(entry => entry.widget === 'art')?.art, {format: 'square', pinned: false});
    assert.equal(saved().layouts?.desktop[0]?.size, 'large');
    assert.equal(part.states(['home-layout'])[0]?.dataschema, 'https://bunny.invalid/events/home-layout/2.2');
    const explicit = arrangements(), art = explicit.desktop.find(entry => entry.widget === 'art');assert.ok(art !== undefined);art.art = {format: 'tall', pinned: false};
    await save(explicit);assert.deepEqual(saved().layouts?.desktop.find(entry => entry.widget === 'art')?.art, art.art);
    await save({desktop: [], phone: explicit.phone});assert.deepEqual(saved().layouts?.desktop, []);
    await save({desktop: [], phone: []});assert.deepEqual(saved().layouts, {desktop: [], phone: []});
  } finally {await world.store.drain();}
});

// #1672 acceptance examples 1 and 4 to 9: card shapes are optional, kept only while the width agrees, and need no store migration.
it('Home card shapes load old records unchanged, keep a shape only while its width agrees and survive restart', async context => {
  const world = await World.open(context);let responder: Responder<HomeLayoutSetRequest> | undefined, sequence = 0;
  const now = world.clock.now(), trace = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  // Example 1: a record saved before shapes existed, exactly as an older core stored it.
  const old = {id: 'home', revision: 3, version: 1, layouts: {desktop: [{widget: 'hub-mode', size: 'medium', hidden: false}, {widget: 'inbox', size: 'small', hidden: false}], phone: []}};
  world.db.exec("CREATE TABLE IF NOT EXISTS home_layout (id TEXT PRIMARY KEY CHECK (id = 'home'), record TEXT NOT NULL) STRICT");
  world.db.prepare('INSERT INTO home_layout VALUES (?, ?)').run('home', JSON.stringify(old));
  const open = (): HomeLayoutPart => {const value = new HomeLayoutPart({admit: () => true, complete: () => () => {}, end: () => {}});value.open(world.db);return value;};
  let part = open();
  const stored = (): string => (world.db.prepare('SELECT record FROM home_layout WHERE id = ?').get('home') as {record: string}).record;
  const saved = (): HomeLayoutRecord => part.states(['home-layout'])[0]?.data as HomeLayoutRecord;
  const entry = (widget: string): HomePlacement | undefined => saved().layouts?.desktop.find(value => value.widget === widget);
  const sdk = {respond: (_pattern: string, receive: Responder<HomeLayoutSetRequest>) => {responder = receive;return Promise.resolve();}} as unknown as Sdk;
  const core = {sdk, initialAttempt: Promise.resolve(), available: true, transaction: world.store.transaction.bind(world.store)} as CoreHandle;
  const command = (desktop: HomePlacement[], expectedRevision = saved().revision): Command<HomeLayoutSetRequest> => {
    const requestId = `shape-${String(sequence++)}`;
    return {specversion: '1.0', bunnyprofile: '2.0', id: requestId, source: 'bunny/core', type: 'org.bunny.home-layout.set.requested', subject: 'home',
      time: new Date(now).toISOString(), expiresat: new Date(now + 1000).toISOString(), kind: 'command', datacontenttype: 'application/json',
      dataschema: 'https://bunny.invalid/events/home-layout-set/2.0', traceparent: trace, data: {requestId, expectedRevision, layouts: {desktop, phone: []}}};
  };
  const save = async (desktop: HomePlacement[]): Promise<void> => {assert.ok(responder !== undefined);assert.deepEqual(await responder(command(desktop)), {status: 'accepted'});};
  try {
    assert.equal(part.states(['home-layout'])[0]?.dataschema, 'https://bunny.invalid/events/home-layout/2.2');
    assert.deepEqual(saved(), old, 'an old record publishes unchanged');
    part = open();assert.equal(stored(), JSON.stringify(old), 'opening again rewrites nothing: no store migration');
    await part.start(core);
    // Example 4: a new dashboard stores a shape with the width that agrees with it.
    await save([{widget: 'hub-mode', size: 'medium', hidden: false, shape: 'wide'}, {widget: 'inbox', size: 'small', hidden: false, shape: 'tall'}]);
    assert.equal(entry('inbox')?.shape, 'tall');assert.equal(entry('hub-mode')?.shape, 'wide');
    // Example 5: an older dashboard changes the width and copies the old shape; the shape is dropped.
    await save([{widget: 'hub-mode', size: 'medium', hidden: false, shape: 'wide'}, {widget: 'inbox', size: 'medium', hidden: false, shape: 'tall'}]);
    assert.deepEqual(entry('inbox'), {widget: 'inbox', size: 'medium', hidden: false});
    // Example 6: a client that omits the shape keeps the previous one while the width is unchanged, and loses it with a new width.
    await save([{widget: 'hub-mode', size: 'medium', hidden: false}, {widget: 'inbox', size: 'medium', hidden: false}]);
    assert.equal(entry('hub-mode')?.shape, 'wide');
    await save([{widget: 'hub-mode', size: 'large', hidden: false}, {widget: 'inbox', size: 'medium', hidden: false}]);
    assert.deepEqual(entry('hub-mode'), {widget: 'hub-mode', size: 'large', hidden: false});
    // An older dashboard that changes the art format, copying or omitting the shape, loses the shape, so the format decides.
    await save([{widget: 'art', size: 'medium', hidden: false, shape: 'large-square', art: {format: 'square', pinned: true}}]);
    assert.equal(entry('art')?.shape, 'large-square');
    await save([{widget: 'art', size: 'medium', hidden: false, shape: 'large-square', art: {format: 'banner', pinned: true}}]);
    assert.deepEqual(entry('art'), {widget: 'art', size: 'medium', hidden: false, art: {format: 'banner', pinned: true}});
    await save([{widget: 'art', size: 'medium', hidden: false, shape: 'large-square', art: {format: 'square', pinned: true}}]);
    await save([{widget: 'art', size: 'medium', hidden: false, art: {format: 'banner', pinned: true}}]);
    assert.equal(entry('art')?.shape, undefined, 'an omitted shape is not carried onto a new art format');
    await save([{widget: 'art', size: 'medium', hidden: false, shape: 'wide', art: {format: 'banner', pinned: true}}]);
    await save([{widget: 'art', size: 'medium', hidden: false, art: {format: 'banner', pinned: false}}]);
    assert.equal(entry('art')?.shape, 'wide', 'an unchanged format keeps the omitted shape');
    // Example 7: a duplicate delivery is not saved again; a stale revision is refused and changes nothing.
    const before = stored(), revision = saved().revision, again = command([{widget: 'inbox', size: 'small', hidden: false, shape: 'square'}], revision);
    assert.deepEqual(await responder?.(again), {status: 'accepted'});const after = stored();
    assert.equal(world.store.received(again), 'duplicate');
    const stale = await responder?.(command([{widget: 'inbox', size: 'small', hidden: false, shape: 'tall'}], revision));
    assert.ok(stale !== undefined && 'error' in stale);assert.equal(stale.error.code, 'revision-conflict');
    assert.equal(stored(), after);assert.notEqual(before, after);
    // Restart reads the shapes back byte for byte.
    part = open();assert.equal(JSON.stringify(saved()), after);assert.equal(entry('inbox')?.shape, 'square');
  } finally {await world.store.drain();}
});

it('lighting reconcile gives a new group the Wide shape and leaves new light cards to their Standard shape', async context => {
  const core = createCoreModule(), watcher = fixture('home-shape-light-watcher'), files = await edgeConfig(context, []);
  await run(context, {modules: [core, watcher], configFile: files.config});
  const entries = [{widget: 'light:device:lamp-a', size: 'small', hidden: false, shape: 'tall'}, {widget: 'light:device:lamp-b', size: 'medium', hidden: false, shape: 'wide'}];
  await core.operatorActions.dispatch(action('shape-light-setup', 0, {desktop: entries, phone: entries}));
  const layout = {rooms: [{id: 'studio', name: 'Studio'}], assignments: [], groups: [{id: 'pendants', name: 'Pendants', scope: 'home', devices: ['lamp-a', 'lamp-b']}], home: [{kind: 'group', id: 'pendants'}, {kind: 'room', id: 'studio'}]};
  const group: Action = {key: 'bunny.cmd.lighting-layout-set.lighting', requestedBy: 'bunny/parts/operator', requestId: 'shape-group-lights',
    draft: {type: 'org.bunny.lighting-layout.set.requested', subject: 'lighting', dataschema: 'https://bunny.invalid/events/lighting-layout-set/2.0', data: {expectedRevision: 0, layout}}};
  assert.deepEqual(await core.operatorActions.dispatch(group), {status: 'accepted', requestId: 'shape-group-lights'});
  const result = await contextOf(watcher).sdk.sync<HomeLayoutRecord>(['home-layout'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(result.status, 'synced');if (result.status !== 'synced') throw new Error('shape-light-sync');
  await waitFor(() => result.copy.states()[0]?.data.layouts?.desktop[0]?.widget === 'light:group:pendants');
  const desktop = result.copy.states()[0]?.data.layouts?.desktop;await result.copy.close();
  // The group takes the first member's position in the Wide shape, the Clear group panel (#1933); a newly placed light
  // or room card is Tall.
  assert.deepEqual(desktop?.[0], {widget: 'light:group:pendants', size: 'medium', hidden: false, shape: 'wide'});
  assert.deepEqual(desktop?.find(value => value.widget === 'light:room:studio'), {widget: 'light:room:studio', size: 'small', hidden: false, shape: 'tall'});
});

it('a group that holds a plug folds the plug placement into the group and ungrouping restores each member as a Small square (#1933)', async context => {
  const core = createCoreModule(), watcher = fixture('home-plug-group-watcher'), files = await edgeConfig(context, []);
  await run(context, {modules: [core, watcher], configFile: files.config});
  const plug = 'device:bunny/modules/wemo:plug-a';
  const entries = [{widget: 'light:device:lamp-a', size: 'small', hidden: false, shape: 'square'}, {widget: 'hub-mode', size: 'medium', hidden: false}, {widget: plug, size: 'small', hidden: false, shape: 'square'}];
  await core.operatorActions.dispatch(action('plug-home-setup', 0, {desktop: entries, phone: entries}));
  const lighting = (requestId: string, expectedRevision: number, layout: object): Action => ({key: 'bunny.cmd.lighting-layout-set.lighting', requestedBy: 'bunny/parts/operator', requestId,
    draft: {type: 'org.bunny.lighting-layout.set.requested', subject: 'lighting', dataschema: 'https://bunny.invalid/events/lighting-layout-set/2.0', data: {expectedRevision, layout}}});
  const grouped = {rooms: [], assignments: [], home: [{kind: 'group', id: 'mix'}],
    groups: [{id: 'mix', name: 'Light group', scope: 'home', devices: ['lamp-a', 'plug-a'], plugs: [{device: 'plug-a', owner: 'bunny/modules/wemo'}]}]};
  assert.deepEqual(await core.operatorActions.dispatch(lighting('plug-group', 0, grouped)), {status: 'accepted', requestId: 'plug-group'});
  const read = async <T extends object>(family: string): Promise<{data: T; dataschema: string}> => {
    const result = await contextOf(watcher).sdk.sync<T>([family], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
    assert.equal(result.status, 'synced');if (result.status !== 'synced') throw new Error(`${family}-sync`);
    const state = result.copy.states()[0];await result.copy.close();assert.ok(state);return {data: state.data, dataschema: state.dataschema};
  };
  const light = await read<{revision: number; layout: {groups: unknown[]}}>('lighting-layout');
  assert.equal(light.dataschema, 'https://bunny.invalid/events/lighting-layout/2.1');assert.deepEqual(light.data.layout.groups, grouped.groups);
  const home = (await read<HomeLayoutRecord>('home-layout')).data.layouts;
  for (const arrangement of [home?.desktop, home?.phone]) assert.deepEqual(arrangement, [{widget: 'light:group:mix', size: 'medium', hidden: false, shape: 'wide'}, entries[1]]);
  const ungrouped = {...grouped, groups: [], home: [{kind: 'device', id: 'lamp-a'}]};
  assert.deepEqual(await core.operatorActions.dispatch(lighting('plug-ungroup', light.data.revision, ungrouped)), {status: 'accepted', requestId: 'plug-ungroup'});
  const restored = (await read<HomeLayoutRecord>('home-layout')).data.layouts;
  for (const arrangement of [restored?.desktop, restored?.phone]) assert.deepEqual(arrangement, [
    {widget: 'light:device:lamp-a', size: 'small', hidden: false, shape: 'square'}, {widget: plug, size: 'small', hidden: false, shape: 'square'}, entries[1]]);
});
