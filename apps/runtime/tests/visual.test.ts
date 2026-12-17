import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CREDENTIALS_SCHEMA, parseCredentials} from '../src/credentials.js';
import {edgePermissions, principalOf} from '../src/gateway/access.js';
import {createCompanionsModule} from '@jimmie-potts/companions';
import {connectRemote, type Command, type RemoteEndpointOptions, type Reply} from '@jimmie-potts/sdk';
import {VISUAL_SOURCES, type VisualWork, type VisualInterrupt} from '@jimmie-potts/event-contracts/v2/visual';
import {createCoreModule} from './fixtures/core.js';
import {tokenDigest} from '../src/credentials.js';
import {deferred, edgeConfig, it, run, waitFor} from './support.js';
import {VideoHelper, type CameraPort} from '@jimmie-potts/companions/vision';

const parse = (source: string, role?: string, scopes: string[] = []) =>
  parseCredentials({schema: CREDENTIALS_SCHEMA, credentials: [{id: 'synthetic-video', source, digest: 'a'.repeat(64), scopes,
    ...(role === undefined ? {} : {role})}]});

for (const host of ['mac', 'windows']) {
  const role = 'visual-' + host, source = 'bunny/parts/' + role;
  void test(host + ' visual helper can serve only its own paired work and cancellation endpoint', () => {
    const credential = parse(source, role)[0]; assert.ok(credential);
    const policy = edgePermissions(principalOf(credential));
    assert.deepEqual(policy.calls, []); assert.deepEqual(policy.publishes, []); assert.deepEqual(policy.keys, []);
    assert.deepEqual(policy.endpoint, {requiredInterrupt: 'visual-interrupt', respond: ['visual-work', 'visual-interrupt'],
      request: ['visual-endpoint', 'visual-result'], publish: []});
    assert.throws(() => parse(source));
    assert.throws(() => parse(source, role, ['read']));
    assert.throws(() => parse(source, 'reachy-mac'));
    assert.throws(() => parse(source, host === 'mac' ? 'visual-windows' : 'visual-mac'));
    assert.throws(() => parse('bunny/parts/another', role));
    assert.throws(() => parse('bunny/parts/reachy-mac', role));
  });
}

