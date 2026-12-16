import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {AutomationError, createAutomation, DEFAULT_SETTINGS, DEFAULT_INTERRUPT_SET, parseEvent, type AutomationSettings} from '../src/core/automation.js';
import {AutomationStore} from '../src/core/automation-store.js';

const rule = {name:'Turn complete',kind:'event',enabled:true,trigger:{source:'core',kind:'turn-ended'},
  action:{mood:'celebrate',priorityClass:'flourish',durationMs:1000,targets:['lines']}};
const event = {id:'occurrence-1',source:'core',kind:'turn-ended',delivery:'live',agent:'agent-1',task:'turn-1'};
function world(db = new DatabaseSync(':memory:'), uncertain=false,presentation:'status'|'content'='content') {
  const sent: {target:string; moment:unknown}[] = [];
  const store = new AutomationStore(db,()=>{}, {settings:DEFAULT_SETTINGS,interruptSet:[...DEFAULT_INTERRUPT_SET]});
  const automation = createAutomation({store,routed:()=>['lines'],targets:()=>Promise.resolve({presentation,alert:'none',moments:'supported'}),
    clock:()=>1700000000000,monotonic:()=>1700000000000,active:()=>true,
    sender:(target,moment)=>{sent.push({target,moment});return Promise.resolve(uncertain?{kind:'uncertain',momentId:moment.momentId,requestId:'req-one'}:{kind:'receipt',momentId:moment.momentId,requestId:'req-one',status:'accepted'});}});
  return {db,sent,automation};
}

void test('queued trace context is validated, copied per event and excluded from public event and moment data',async()=>{
  const db=new DatabaseSync(':memory:');
  const store=new AutomationStore(db,()=>{}, {settings:DEFAULT_SETTINGS,interruptSet:[...DEFAULT_INTERRUPT_SET]});
  const sent:{moment:unknown;parent:string|undefined}[]=[];
  let release:()=>void=()=>{},reads=0;
  const target={presentation:'content',alert:'none',moments:'supported'} as const;
  const pending=new Promise<typeof target>(resolve=>{release=()=>{resolve(target);};});
  const automation=createAutomation({store,routed:()=>['lines'],targets:()=>++reads===1?pending:Promise.resolve(target),
    clock:()=>1700000000000,monotonic:()=>1700000000000,active:()=>true,sender:(_target,moment,parent)=>{
      sent.push({moment,parent:parent?.traceparent});return Promise.resolve({kind:'receipt',momentId:moment.momentId,status:'accepted',requestId:`req-${sent.length}`});
    }});
  const first={traceparent:'00-0123456789abcdef0123456789abcdef-0123456789abcdef-01'};
  const second={traceparent:'00-123456789abcdef0123456789abcdef0-123456789abcdef0-01'},secondTrace=second.traceparent;
  try {
    automation.create({...rule,action:{...rule.action,priorityClass:'event'}},true);
    assert.equal(automation.submit(event,first).accepted,true);
    assert.equal(automation.submit({...event,id:'queued-two'},second).accepted,true);
    second.traceparent='invalid';
    assert.equal(automation.submit({...event,id:'queued-invalid'},{traceparent:'invalid'}).accepted,true);
    release();await automation.settled();
    assert.deepEqual(sent.map(item=>item.parent),[first.traceparent,secondTrace,undefined]);
    assert.equal(JSON.stringify(sent.map(item=>item.moment)).includes(first.traceparent),false);
    assert.equal(JSON.stringify(automation.log(10)).includes(secondTrace),false);
    assert.equal(parseEvent({...event,traceparent:first.traceparent}),null,'trace metadata does not extend the event contract');
  }finally {release();await automation.close();db.close();}
});

void test('one matching rule dispatches once, keeps acceptance distinct, and restart/replay cannot redispatch',async()=>{
  const w=world();
  try {
    w.automation.create(rule,true);
    assert.deepEqual(w.automation.submit(event),{accepted:true,matched:1});
    await w.automation.settled();
    assert.equal(w.sent.length,1);
    assert.equal(w.automation.log(10)[0]?.receipt?.status,'accepted');
    assert.equal(w.automation.log(10)[0]?.requestId,'req-one');
    await w.automation.close();
    const restarted=world(w.db);
    assert.deepEqual(restarted.automation.submit(event),{accepted:false,reason:'duplicate'});
    assert.deepEqual(restarted.automation.submit({...event,id:'sync-copy',delivery:'replay'}),{accepted:false,reason:'replay'});
    await restarted.automation.settled();assert.equal(restarted.sent.length,0);
    await restarted.automation.close();
  } finally {w.db.close();}
});

void test('policy retains quiet-hours and task budget, and non-owner rules start disabled',async()=>{
  const w=world();
  try {
    assert.equal(w.automation.create(rule,false).enabled,false);
    w.automation.create(rule,true);
    w.automation.replaceSettings({...DEFAULT_SETTINGS,quietHours:{enabled:true,start:'00:00',end:'00:00',timeZone:'UTC'}});
    w.automation.submit(event);await w.automation.settled();
    assert.equal(w.sent.length,0);assert.equal(w.automation.log(10)[0]?.reason,'quiet-hours');
    w.automation.replaceSettings(DEFAULT_SETTINGS);
    w.automation.submit({...event,id:'new-live'});await w.automation.settled();
    w.automation.submit({...event,id:'same-task'});await w.automation.settled();
    assert.equal(w.sent.length,1);assert.equal(w.automation.log(10)[0]?.reason,'agent-task-budget');
    await w.automation.close();
  }finally {w.db.close();}
});

