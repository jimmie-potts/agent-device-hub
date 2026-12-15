import assert from 'node:assert/strict';
import type {Sdk} from '@jimmie-potts/sdk';
import {createReachyModule,SimulatedReachy,REACHY_SIMULATED_SECTION,type ReachyState} from '@jimmie-potts/reachy-mini';
import {createCoreModule} from '../src/index.js';
import {edgeConfig,it,run,waitFor} from './support.js';
it('core forwarding cannot extend an automatic Reachy deadline and another module cannot use its internal dispatch',async t=>{
 const robot=new SimulatedReachy(),module=createReachyModule({transport:robot});let sdk:Sdk|undefined,other:Sdk|undefined,state:ReachyState|undefined;
 const wrapped={...module,start:async(c:Parameters<typeof module.start>[0])=>{sdk=c.sdk;await c.sdk.subscribe<ReachyState>('bunny.state.reachy-state.*',m=>{state=m.data;});await module.start(c);}};
 const files=await edgeConfig(t,[],{modules:{'reachy-mini':REACHY_SIMULATED_SECTION}});
 await run(t,{configFile:files.config,modules:[createCoreModule(),wrapped,{manifest:{name:'other',apiVersion:'1.3'},start:c=>{other=c.sdk;},stop(){}}]});
 await waitFor(()=>state?.connection==='available');assert.ok(sdk);assert.ok(other);assert.ok(state);
 const draft={type:'org.bunny.reachy.dispatch.requested',subject:'reachy',dataschema:'https://bunny.invalid/events/reachy-dispatch/2.0',data:{target:'reachy-sim',gesture:'notice',opportunityId:'a'.repeat(64),validUntilMs:Date.now()-1,expectedConfigurationRevision:state.configurationRevision,expectedGeneration:state.generation}};
 const expired=await sdk.request('bunny.cmd.reachy-dispatch.reachy',draft,{requestId:'expired-candidate',timeoutMs:3000});assert.equal('error'in expired&&expired.error.error.code,'expired');
 const denied=await other.request('bunny.cmd.reachy-dispatch.reachy',draft,{requestId:'other-module',timeoutMs:3000});assert.equal('error'in denied&&denied.error.error.code,'forbidden');assert.equal(robot.effects.length,0);
});

import {reachySchemas, serveUsb} from '@jimmie-potts/reachy-mini';
import {connectRemote} from '@jimmie-potts/sdk/remote';
import {tokenDigest} from '../src/index.js';

