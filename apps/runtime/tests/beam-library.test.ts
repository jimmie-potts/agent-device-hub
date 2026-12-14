import assert from 'node:assert/strict';
import type {BeamLibrary, NamedPattern} from '@jimmie-potts/event-contracts/v2/beam';
import type {OperationRecord} from '@jimmie-potts/event-contracts/v2/families';
import {createCoreModule} from '../src/core/core.js';
import type {Action} from '../src/core/tracker.js';
import {contextOf, edgeConfig, fixture, it, run, stateDir} from './support.js';

const patterns = (): NamedPattern[] => [{name: 'Arc', pattern: {
  colors: ['#0088ff', '#ff1100'], start: 0, end: 1, effect: 'chase', durationMs: 5000, loop: true, reverse: false, flipped: false,
}}];
const action = (requestId: string, expectedRevision: number, designs = patterns()): Action => ({key: 'bunny.cmd.beam-library-set.patterns', requestedBy: 'bunny/parts/dashboard', requestId,
  draft: {type: 'org.bunny.beam-library.set.requested', subject: 'patterns', dataschema: 'https://bunny.invalid/events/beam-library-set/2.0', data: {expectedRevision, designs}}});

it('the Beam library is guarded core metadata and survives restart without device writes', async context => {
  let refuseCompletion = false;
  const core = createCoreModule({parts: [{tracked: ({operation, outcome}) => {
    if (refuseCompletion && operation.family === 'beam-library-set' && outcome !== undefined) throw new Error('synthetic-design-commit-refusal');
  }}]}), watcher = fixture('design-watcher'), dir = await stateDir(context), files = await edgeConfig(context, []);
  const {runtime} = await run(context, {modules: [core, watcher], configFile: files.config, stateDir: dir});
  const read = async (source = watcher): Promise<BeamLibrary> => {
    const result = await contextOf(source).sdk.sync<BeamLibrary>(['beam-library'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
    assert.equal(result.status, 'synced');if (result.status !== 'synced') throw new Error('design-sync-refused');
    const current = result.copy.states()[0]?.data;await result.copy.close();assert.ok(current);return current;
  };
  const initial = await read();assert.deepEqual(initial.designs, []);
  const raw = await contextOf(watcher).sdk.request('bunny.cmd.beam-library-set.patterns', action('raw-design', 0).draft, {timeoutMs: 2000});
  assert.equal(raw.status === 'rejected' && raw.error.error.code, 'forbidden');
  const outsider = await core.operatorActions.dispatch({...action('credential', 0), requestedBy: 'bunny/parts/operator'});
  assert.ok('error' in outsider);assert.equal(outsider.error.code, 'forbidden');
  const ordinary = await core.actions.dispatch(action('ordinary-design', 0));assert.ok('error' in ordinary);assert.equal(ordinary.error.code, 'forbidden');
  assert.deepEqual(await core.operatorActions.dispatch(action('saved-design', initial.revision)), {status: 'accepted', requestId: 'saved-design'});
  const saved = await read();assert.deepEqual(saved.designs, patterns());assert.ok(saved.revision > initial.revision);
  const conflict = await core.operatorActions.dispatch(action('stale-design', initial.revision, []));
  assert.ok('error' in conflict);assert.equal(conflict.error.code, 'revision-conflict');assert.deepEqual(await read(), saved);
  assert.deepEqual(await core.operatorActions.dispatch(action('saved-design', initial.revision)), {status: 'accepted', requestId: 'saved-design'});assert.deepEqual(await read(), saved);
  refuseCompletion = true;
  const unsaved = await core.operatorActions.dispatch(action('unsaved-design', saved.revision, []));assert.ok('error' in unsaved);assert.deepEqual(await read(), saved);refuseCompletion = false;
  const invalid = await core.operatorActions.dispatch(action('invalid-design', saved.revision, [...patterns(), ...patterns().map(p => ({...p, name: 'arc'}))]));assert.ok('error' in invalid);assert.deepEqual(await read(), saved);
  const operations = await contextOf(watcher).sdk.sync<OperationRecord>(['operation'], () => {}, {timeoutMs: 2000, owner: 'bunny/core'});
  assert.equal(operations.status, 'synced');if (operations.status === 'synced'){
    const records = operations.copy.states().map(message => message.data);assert.ok(records.every(record => record.family === 'beam-library-set'));assert.equal(records.find(record => record.requestId === 'saved-design')?.result, 'succeeded');await operations.copy.close();
  }
  await runtime.stop();const restarted = createCoreModule(), next = fixture('design-after-restart');
  await run(context, {modules: [restarted, next], configFile: files.config, stateDir: dir});assert.deepEqual(await read(next), saved);
});

it('full-size Beam library saves require a browser session and preserve trace context', async context => {
  const core = createCoreModule(), files = await edgeConfig(context, [], {browserAccess: 'trusted-loopback'});
  const {runtime, logs} = await run(context, {modules: [core], configFile: files.config, edge: {schemas: {}}});
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const headers = {origin: runtime.url, 'bunny-request': '1', 'content-type': 'application/json', traceparent};
  const [example] = patterns();assert.ok(example);
  const designs = Array.from({length: 24}, (_, i) => ({
    name: String(i).padStart(2, '0') + '界'.repeat(46),
    pattern: {...example.pattern, colors: Array<string>(82).fill('#f0f0f0')},
  }));
  const payload = JSON.stringify({target: 'patterns', requestId: 'browser-save', data: {expectedRevision: 0, designs}});
  assert.ok(Buffer.byteLength(payload) > 16_384);
  const unauthorized = await fetch(new URL('/api/v2/commands/beam-library-set', runtime.url), {method: 'POST', headers, body: payload});
  assert.equal(unauthorized.status, 401); await unauthorized.body?.cancel();
  const signed = await fetch(new URL('/api/v2/browser/session', runtime.url), {method: 'POST', headers, body: '{}'});
  assert.equal(signed.status, 200); const cookie = signed.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie !== undefined); await signed.body?.cancel();
  const answer = await fetch(new URL('/api/v2/commands/beam-library-set', runtime.url), {method: 'POST', headers: {...headers, cookie}, body: payload});
  assert.equal(answer.status, 200); await answer.body?.cancel();
  assert.equal(JSON.stringify(logs).includes('界'.repeat(46)), false, 'the trace omits pattern names');
  assert.ok(logs.some(record => record.trace_id === '4bf92f3577b34da6a3ce929d0e0e4736'), 'the operator request retains its incoming trace');
});