// Ported from apps/hub/tests/automation.test.mjs AC3: preserve the arbitration order and limits.
void test('policy retains no-flourishes precedence, zoned overnight windows, hourly budgets and device spacing',async()=>{
  const db=new DatabaseSync(':memory:'),sent:string[]=[];
  let now=Date.parse('2026-09-29T12:00:00Z'),sequence=0;
  const store=new AutomationStore(db,()=>{}, {settings:DEFAULT_SETTINGS,interruptSet:[...DEFAULT_INTERRUPT_SET]});
  const automation=createAutomation({store,routed:()=>['lines','panel'],active:()=>true,clock:()=>now,monotonic:()=>now,
    targets:()=>Promise.resolve({presentation:'content',alert:'none',moments:'supported'}),sender:(target,moment)=>{
      sent.push(target);return Promise.resolve({kind:'receipt',momentId:moment.momentId,status:'accepted',requestId:`policy-request-${sent.length}`});
    }});
  const settings=(patch:{noFlourishes?:boolean;quietHours?:AutomationSettings['quietHours'];budgets?:Partial<AutomationSettings['budgets']>})=>
    automation.replaceSettings({...DEFAULT_SETTINGS,...patch,budgets:{...DEFAULT_SETTINGS.budgets,...patch.budgets}});
  const submit=async(agent='agent-a',task=`task-${++sequence}`)=>{
    automation.submit({...event,id:`policy-${++sequence}`,agent,task});await automation.settled();
  };
  const reasons=(count:number)=>automation.log(count).map(entry=>`${entry.target}:${entry.outcome}:${entry.reason ?? ''}`).sort();
  const clear=()=>{for(const saved of automation.rules()) automation.remove(saved.id);};
  try {
    automation.create({...rule,action:{...rule.action,targets:['lines','panel']}},true);
    settings({noFlourishes:true,quietHours:{enabled:true,start:'11:00',end:'13:00',timeZone:'UTC'}});
    await submit();assert.deepEqual(reasons(2),['lines:blocked:no-flourishes','panel:blocked:no-flourishes']);assert.equal(sent.length,0);
    settings({quietHours:{enabled:true,start:'11:00',end:'13:00',timeZone:'UTC'}});
    await submit();assert.deepEqual(reasons(2),['lines:blocked:quiet-hours','panel:blocked:quiet-hours']);assert.equal(sent.length,0);
    clear();automation.create({...rule,action:{...rule.action,priorityClass:'event'}},true);
    settings({quietHours:{enabled:true,start:'22:00',end:'12:30',timeZone:'UTC'}});
    await submit();assert.deepEqual(reasons(1),['lines:blocked:quiet-hours']);assert.equal(sent.length,0);
    // This same instant is 21:00 in Tokyo, outside the overnight window.
    settings({quietHours:{enabled:true,start:'22:00',end:'12:30',timeZone:'Asia/Tokyo'}});
    await submit();assert.equal(sent.length,1);
    clear();settings({budgets:{globalHour:3,deviceSpacingMs:0}});automation.create(rule,true);
    await submit('agent-a','task-1');assert.equal(sent.length,2);
    await submit('agent-a','task-1');assert.equal(automation.log(1)[0]?.reason,'agent-task-budget');assert.equal(sent.length,2);
    await submit('agent-a','task-2');assert.equal(sent.length,3);
    await submit('agent-a','task-3');assert.equal(automation.log(1)[0]?.reason,'agent-hourly-budget');assert.equal(sent.length,3);
    await submit('agent-b','task-1');assert.equal(sent.length,4);
    await submit('agent-c','task-1');assert.equal(automation.log(1)[0]?.reason,'global-hourly-budget');assert.equal(sent.length,4);
    now+=60*60*1000+1;clear();settings({budgets:{deviceSpacingMs:300000}});
    automation.create({...rule,action:{...rule.action,targets:['lines','panel']}},true);
    await submit('agent-d');assert.deepEqual(sent.slice(-2),['lines','panel']);assert.equal(sent.length,6);
    now+=60000;await submit('agent-e');assert.deepEqual(reasons(2),['lines:blocked:device-spacing','panel:blocked:device-spacing']);assert.equal(sent.length,6);
  }finally {await automation.close();db.close();}
});

import {InProcessBus, traceFields} from '@jimmie-potts/sdk';
import {CoreHarness} from './fixtures/core-harness.js';
import {createCoreModule,type CoreHandle} from '../src/core/core.js';
import {AutomationPart} from '../src/core/automation-part.js';
import {deviceRecord,deviceState} from './fixtures/device.js';
import {IDENTITY,SESSION_ID,observation,sessionStarted,turnStarted,turnEnded,approvalPrompt,approvalResolved} from './fixtures/agents.js';
import {manualClock,stateDir,flush} from './support.js';
import type {Message} from '@jimmie-potts/event-contracts/v2';
import {sessionEntityId} from '@jimmie-potts/event-contracts/v2/families';
import {join} from 'node:path';