it('Mini Lite uses one live helper, the browser, a finite program and an independent Stop', async t => {
  const target = 'mini-lite-usb', token = 'synthetic-usb-token', source = 'bunny/parts/reachy-mac';
  const credentials = [{id:'mini',role:'reachy-mac',source,digest:tokenDigest(token),scopes:[]},
    {id:'ordinary',source:'bunny/parts/operator',digest:tokenDigest('ordinary'),scopes:['control']}];
  const files = await edgeConfig(t,[],{browserAccess:'trusted-loopback',modules:{
    'reachy-mini':{id:target,backend:'mac-usb',configurationRevision:1,ownership:'exclusive'},
  }, credentials:JSON.stringify({schema:'edge-credentials/1.0',credentials})});
  let state:ReachyState|undefined;
  const owner = createReachyModule();
  const wrapped = {...owner,start:async (context:Parameters<typeof owner.start>[0]) => {
    await context.sdk.subscribe<ReachyState>('bunny.state.reachy-state.*',message => {state=message.data;});
    await owner.start(context);
  }};
  const {runtime} = await run(t,{configFile:files.config, modules:[createCoreModule(),wrapped],edge:{schemas:reachySchemas}});
  let busy = false, compete = true;
  class Rival extends SimulatedReachy {
    override async move(...args:Parameters<SimulatedReachy['move']>):Promise<string> {
      if (busy) throw new Error('another app owns the daemon');
      // The fake completes in a microtask. Model a new telemetry tick for each
      // pose so two different positions cannot share a millisecond timestamp.
      const permissionTime = Date.now();
      await waitFor(() => Date.now() > permissionTime);
      return super.move(...args);
    }
  }
  const robot = new Rival();
  const lifetime = new AbortController();
  const client = await connectRemote({url:runtime.url,source,token,lifetime:{signal:lifetime.signal,onLost:()=>lifetime.abort()}});
  t.after(async () => {lifetime.abort();await client.close();});
  const limited = await connectRemote({url:runtime.url,source,token});
  try {await assert.rejects(limited.subscribe('bunny.state.device.*',()=>{}));} finally {await limited.close();}
  // Race a second writer against the module's final permission check.
  const openEndpoint = client.openEndpoint.bind(client);
  client.openEndpoint = async options => {
    const endpoint = await openEndpoint(options);
    const request = endpoint.request.bind(endpoint);
    endpoint.request = async (family,draft,options) => {
      const result = await request(family,draft,options);
      if (family === 'reachy-usb-verify' && compete) {busy = true;compete = false;}
      return result;
    };
    return endpoint;
  };
  await serveUsb(client,robot,1,[{gesture:'neutral',automatic:false},{gesture:'notice',automatic:false},
    {gesture:'attention',automatic:false},{gesture:'neutral',automatic:false},{gesture:'neutral',automatic:false}],lifetime);
  await waitFor(()=>state?.connection==='available');
  assert.equal(state?.simulated,false);
  assert.equal(robot.effects.length,0);
  const browser = {origin:runtime.url,'bunny-request':'1','content-type':'application/json'};
  const signed = await fetch(new URL('/api/v2/browser/session',runtime.url),{method:'POST',headers:browser,body:'{}'});
  const cookie = signed.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie !== undefined);
  const send = async (family:string, data:object, requestId:string, ordinary=false) => {
    const response = await fetch(new URL('/api/v2/commands/'+family,runtime.url),{
      method:'POST',headers:ordinary?{'content-type':'application/json',authorization:'Bearer ordinary'}:{...browser,cookie},
      body:JSON.stringify({target,requestId,data:{expectedGeneration:state?.generation,expectedConfigurationRevision:1,...data}}),
    });
    return await response.json() as {status?:string;error?:{code:string}};
  };
  assert.equal((await send('reachy-control',{action:'takeover'},'unauthorized',true)).error?.code,'forbidden');
  assert.equal((await send('reachy-usb-work',{},'bypass')).error?.code,'forbidden');
  assert.equal((await send('reachy-control',{action:'takeover'},'take')).status,'accepted');
  await waitFor(()=>state?.takeover===true && state.pending===0);
  await send('reachy-gesture',{gesture:'attention'},'out-of-sequence');
  await waitFor(()=>state?.lastOutcome?.requestId==='out-of-sequence');
  assert.equal(state?.lastOutcome?.result,'failed');
  assert.equal(robot.effects.length,0);
  await send('reachy-gesture',{gesture:'neutral'},'race');
  await waitFor(()=>state?.lastOutcome?.requestId==='race');
  assert.equal(robot.effects.length,0);
  assert.equal(state?.held?.requestId,'race');
  robot.autoComplete=true;
  busy = false;
  await send('reachy-gesture',{gesture:'neutral',recovered:true,heldRequestId:'race'},'clear');
  await waitFor(()=>state?.lastOutcome?.requestId==='clear' && state.held===null);
  await send('reachy-gesture',{gesture:'notice'},'first');
  await waitFor(()=>state?.lastOutcome?.requestId==='first');
  assert.equal(state?.lastOutcome?.result,'succeeded');
  assert.deepEqual(robot.effects.map(effect=>effect.target),[[0,0],[.2,-.2],[0,0]]);
  robot.autoComplete=false;
  await send('reachy-gesture',{gesture:'attention'},'second');
  await waitFor(()=>robot.tasks.size===1);
  await send('reachy-stop',{},'stop');
  await waitFor(()=>state?.pending===0 && robot.tasks.size===0);
  assert.deepEqual(robot.effects.map(effect=>effect.kind),['move','move','move','move','cancel']);
  assert.equal(state?.held?.requestId,'second');
  assert.equal((await send('reachy-gesture',{gesture:'neutral'},'unguarded')).error?.code,'invalid-state');
  assert.equal(robot.effects.length,5);
  await send('reachy-gesture',{gesture:'neutral',recovered:true,heldRequestId:'second'},'recovery');
  await waitFor(()=>robot.tasks.size===1);
  assert.equal((await send('reachy-stop',{},'stop-recovery')).status,'accepted');
  await waitFor(()=>state?.pending===0 && robot.tasks.size===0);
  assert.equal(state?.held?.requestId,'recovery');
  await send('reachy-gesture',{gesture:'neutral',recovered:true,heldRequestId:'recovery'},'lost');
  await waitFor(()=>robot.tasks.size===1);
  lifetime.abort();
  await client.close();
  await waitFor(()=>state?.held?.requestId==='lost' && state.connection!=='available',7000);
  assert.equal(state?.enabled,false);
  assert.equal(state?.takeover,true);
  assert.equal(robot.effects.filter(effect=>effect.kind==='move').length,6);
});