it('a connection-bound visual helper accepts one private observation, refuses another role and receives cancellation', async t => {
  const token = 'synthetic-video-source-token', source = VISUAL_SOURCES.pc;
  const files = await edgeConfig(t, [], {modules: {companions: {}}, launcher: false, credentials:
    JSON.stringify({schema: CREDENTIALS_SCHEMA, credentials: [{id: 'camera', source, role: 'visual-windows', digest: tokenDigest(token), scopes: []}]})});
  const companions = createCompanionsModule();
  const {runtime, logs} = await run(t, {modules: [createCoreModule(), companions], configFile: files.config, edge: {schemas: {}}});
  const unpaired = await connectRemote({url: runtime.url, source, token});
  try {await assert.rejects(unpaired.openEndpoint({family: 'visual-work', respond: () => ({status: 'accepted'})}));}
  finally {await unpaired.close();}
  const client = await connectRemote({url: runtime.url, source, token});
  t.after(() => client.close());
  const calls: Command<VisualWork>[] = [], cancellations: string[] = [];
  const endpoint = await client.openEndpoint<VisualWork | VisualInterrupt>({family: 'visual-work',
    respond: command => {
      if (!('purpose' in command.data)) return {error: {code: 'invalid-request', retryable: false}};
      calls.push(command as Command<VisualWork>); return {status: 'accepted'};
    }, interrupt: {family: 'visual-interrupt', respond: command => {
      cancellations.push(command.data.eventId); return {status: 'accepted'};
    }}});
  const schema = (family: string) => 'https://bunny.invalid/events/visual-' + family + '/2.0';
  const register = (camera: 'pc' | 'reachy') => endpoint.request('visual-endpoint', {type: 'org.bunny.visual.endpoint.requested',
    dataschema: schema('endpoint'), data: {action: 'enable', camera, viewRevision: 8}}, {timeoutMs: 1500});
  assert.equal((await register('pc')).status, 'accepted');
  const control = new AbortController();
  const input = {atMs: Date.now(), eventId: 'private-trigger', signal: control.signal, purpose: 'posture' as const, reason: 'ambiguous' as const,
    current: () => ({planId: 'private-plan', floorId: 'private-floor', zoneId: 'desk', zoneRevision: 4,
      generation: 5, candidates: ['synthetic-track'], views: [{camera: 'pc' as const, revision: 8, purposes: ['posture' as const]}]})};
  const pending = companions.observeVisual(input);
  await waitFor(() => calls.length === 1);
  const command = calls[0]; assert.ok(command);
  const {requestId, camera, eventId, generation, candidates, purpose, viewRevision, zoneId, zoneRevision} = command.data;
  const sampledAtMs = Date.now();
  const data = {requestId, camera, eventId, generation, candidates, purpose, viewRevision, zoneId, zoneRevision,
    sampledAtMs, expiresAtMs: sampledAtMs + 1800, uncertaintyMs: 0, visibility: 'clear', release: 'confirmed', posture: 'standing'};
  const publish = (sample: object) => endpoint.publish('visual-result', {kind: 'occurrence', type: 'org.bunny.visual.result.observed',
    dataschema: schema('result'), data: sample}, {parent: command});
  const deliver = (sample: object) => endpoint.request('visual-result', {type: 'org.bunny.visual.result.requested',
    dataschema: schema('result'), data: {workRequestId: requestId, ...sample}}, {timeoutMs: 1500, parent: command});
  const report: Partial<typeof data> = {...data};
  delete report.requestId;
  await assert.rejects(publish(data));
  assert.equal((await deliver({...report, camera: 'reachy'})).status, 'rejected');
  assert.equal((await deliver({...report, frame: 'synthetic-forbidden-field'})).status, 'rejected');
  for (const change of [{zoneId: 'other'}, {candidates: ['other']}, {generation: 6}, {workRequestId: 'other'},
    {eventId: 'other'}, {sampledAtMs: sampledAtMs - 10000, expiresAtMs: sampledAtMs - 9000}]) {
    assert.equal((await deliver({...report, ...change})).status, 'rejected');
  }
  const first = await deliver(report);
  assert.equal(first.status, 'accepted');
  assert.equal(first.reply.traceparent.split('-')[1], command.traceparent.split('-')[1]);
  const evidence = await pending;
  assert.equal(evidence?.activity()?.hint, 'standing');
  assert.equal((await deliver(report)).status, 'rejected');
  await assert.rejects(publish(data));
  assert.equal(calls.length, 1);
  const second = companions.observeVisual({...input, atMs: Date.now(), eventId: 'cancel-this',
    current: () => ({...input.current(), candidates: ['other-track']})});
  await waitFor(() => calls.length === 2);
  control.abort();
  assert.equal(await second, undefined);
  await waitFor(() => cancellations.includes('cancel-this'));
  const cancelled = calls[1]?.data;
  assert.ok(cancelled);
  assert.equal((await deliver({...report, eventId: cancelled.eventId, workRequestId: cancelled.requestId,
    candidates: cancelled.candidates})).status, 'rejected');
  assert.equal(evidence?.activity(), undefined);
  await endpoint.close();
  assert.doesNotMatch(JSON.stringify(logs), /synthetic-track|private-trigger|private-plan|private-floor/);
});