void test('a failed art schedule setup leaves no automation timers behind on retry', async context => {
  const clock = manualClock(), db = new DatabaseSync(':memory:');
  const sdk = new InProcessBus().connect('bunny/core');
  const part = new AutomationPart(clock.scheduler, new AbortController().signal);
  context.after(async () => {await part.close();await sdk.close();db.close();});
  await part.start({sdk, clock, initialAttempt: Promise.resolve(), available: true, received: () => 'new',
    log: {debug: () => {}, info: () => {}, warn: () => {}, error: () => {}},
    transaction: () => Promise.reject(new Error('unexpected transaction')),
    dispatch: () => Promise.reject(new Error('unexpected dispatch')), operation: () => undefined});
  const exec = db.exec.bind(db);
  db.exec = sql => {
    if (sql.includes('CREATE TABLE IF NOT EXISTS automation_art_schedule')) throw Object.assign(new Error('full'), {code: 'ENOSPC'});
    exec(sql);
  };
  assert.throws(() => part.open(db), {code: 'ENOSPC'});
  const leaked = clock.pending();
  db.exec = exec;
  part.open(db);
  assert.equal(leaked, 0, 'failed preparation must leave no live scheduler');
  assert.equal(clock.pending(), 1, 'one recurring power limit check before the schedule tick');
  await part.close();
  assert.equal(clock.pending(), 0, 'one close cancels every timer');
});

void test('owner-qualified device copies sync initially and recover a dropped available state without replay',async context=>{
  const bus=new InProcessBus(),core=bus.connect('bunny/core'),owner=bus.connect('bunny/modules/nanoleaf');
  const foreign=bus.connect('bunny/modules/pixoo');
  const part=new AutomationPart(manualClock().scheduler,new AbortController().signal),db=new DatabaseSync(':memory:'),sent:unknown[]=[];
  let revision=1,syncs=0;
  let release:()=>void=()=>{};
  const initial=new Promise<void>(resolve=>{release=resolve;});
  const record=(at:number,availability:'available'|'unavailable'='available')=>{
    const value=deviceRecord('wall',at,'nanoleaf',availability);
    value.desired.mode={status:'known',value:'free'};
    value.capabilities.moments={supported:true,moods:['celebrate'],maxDurationMs:10000,coversStatus:true};
    return value;
  };
  let latest=record(revision);
  await owner.serveSync(['device'],async()=>{syncs++;await initial;return {revision,states:[deviceState(latest)]};});
  const other=deviceRecord('wall',99999,'pixoo','unavailable');
  await foreign.serveSync(['device'],()=>({revision:other.revision,states:[deviceState(other)]}));
  await part.start({sdk:core,clock:{now:()=>1700000000000},initialAttempt:Promise.resolve(),available:true,received:()=> 'new',
    log:{debug:()=>{},info:()=>{},warn:()=>{},error:()=>{}},transaction:()=>Promise.reject(new Error('unexpected test transaction')),
    dispatch:action=>{assert.ok(action.requestId!==undefined);sent.push(action);return Promise.resolve({requestId:action.requestId,status:'accepted'});},
    operation:()=>undefined});
  const store = new AutomationStore(db, () => {}, {settings: DEFAULT_SETTINGS, interruptSet: [...DEFAULT_INTERRUPT_SET]});
  store.insertRule({id: 'rule-synthetic', name: rule.name, enabled: true, kind: 'event',
    trigger: JSON.stringify(rule.trigger), action: JSON.stringify({...rule.action, priorityClass: 'event', targets: ['wall']}),
    createdAtMs: 1_700_000_000_000, updatedAtMs: 1_700_000_000_000}, 64);
  part.open(db);part.setParticipants([{id:'wall',kind:'nanoleaf'}]);
  context.after(async()=>{release();await part.close();await core.close();await owner.close();await foreign.close();db.close();});

  const fire=async(id:string)=>{
    const message:Message={specversion:'1.0',bunnyprofile:'2.0',id,source:core.source,kind:'occurrence',type:'org.bunny.turn.ended',subject:SESSION_ID,
      time:'2023-11-14T22:13:20.000Z',datacontenttype:'application/json',dataschema:'https://bunny.invalid/events/turn-ended/2.0',
      traceparent:'00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',data:{identity:IDENTITY,session:SESSION_ID,turn:{status:'known',id}}};
    part.committed({revision:1,messages:[message]});part.publishing(message);
    await core.publishMessage(`bunny.event.turn-ended.${SESSION_ID}`,message);await flush();await part.controls.settled();
    return message;
  };
  await fire('before-sync');assert.equal(sent.length,0);
  assert.equal(part.controls.log(1)[0]?.reason,'unavailable','a pending initial snapshot cannot authorize a moment');
  release();await flush();
  assert.equal(syncs,1,'the initial device comes from its named owner without a fresh publication');
  await foreign.publish('bunny.state.device.wall',{kind:'state',...deviceState(other)});await flush();
  const original=await fire('before-gap');assert.equal(sent.length,1);
  // The default bus subscription capacity is 1024. The recovered record is the dropped 1025th message.
  const pending=[];
  for(let i=0;i<1024;i++) {
    latest=record(++revision,'unavailable');pending.push(owner.publish('bunny.state.device.wall',{kind:'state',...deviceState(latest)}));
  }
  latest=record(++revision);pending.push(owner.publish('bunny.state.device.wall',{kind:'state',...deviceState(latest)}));
  await Promise.all(pending);await flush();
  assert.ok(syncs>1,'a gap obtains the latest owner snapshot');
  assert.equal(sent.length,1,'resync alone cannot run an occurrence again');
  await core.publishMessage(`bunny.event.turn-ended.${SESSION_ID}`,original);await flush();await part.controls.settled();
  assert.equal(sent.length,1,'old occurrence republication is inert after device recovery');
  await fire('after-gap');assert.equal(sent.length,2,'the recovered state admits the next live occurrence');
  assert.equal(part.controls.log(10)[0]?.outcome,'receipt');
});

