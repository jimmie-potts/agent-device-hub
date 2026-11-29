import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import type {AssistantDispatch} from '@jimmie-potts/event-contracts/v2/assistant';
import {createWemoModule, WemoTransport, WEMO_SIMULATED_SECTION, wemoSchemas} from '@jimmie-potts/wemo';
import {createCoreModule, type CoreHandle} from '../src/core/core.js';
import {contextOf, edgeConfig, fixture, it, run, stateDir, waitFor} from './support.js';

const id = 'desk-lamp';
const identity = '000000000001';
const privateSentinel = 'private-fixture-soap-value';
const service = 'urn:Belkin:service:basicevent:1';
const metadata = 'urn:Belkin:service:metainfo:1';
const setup = `<root><device><manufacturer>Belkin</manufacturer><modelName>Socket</modelName><UDN>uuid:Socket-${privateSentinel}</UDN><macAddress>${identity}</macAddress><serviceList><service><serviceType>${service}</serviceType><controlURL>/power</controlURL></service><service><serviceType>${metadata}</serviceType><controlURL>/metadata</controlURL></service></serviceList></device></root>`;
const soap = (body: string): string => `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${body}</s:Body></s:Envelope>`;
const responseFor = (action: string, body: string): string => soap(`<${action}Response>${body}</${action}Response>`);
const parent = {traceparent: '00-11111111111111111111111111111111-2222222222222222-01'};

type RecordedSpan = {name: string; traceId: string; spanId: string; parentSpanId?: string;
  attributes: {key: string; value: {stringValue?: string; intValue?: string | number}}[]; status: {code: number}};
function spansOf(lines: readonly string[]): RecordedSpan[] {
  return lines.flatMap(line => {
    const doc = JSON.parse(line) as {resourceSpans: {scopeSpans: {spans: RecordedSpan[]}[]}[]};
    return doc.resourceSpans.flatMap(group => group.scopeSpans.flatMap(scope => scope.spans));
  });
}
const field = (span: RecordedSpan, key: string): string | undefined => {
  const value = span.attributes.find(item => item.key === key)?.value;
  return value?.stringValue ?? (value?.intValue === undefined ? undefined : String(value.intValue));
};

const scenarios = [
  {name:'lost without application', phase:'power-request', reason:'transport-io', requests:1, applications:0},
  {name:'lost after application', phase:'power-request', reason:'transport-io', requests:1, applications:1},
  {name:'final guard', phase:'final-guard', reason:'guard-refused', requests:0, applications:0},
  {name:'wrong identity', phase:'setup', reason:'identity-mismatch', requests:0, applications:0},
  {name:'incomplete metadata', phase:'metadata', reason:'invalid-response', requests:0, applications:0},
  {name:'metadata HTTP failure', phase:'metadata', reason:'http-status', http:503, requests:0, applications:0},
  {name:'power HTTP failure', phase:'power-response', reason:'http-status', http:500, requests:1, applications:0},
  {name:'SOAP fault', phase:'power-response', reason:'soap-fault', requests:1, applications:0},
  {name:'interrupted body', phase:'power-response', reason:'response-closed', requests:1, applications:0},
  {name:'oversized body', phase:'power-response', reason:'invalid-response', requests:1, applications:0},
  {name:'malformed body', phase:'power-response', reason:'invalid-response', requests:1, applications:0},
  {name:'missing state', phase:'power-response', reason:'missing-state', requests:1, applications:0},
  {name:'wrong state', phase:'power-response', reason:'mismatched-state', requests:1, applications:0},
  {name:'matching state', phase:undefined, reason:undefined, requests:1, applications:1},
] as const;