for (const mode of ['connection loss', 'owner failure', 'interrupt with positive clock skew', 'interrupt before queued work'] as const) {
  const camera: 'reachy' | 'pc' = mode === 'owner failure' ? 'reachy' : 'pc';
  const skew = mode === 'interrupt with positive clock skew' ? 600 : 0;
  it(camera + ' retires the actual helper work on ' + mode, async t => {
    const token = 'synthetic-visual-token-only', source = VISUAL_SOURCES[camera];
    const files = await edgeConfig(t, [], {modules: {companions: {}}, launcher: false,
      credentials: JSON.stringify({schema: CREDENTIALS_SCHEMA, credentials: [{id: 'camera', source,
        role: camera === 'pc' ? 'visual-windows' : 'visual-mac', digest: tokenDigest(token), scopes: []}]})});
    const companions = createCompanionsModule();
    let failOwner!: () => void;
    let heldEvidence: (() => boolean) | undefined, visibleOnAbort: boolean | undefined;
    const module = {...companions, start: async (context: Parameters<typeof companions.start>[0]) => {
      failOwner = () => {context.scheduler.after(0, () => {throw new Error('synthetic module failure');});};
      await companions.start(context);
      context.signal.addEventListener('abort', () => {visibleOnAbort = heldEvidence?.();}, {once: true});
    }};
    const {runtime, logs} = await run(t, {modules: [createCoreModule(), module], configFile: files.config, edge: {schemas: {}}});
    let opens = 0, closes = 0, held = false;
    const port: CameraPort = {
      permitted: work => work.camera === camera && work.zoneId === 'work' && work.zoneRevision === 4,
      idle: () => Promise.resolve(true),
      openVideo: () => {
        opens++;
        return Promise.resolve({valid: () => Promise.resolve(true),
          sample: signal => {
            if (held) return new Promise(resolve => signal.addEventListener('abort', () => resolve(undefined), {once: true}));
            return Promise.resolve({sampledAtMs: Date.now() + skew, hint: {purpose: 'posture', posture: 'sitting'}});
          },
          close: () => {closes++; return Promise.resolve(true);}});
      },
    };
    const delayed = deferred<void>(), interrupted = deferred<void>();
    const answered = deferred<Reply>();
    let queued = false;
    const start = async () => {
      const now = () => Date.now() + skew;
      const participant = await connectRemote({url: runtime.url, source, token, now});
      const openEndpoint = <T extends object>(options: RemoteEndpointOptions<T>) => {
        const interrupt = options.interrupt;
        if (mode !== 'interrupt before queued work' || !interrupt) return participant.openEndpoint(options);
        return participant.openEndpoint<T>({...options, respond: async command => {
          if (!held) return options.respond(command);
          queued = true;
          await delayed.promise;
          const reply = await options.respond(command);
          answered.resolve(reply);
          return reply;
        }, interrupt: {...interrupt, respond: async command => {
          const reply = await interrupt.respond(command);
          interrupted.resolve();
          return reply;
        }}});
      };
      const helper = new VideoHelper({camera, viewRevision: 3, participant: {openEndpoint, close: () => participant.close()}, port,
        clock: () => ({wall: now(), monotonic: performance.now()})});
      t.after(() => helper.stop());
      await helper.start();
      return {participant, helper};
    };
    const {participant, helper} = await start();
    const make = (eventId: string) => ({atMs: Date.now(), eventId, signal: new AbortController().signal,
      purpose: 'posture' as const, reason: 'ambiguous' as const,
      current: () => ({planId: 'plan', floorId: 'floor', zoneId: 'work', zoneRevision: 4, generation: 4,
        candidates: ['synthetic-track-' + eventId], views: [{camera, revision: 3, purposes: ['posture' as const]}]})});
    await assert.rejects(start(), (error: Error) => error.message === 'invalid-state');
    const first = make('first');
    await waitFor(() => Date.now() - first.atMs > 250);
    const observed = await companions.observeVisual(first);
    assert.equal(observed?.activity()?.hint, 'sitting');
    heldEvidence = () => observed?.activity() !== undefined;
    assert.equal(closes, 1);
    await companions.observeVisual(first);
    assert.equal(opens, 1);
    held = true;
    const cancel = new AbortController();
    const second = {...make('second'), signal: cancel.signal}, pending = companions.observeVisual(second);
    if (mode === 'interrupt before queued work') {
      try {
        await waitFor(() => queued);
        cancel.abort();
        assert.equal(await pending, undefined);
        await interrupted.promise;
      } finally {delayed.resolve();}
      assert.deepEqual(await answered.promise, {error: {code: 'cancelled', retryable: false}});
      assert.equal(opens, 1);
      return;
    }
    await waitFor(() => opens === 2);
    if (skew !== 0) {
      cancel.abort();
      assert.equal(await pending, undefined);
      await waitFor(() => closes === 2, 1750, 'interrupt under qualified positive clock skew');
      return;
    }
    if (camera === 'pc') await participant.close();
    else failOwner();
    assert.equal(await pending, undefined);
    await waitFor(() => closes === 2, 1750, 'the camera to close before its capture deadline');
    await helper.closed;
    assert.equal(closes, 2);
    assert.equal(observed?.activity(), undefined);
    if (camera === 'reachy') {
      assert.match(JSON.stringify(logs), /runtime.module.failed/);
      assert.equal(visibleOnAbort, false);
      return;
    }
    assert.equal(companions.visualCounts()?.uncertain, 1);
    const next = await start();
    assert.equal(await companions.observeVisual(second), undefined);
    assert.equal(opens, 2);
    await next.helper.stop();
    assert.doesNotMatch(JSON.stringify(logs), /synthetic-track|synthetic-visual-token|sitting/);
  });
}