for (const failedAt of ['initial', 'gap'] as const) void test(`device sync recovers after a ${failedAt} refusal with bounded retries and no replay`, async context => {
  const clock=manualClock(1700000000000),bus=new InProcessBus({now:clock.now,scheduler:clock.scheduler});
  const core=bus.connect('bunny/core'),owner=bus.connect('bunny/modules/nanoleaf');
  const part=new AutomationPart(clock.scheduler,new AbortController().signal),db=new DatabaseSync(':memory:'),sent:unknown[]=[];
  let syncs=0,revision=1,refusing=failedAt==='initial';
  const record=()=>{
    const value=deviceRecord('wall',revision,'nanoleaf','available');
    value.desired.mode={status:'known',value:'free'};
    value.capabilities.moments={supported:true,moods:['celebrate'],maxDurationMs:10000,coversStatus:true};
    return value;
  };
  await owner.serveSync(['device'],()=>{
    syncs++;
    return refusing ? {error:{code:'unavailable',retryable:true,detail:'synthetic unavailable snapshot'}} : {revision,states:[deviceState(record())]};
  });
  await part.start({sdk:core,clock:{now:clock.now},initialAttempt:Promise.resolve(),available:true,received:()=> 'new',
    log:{debug:()=>{},info:()=>{},warn:()=>{},error:()=>{}},transaction:()=>Promise.reject(new Error('unexpected test transaction')),
    dispatch:action=>{assert.ok(action.requestId!==undefined);sent.push(action);return Promise.resolve({requestId:action.requestId,status:'accepted'});},
    operation:()=>undefined});
  const store = new AutomationStore(db, () => {}, {settings: DEFAULT_SETTINGS, interruptSet: [...DEFAULT_INTERRUPT_SET]});
  store.insertRule({id: 'rule-synthetic', name: rule.name, enabled: true, kind: 'event',
    trigger: JSON.stringify(rule.trigger), action: JSON.stringify({...rule.action, priorityClass: 'event', targets: ['wall']}),
    createdAtMs: 1_700_000_000_000, updatedAtMs: 1_700_000_000_000}, 64);
  part.open(db);part.setParticipants([{id:'wall',kind:'nanoleaf'}]);
  context.after(async()=>{await part.close();await core.close();await owner.close();db.close();});

  const fire=async(id:string)=>{
    const message:Message={specversion:'1.0',bunnyprofile:'2.0',id,source:core.source,kind:'occurrence',type:'org.bunny.turn.ended',subject:SESSION_ID,
      time:'2023-11-14T22:13:20.000Z',datacontenttype:'application/json',dataschema:'https://bunny.invalid/events/turn-ended/2.0',
      traceparent:'00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',data:{identity:IDENTITY,session:SESSION_ID,turn:{status:'known',id}}};
    part.committed({revision:1,messages:[message]});part.publishing(message);
    await core.publishMessage(`bunny.event.turn-ended.${SESSION_ID}`,message);await flush();await part.controls.settled();return message;
  };
  const overflow=async()=>{
    const pending=[];
    for(let i=0;i<1025;i++){revision++;pending.push(owner.publish('bunny.state.device.wall',{kind:'state',...deviceState(record())}));}
    await Promise.all(pending);await flush();
  };
  await flush();
  if(failedAt==='gap'){refusing=true;await overflow();}
  const failedSyncs=syncs,old=await fire(`blocked-${failedAt}`);
  assert.equal(sent.length,0);assert.equal(part.controls.log(1)[0]?.reason,'unavailable');
  clock.advance(999);await flush();assert.equal(syncs,failedSyncs,'retry waits one second');
  clock.advance(1);await flush();assert.equal(syncs,failedSyncs+1,'failed copy is retried without participant reassignment');
  refusing=false;
  clock.advance(1999);await flush();assert.equal(syncs,failedSyncs+1,'successive refusal doubles the wait');
  clock.advance(1);await flush();assert.equal(syncs,failedSyncs+2);
  assert.equal(sent.length,0,'recovery itself dispatches no occurrence');
  await core.publishMessage(`bunny.event.turn-ended.${SESSION_ID}`,old);await flush();await part.controls.settled();
  assert.equal(sent.length,0,'the blocked old occurrence stays consumed after recovery');
  await fire(`fresh-${failedAt}`);assert.equal(sent.length,1,'a recovered owner admits a fresh live occurrence');
  refusing=true;await overflow();const beforeRemoval=syncs;
  part.setParticipants([]);clock.advance(60000);await flush();assert.equal(syncs,beforeRemoval,'removing the owner cancels its pending retry');
  part.setParticipants([{id:'wall',kind:'nanoleaf'}]);await flush();const beforeClose=syncs;
  await part.close();clock.advance(60000);await flush();assert.equal(syncs,beforeClose,'closing cancels the pending retry');
});