for (const scenario of scenarios) {
  it(`Wemo keeps outcomes and exports bounded telemetry for ${scenario.name}`, async context => {
    let active = false, power = false, requests = 0, applications = 0, offset = 0;
    const server = createServer((req, res) => {
      const verb = req.headers.soapaction;
      if (req.method === 'GET') {
        res.end(active && scenario.name === 'wrong identity' ? setup.replace(identity, '000000000002') : setup);
        return;
      }
      if (verb?.includes('GetMetaInfo') === true) {
        if (active && scenario.name === 'final guard') offset = 31_000;
        if (active && scenario.name === 'metadata HTTP failure') res.writeHead(503).end(privateSentinel);
        else if (active && scenario.name === 'incomplete metadata') {
          res.end(responseFor('GetMetaInfo', `<MetaInfo>${identity}|${privateSentinel}|device</MetaInfo>`));
        } else res.end(responseFor('GetMetaInfo', `<MetaInfo>${identity}|${privateSentinel}|device|qual-firmware|fixture|Socket</MetaInfo>`));
      } else if (verb?.includes('GetBinaryState') === true) {
        res.end(responseFor('GetBinaryState', `<BinaryState>${power ? 1 : 0}</BinaryState>`));
      } else if (verb?.includes('SetBinaryState') === true) {
        requests += 1;
        switch (scenario.name) {
          case 'lost after application':
            applications += 1; power = true; res.destroy(); break;
          case 'lost without application':
            res.destroy(); break;
          case 'power HTTP failure':
            res.writeHead(500).end(privateSentinel); break;
          case 'SOAP fault':
            res.end(soap(`<Fault><faultstring>${privateSentinel}</faultstring></Fault>`)); break;
          case 'interrupted body':
            res.writeHead(200, {'Content-Length': 500});
            res.write(privateSentinel, () => {res.destroy();}); break;
          case 'oversized body':
            res.end(responseFor('SetBinaryState', `<BinaryState>1</BinaryState><Padding>${privateSentinel.repeat(16_000)}</Padding>`)); break;
          case 'malformed body':
            res.end(`<invalid>${privateSentinel}`); break;
          case 'missing state':
            res.end(responseFor('SetBinaryState', '')); break;
          case 'wrong state':
            res.end(responseFor('SetBinaryState', '<BinaryState>0</BinaryState>')); break;
          case 'matching state':
            applications += 1; power = true;
            res.end(responseFor('SetBinaryState', '<BinaryState>1</BinaryState>')); break;
          case 'wrong identity':
          case 'incomplete metadata':
          case 'metadata HTTP failure':
          case 'final guard':
            assert.fail('SetBinaryState must not reach this case');
        }
      } else {
        assert.fail('unexpected simulator action');
      }
    });
    await new Promise<void>(resolve => {server.listen(0, '127.0.0.1', resolve);});
    context.after(async () => {server.closeAllConnections(); await new Promise<void>(resolve => {server.close(() => {resolve();});});});
    const address = server.address();
    assert.ok(address !== null && typeof address !== 'string');
    const lines: string[] = [];
    const state = await stateDir(context);
    const [plug] = WEMO_SIMULATED_SECTION.plugs;
    assert.ok(plug);
    const file = await edgeConfig(context, [], {modules: {wemo: {plugs: [{...plug, firmware: 'qual-firmware'}]}}});
    let assistant = fixture('companions');
    let handle: CoreHandle | undefined;
    const start = async () => run(context, {modules: [
      createCoreModule({parts: [{start: current => {handle = current; return Promise.resolve();}}]}),
      createWemoModule({transport: spec => new WemoTransport({...spec, address: '127.0.0.1', port: address.port})}),
      assistant,
    ], clock: {now: () => Date.now() + offset}, stateDir: state, configFile: file.config, edge: {schemas: wemoSchemas}, spans: line => {lines.push(line);}});
    const {runtime} = await start();
    const device = async () => {
      const sdk = contextOf(assistant).sdk;
      const copy = await sdk.sync<DeviceRecord>(['device'], () => {}, {owner: 'bunny/modules/wemo', timeoutMs: 1000});
      if (copy.status !== 'synced') return undefined;
      const found = copy.copy.states().find(message => message.data.id === id)?.data;
      await copy.copy.close();
      return found;
    };
    let ready: DeviceRecord | undefined;
    await waitFor(async () => {ready = await device(); return ready?.availability === 'available';});
    assert.ok(ready);
    const requestId = 'wemo-trace-fixture-attempt';
    const data: AssistantDispatch = {requestId, family: 'power-set', owner: 'bunny/modules/wemo', target: id,
      data: {on: true, expectedConfigurationRevision: ready.configurationRevision, expectedGeneration: ready.generation}};
    const send = () => contextOf(assistant).sdk.request('bunny.cmd.assistant-dispatch.assistant', {type: 'org.bunny.assistant.dispatch.requested',
      subject: 'assistant', dataschema: 'https://bunny.invalid/events/assistant-dispatch/2.2', data},
    {requestId, timeoutMs: 2000, parent});
    active = true;
    const response = await send();
    assert.equal(response.status, 'accepted', JSON.stringify(response));
    await waitFor(() => handle?.operation(requestId)?.status === 'completed');
    const operation = handle?.operation(requestId);
    assert.ok(operation);
    const success = scenario.name === 'matching state';
    const uncertain = !success && scenario.requests === 1;
    assert.equal(operation.result, success ? 'succeeded' : uncertain ? 'uncertain' : 'failed');
    assert.equal(operation.evidence, success ? 'transmitted' : 'none');
    assert.equal(operation.error?.code, success ? undefined : uncertain ? 'uncertain-result' : scenario.name === 'final guard' ? 'expired' : 'unavailable');
    assert.equal((await device())?.held?.requestId, uncertain ? requestId : undefined);
    if (success) {
      await waitFor(async () => (await device())?.powerReadbacks?.some(record => record.requestId === requestId &&
        record.reading.status === 'known' && record.reading.on) === true);
    }
    await send();
    await runtime.stop();
    if (scenario.name.startsWith('lost')) {
      active = false;
      assistant = fixture('companions');
      const reopened = await start();
      await waitFor(async () => (await device())?.held?.requestId === requestId);
      await send();
      assert.equal(handle?.operation(requestId)?.status, 'completed');
      await reopened.runtime.stop();
    }
    assert.equal(requests, scenario.requests);
    assert.equal(applications, scenario.applications);
    const recorded = spansOf(lines);
    const calls = recorded.filter(span => span.name === 'bunny.device.call' && field(span, 'bunny.module') === 'wemo' &&
      field(span, 'bunny.operation') === 'power');
    assert.equal(calls.length, 1);
    const call = calls[0] ?? assert.fail('recorded Wemo power call');
    const reasons = recorded.filter(span => span.name === 'bunny.device.failure' && span.traceId === call.traceId && span.parentSpanId === call.spanId);
    assert.equal(reasons.length, success ? 0 : 1);
    if (!success) {
      const failure = reasons[0] ?? assert.fail('one correlated failure detail');
      assert.equal(failure.status.code, 2);
      assert.equal(field(failure, 'bunny.device.failure.phase'), scenario.phase);
      assert.equal(field(failure, 'bunny.device.failure.reason'), scenario.reason);
      assert.equal(field(failure, 'bunny.device.failure.http_status'), 'http' in scenario ? String(scenario.http) : undefined);
    }
    assert.ok(!JSON.stringify([lines, operation]).includes(privateSentinel));
  });
}
