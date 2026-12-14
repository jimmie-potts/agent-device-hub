import assert from 'node:assert/strict';
import type {BeamLibrary, NamedPattern} from '@jimmie-potts/event-contracts/v2/beam';
import type {OperationRecord} from '@jimmie-potts/event-contracts/v2/families';
import {createCoreModule} from '../src/core/core.js';
import type {Action} from '../src/core/tracker.js';
import {contextOf, edgeConfig, fixture, it, run, stateDir} from './support.js';

const patterns = (): NamedPattern[] => [{name: 'Arc', pattern: {
  colors: ['#0088ff', '#ff1100'], start: 0, end: 1, effect: 'chase', durationMs: 5000, loop: true, reverse: false, flipped: false,
}}];
const action = (requestId: string, expectedRevision: number, designs = patterns()): Action => ({key: 'bunny.cmd.beam-library-set.patterns', requestedBy: 'bunny/parts/operator', requestId,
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