void test('automation controls can be captured before start and follow the current core lifecycle',async context=>{
  const directory=await stateDir(context),core=createCoreModule();
  // Hosts and fixtures copy a module before its start hook runs.
  const hosted={...core},controls=hosted.automation;
  const unavailable=(error:unknown):boolean=>error instanceof AutomationError && error.code==='unavailable' && error.status===503;
  assert.throws(()=>controls.rules(),unavailable);
  assert.throws(()=>controls.create(rule,true),unavailable);
  let harness=new CoreHarness(hosted,{stateDir:directory,bus:new InProcessBus()});
  context.after(()=>harness.stop());
  await harness.start();
  hosted.setModeParticipants([{id:'lines',kind:'nanoleaf'}]);
  const created=await controls.create(rule,true);
  await controls.replaceSettings({...DEFAULT_SETTINGS,noFlourishes:true});
  assert.equal(controls.rule(created.id)?.name,rule.name);
  assert.equal(controls.settings().noFlourishes,true);
  await harness.stop();
  assert.deepEqual(harness.failures,[],'module stop must release the owner even when device sync is pending');
  assert.throws(()=>controls.rules(),unavailable);
  assert.throws(()=>controls.replaceSettings(DEFAULT_SETTINGS),unavailable);
  harness=new CoreHarness(hosted,{stateDir:directory,bus:new InProcessBus()});
  await harness.start();
  hosted.setModeParticipants([{id:'lines',kind:'nanoleaf'}]);
  assert.equal(controls.rule(created.id)?.name,rule.name);
  assert.equal(controls.settings().noFlourishes,true);
  await controls.remove(created.id);
  assert.deepEqual(controls.rules(),[]);
});

void test('actual core commit and bus intake dispatch once; old publication, sync and restart remain inert',async context=>{
  const clock=manualClock(),directory=await stateDir(context),bus=new InProcessBus({now:clock.now});
  const nano=bus.connect('bunny/modules/nanoleaf'),hook=bus.connect('bunny/parts/hook'),watch=bus.connect('bunny/test/watch');
  const moments:Message[]=[];const occurrences:Message[]=[];
  await nano.respond('bunny.cmd.moment-play.wall',command=>{moments.push(command);return {status:'accepted'};});
  await watch.subscribe('bunny.event.turn-ended.*',message=>{occurrences.push(message);});
  let handle:CoreHandle|undefined;
  let core=createCoreModule({parts:[{start:value=>{handle=value;return Promise.resolve();}}]});
  let refuseOccurrence=false;
  const initialCore=core;
  let harness=new CoreHarness({manifest:core.manifest,stop:()=>initialCore.stop(),start:context=>initialCore.start({...context,sdk:{...context.sdk,
    publishMessage:async(key,message)=>{if(refuseOccurrence && message.type==='org.bunny.turn.ended') {refuseOccurrence=false;throw new Error('synthetic publish refusal');}return context.sdk.publishMessage(key,message);}}})},
    {bus,stateDir:directory,clock:{now:clock.now}});
  context.after(async()=>{await harness.stop();await hook.close();await nano.close();await watch.close();});
  const device=deviceRecord('wall',1,'nanoleaf','available');
  device.desired.mode={status:'known',value:'work'};
  device.capabilities.moments={supported:true,moods:['celebrate','setback','reminder'],maxDurationMs:10000,coversStatus:true};
  await nano.serveSync(['device'],()=>({revision:device.revision,states:[deviceState(device)]}));
  await harness.start();core.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);
  await nano.publish('bunny.state.device.wall',{kind:'state',...deviceState(device)});await flush();
  await core.automation.replaceInterruptSet({kinds:['turn-ended']});
  await core.automation.create({...rule,action:{...rule.action,priorityClass:'event',targets:['wall']}},true);
  for(const event of [sessionStarted,turnStarted,approvalPrompt('approval-925'),turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now());await hook.publish(key,draft);await flush();
  }
  await core.automation.settled();
  assert.equal(core.automation.log(1)[0]?.reason,'alert','a matching live turn end is blocked by the active Work approval');
  assert.equal(moments.length,0,'a blocked matching occurrence admits no moment command');
  clock.advance(10);const resolved=observation(approvalResolved('approval-925'),clock.now());await hook.publish(resolved.key,resolved.draft);await flush();
  for(const event of [turnStarted,turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now(),{turn:'turn-2'});await hook.publish(key,draft);await flush();
  }
  await core.automation.settled();await flush();
  assert.equal(moments.length,1);
  assert.equal(core.automation.log(10)[0]?.operation?.status,'accepted');
  const occurrence=occurrences.at(-1);assert.ok(occurrence);assert.ok(handle);
  const dispatched=moments[0];assert.ok(dispatched);
  assert.equal(traceFields(dispatched)?.traceId,traceFields(occurrence)?.traceId,'the dispatched moment continues its live occurrence trace');
  await handle.sdk.publishMessage(`bunny.event.turn-ended.${occurrence.subject}`,occurrence);await flush();
  const synced=await watch.sync(['session'],()=>{}, {owner:harness.source,timeoutMs:1000});
  if(synced.status==='synced') await synced.copy.close();
  await core.automation.settled();assert.equal(moments.length,1);
  await core.automation.replaceSettings({...DEFAULT_SETTINGS,budgets:{...DEFAULT_SETTINGS.budgets,deviceSpacingMs:0}});
  for(const event of [turnStarted,turnEnded]) {
    clock.advance(10);refuseOccurrence=event.kind==='turn-ended';const {key,draft}=observation(event,clock.now(),{turn:'turn-3'});await hook.publish(key,draft);await flush();
  }
  assert.equal(moments.length,1,'the refused live publication launched nothing');
  clock.advance(10);const fresh=observation(turnStarted,clock.now(),{turn:'turn-4'});await hook.publish(fresh.key,fresh.draft);await flush();
  await core.automation.settled();assert.equal(moments.length,1,'deferred republication cannot acquire live eligibility');
  await harness.stop();
  core=createCoreModule();harness=new CoreHarness(core,{bus,stateDir:directory,clock:{now:clock.now}});
  await harness.start();core.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);await flush();await core.automation.settled();
  assert.equal(moments.length,1);
});


void test('the one-time session reset at the cutover publishes no occurrence, evaluates no rule and dispatches no moment (#1865)',async context=>{
  const clock=manualClock(),directory=await stateDir(context),bus=new InProcessBus({now:clock.now});
  const nano=bus.connect('bunny/modules/nanoleaf'),hook=bus.connect('bunny/parts/hook'),watch=bus.connect('bunny/test/watch');
  const moments:Message[]=[];const occurrences:Message[]=[];
  await nano.respond('bunny.cmd.moment-play.wall',command=>{moments.push(command);return {status:'accepted'};});
  for(const family of ['attention-raised','attention-cleared','turn-ended','session-ended']) await watch.subscribe(`bunny.event.${family}.*`,message=>{occurrences.push(message);});
  const device=deviceRecord('wall',1,'nanoleaf','available');
  device.desired.mode={status:'known',value:'work'};
  device.capabilities.moments={supported:true,moods:['celebrate','setback','reminder'],maxDurationMs:10000,coversStatus:true};
  await nano.serveSync(['device'],()=>({revision:device.revision,states:[deviceState(device)]}));
  // The first core's live occurrences cannot be published, so they are still pending in its outbox at the upgrade.
  let refuse=true;
  const first=createCoreModule();
  let harness=new CoreHarness({manifest:first.manifest,stop:()=>first.stop(),start:context=>first.start({...context,sdk:{...context.sdk,
    publishMessage:async(key,message)=>{if(refuse&&message.kind==='occurrence') throw new Error('synthetic publish refusal');return context.sdk.publishMessage(key,message);}}})},
    {bus,stateDir:directory,clock:{now:clock.now}});
  context.after(async()=>{await harness.stop();await hook.close();await nano.close();await watch.close();});
  await harness.start();first.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);
  await nano.publish('bunny.state.device.wall',{kind:'state',...deviceState(device)});await flush();
  await first.automation.replaceInterruptSet({kinds:['turn-ended','attention-raised','attention-cleared','session-ended']});
  for(const kind of ['turn-ended','attention-raised','attention-cleared','session-ended'] as const)
    await first.automation.create({...rule,name:kind,trigger:{source:'core',kind},action:{...rule.action,priorityClass:'event',targets:['wall']}},true);
  for(const event of [sessionStarted,turnStarted,approvalPrompt('approval-1865'),approvalResolved('approval-1865'),turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now());await hook.publish(key,draft);await flush();
  }
  await first.automation.settled();
  const logged=first.automation.log(50).length;
  assert.equal(moments.length,0,'the refused live publications launched nothing');
  assert.equal(occurrences.length,0);
  await harness.stop();
  // The store as the release before #1865 group 7 left it: the old agent-state state row is still there.
  const db=new DatabaseSync(join(directory,'core.sqlite'));
  assert.ok((db.prepare('SELECT COUNT(*) AS count FROM bunny_outbox').get() as {count:number}).count>0,'occurrences are pending at the upgrade');
  db.exec('CREATE TABLE state (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, payload TEXT NOT NULL); INSERT INTO state VALUES (1, 9, \'{}\')');
  db.close();
  refuse=false;
  const core=createCoreModule();
  harness=new CoreHarness(core,{bus,stateDir:directory,clock:{now:clock.now}});
  await harness.start();core.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);await flush();
  await core.automation.settled();await flush();
  assert.deepEqual(occurrences,[],'the reset published no occurrence and the deleted publications never went out');
  assert.equal(moments.length,0,'no moment was dispatched');
  assert.equal(core.automation.log(50).length,logged,'no rule was evaluated');
  const synced=await watch.sync(['session'],()=>{}, {owner:harness.source,timeoutMs:1000});
  assert.equal(synced.status,'synced');
  if(synced.status==='synced'){assert.deepEqual(synced.copy.states(),[],'the next sync serves no session');await synced.copy.close();}
  // The rules still hold: the next live turn end launches its moment.
  await core.automation.replaceSettings({...DEFAULT_SETTINGS,budgets:{...DEFAULT_SETTINGS.budgets,deviceSpacingMs:0}});
  for(const event of [turnStarted,turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now(),{turn:'turn-2'});await hook.publish(key,draft);await flush();
  }
  await core.automation.settled();await flush();
  assert.equal(moments.length,1);
});

void test('the restart\'s work marking publishes no occurrence, evaluates no rule and dispatches no moment (#1865 step 8)',async context=>{
  const clock=manualClock(),directory=await stateDir(context),bus=new InProcessBus({now:clock.now});
  const nano=bus.connect('bunny/modules/nanoleaf'),hook=bus.connect('bunny/parts/hook'),watch=bus.connect('bunny/test/watch');
  const moments:Message[]=[];const occurrences:Message[]=[];
  await nano.respond('bunny.cmd.moment-play.wall',command=>{moments.push(command);return {status:'accepted'};});
  for(const family of ['attention-raised','attention-cleared','turn-ended','session-ended']) await watch.subscribe(`bunny.event.${family}.*`,message=>{occurrences.push(message);});
  const device=deviceRecord('wall',1,'nanoleaf','available');
  device.desired.mode={status:'known',value:'work'};
  device.capabilities.moments={supported:true,moods:['celebrate','setback','reminder'],maxDurationMs:10000,coversStatus:true};
  await nano.serveSync(['device'],()=>({revision:device.revision,states:[deviceState(device)]}));
  const first=createCoreModule();
  let harness=new CoreHarness(first,{bus,stateDir:directory,clock:{now:clock.now}});
  context.after(async()=>{await harness.stop();await hook.close();await nano.close();await watch.close();});
  await harness.start();first.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);
  await nano.publish('bunny.state.device.wall',{kind:'state',...deviceState(device)});await flush();
  for(const kind of ['turn-ended','attention-raised','attention-cleared','session-ended'] as const)
    await first.automation.create({...rule,name:kind,trigger:{source:'core',kind},action:{...rule.action,priorityClass:'event',targets:['wall']}},true);
  // A running session with a question, a finished session and a running one.
  const other={...IDENTITY,sessionId:'session-sim-2'},third={...IDENTITY,sessionId:'session-sim-3'};
  const steps:[typeof turnStarted,Parameters<typeof observation>[2]][]=[[turnStarted,{}],[{kind:'question-continuing',attention:{status:'known',id:'q1'}},{}],
    [turnStarted,{identity:other}],[turnEnded,{identity:other}],[turnStarted,{identity:third}]];
  for(const [event,options] of steps) {clock.advance(10);const {key,draft}=observation(event,clock.now(),options);await hook.publish(key,draft);await flush();}
  await first.automation.settled();await flush();
  const before={moments:moments.length,occurrences:occurrences.length,logged:first.automation.log(50).length};
  assert.ok(before.occurrences>0);
  await harness.stop();
  clock.advance(10_000);
  const states:Message[]=[];
  await watch.subscribe('bunny.state.session.*',message=>{states.push(message);});
  const core=createCoreModule();
  harness=new CoreHarness(core,{bus,stateDir:directory,clock:{now:clock.now}});
  await harness.start();core.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);await flush();
  await core.automation.settled();await flush();
  assert.deepEqual(states.map(message=>[message.subject,(message.data as {work:{reasons:string[]}}).work.reasons.includes('restart')]),
    [[SESSION_ID,true],[sessionEntityId(third),true]],'only the running sessions are published again, unconfirmed');
  assert.equal(occurrences.length,before.occurrences,'the marking published no occurrence');
  assert.equal(moments.length,before.moments,'no moment was dispatched');
  assert.equal(core.automation.log(50).length,before.logged,'no rule was evaluated');
});

void test('after a restart a finished session that still holds an approval keeps the Work alert, so a live turn end plays no moment (#1865 step 8)',async context=>{
  const clock=manualClock(),directory=await stateDir(context),bus=new InProcessBus({now:clock.now});
  const nano=bus.connect('bunny/modules/nanoleaf'),hook=bus.connect('bunny/parts/hook');
  const moments:Message[]=[];
  await nano.respond('bunny.cmd.moment-play.wall',command=>{moments.push(command);return {status:'accepted'};});
  const device=deviceRecord('wall',1,'nanoleaf','available');
  device.desired.mode={status:'known',value:'work'};
  device.capabilities.moments={supported:true,moods:['celebrate','setback','reminder'],maxDurationMs:10000,coversStatus:true};
  await nano.serveSync(['device'],()=>({revision:device.revision,states:[deviceState(device)]}));
  const first=createCoreModule();
  let harness=new CoreHarness(first,{bus,stateDir:directory,clock:{now:clock.now}});
  context.after(async()=>{await harness.stop();await hook.close();await nano.close();});
  await harness.start();first.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);
  await nano.publish('bunny.state.device.wall',{kind:'state',...deviceState(device)});await flush();
  await first.automation.replaceInterruptSet({kinds:['turn-ended']});
  await first.automation.replaceSettings({...DEFAULT_SETTINGS,budgets:{...DEFAULT_SETTINGS.budgets,deviceSpacingMs:0}});
  await first.automation.create({...rule,action:{...rule.action,priorityClass:'event',targets:['wall']}},true);
  // A turn that ends with its approval still open: the session is finished, not running, and still needs the owner.
  for(const event of [turnStarted,approvalPrompt('approval-1865'),turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now());await hook.publish(key,draft);await flush();
  }
  await first.automation.settled();await flush();
  const before=moments.length;
  await harness.stop();
  clock.advance(10_000);
  const core=createCoreModule();
  harness=new CoreHarness(core,{bus,stateDir:directory,clock:{now:clock.now}});
  await harness.start();core.setModeParticipants([{id:'wall',kind:'nanoleaf'}]);
  await nano.publish('bunny.state.device.wall',{kind:'state',...deviceState(device)});await flush();
  // Another session's live turn end matches the rule; the open approval must still hold the Work alert.
  const other={...IDENTITY,sessionId:'session-sim-2'};
  for(const event of [turnStarted,turnEnded]) {
    clock.advance(10);const {key,draft}=observation(event,clock.now(),{identity:other,turn:'turn-9'});await hook.publish(key,draft);await flush();
  }
  await core.automation.settled();await flush();
  assert.equal(moments.length,before,'no moment plays while the approval is open');
  assert.equal(core.automation.log(1)[0]?.reason,'alert');
});

void test('uncertain dispatch keeps its operation link and is never retried',async()=>{
  const w=world(new DatabaseSync(':memory:'),true);
  try {
    w.automation.create(rule,true);w.automation.submit(event);await w.automation.settled();
    const entry=w.automation.log(10)[0];assert.equal(entry?.outcome,'uncertain');assert.equal(entry?.requestId,'req-one');
    assert.equal(entry?.receipt,undefined);assert.equal(w.sent.length,1);
    assert.deepEqual(w.automation.submit(event),{accepted:false,reason:'duplicate'});await w.automation.settled();assert.equal(w.sent.length,1);
    await w.automation.close();
  }finally {w.db.close();}
});


void test('Work dispatch requires an owner-approved interrupt kind',async()=>{
  const w=world(new DatabaseSync(':memory:'),false,'status');
  try {
    w.automation.create({...rule,action:{...rule.action,priorityClass:'event'}},true);
    w.automation.submit(event);await w.automation.settled();assert.equal(w.sent.length,0);
    assert.equal(w.automation.log(10)[0]?.reason,'interrupt-set');
    w.automation.replaceInterruptSet({kinds:['turn-ended']});
    w.automation.submit({...event,id:'approved-live'});await w.automation.settled();assert.equal(w.sent.length,1);
    await w.automation.close();
  }finally {w.db.close();}
});

void test('event rules can reopen beside saved shared power schedules without interpreting them as moments',async()=>{
  const w=world();
  try {
    const created=w.automation.create(rule,true);
    const store=new AutomationStore(w.db,()=>{}, {settings:DEFAULT_SETTINGS,interruptSet:[...DEFAULT_INTERRUPT_SET]});
    store.insertRule({id:'power-test',name:'Desk light',enabled:false,kind:'routine',
      trigger:JSON.stringify({schema:'power-window/1.0',days:[1,2,3,4,5],onTime:'17:00',offTime:'20:00'}),
      action:JSON.stringify({target:'lamp-a',definitionId:'test-definition'}),createdAtMs:1,updatedAtMs:1},64);
    await w.automation.close();
    const reopened=world(w.db);
    try {assert.deepEqual(reopened.automation.rules().map(saved=>saved.id),[created.id]);}
    finally {await reopened.automation.close();}
  }finally {w.db.close();}
});

void test('a restriction saved while target reads wait denies the final ordinary handoff',async()=>{
  const db=new DatabaseSync(':memory:');const store=new AutomationStore(db,()=>{},{settings:DEFAULT_SETTINGS,interruptSet:[...DEFAULT_INTERRUPT_SET]});
  const target={presentation:'content',alert:'none',moments:'supported'} as const;
  let release:()=>void=()=>{};const waiting=new Promise<typeof target>(resolve=>{release=()=>{resolve(target);};});
  let writes=0;const automation=createAutomation({store,routed:()=>['lines'],targets:()=>waiting,clock:()=>1700000000000,monotonic:()=>1700000000000,active:()=>true,
    sender:(_target,moment)=>{writes++;return Promise.resolve({kind:'receipt',momentId:moment.momentId,requestId:'restriction-race',status:'accepted'});}});
  try {automation.create(rule,true);automation.submit(event);automation.replaceSettings({...DEFAULT_SETTINGS,noFlourishes:true});release();await automation.settled();assert.equal(writes,0);}
  finally {release();await automation.close();db.close();}
});
