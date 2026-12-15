import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {createCoreModule} from '../src/core/core.js';
import type {Action} from '../src/core/tracker.js';
import {contextOf,edgeConfig,fixture,it,run,stateDir} from './support.js';
import {syntheticApartment} from './fixtures/apartment.js';

const zones: NamedFloorZone[] = Array.from({length:5},(_,i)=>({
  id:'zone-'+i, roomId:'studio', name:'Seat '+i, start:[.5*i,.5], end:[.5*i+.4,1],
}));
const action=(requestId:string,expectedRevision:number,items=zones,planId='sample-plan'):Action=>({
  key:'bunny.cmd.apartment-zones-set.apartment',requestedBy:'bunny/parts/operator',requestId,
  draft:{type:'org.bunny.apartment-zones.set.requested',subject:'apartment',
    dataschema:'https://bunny.invalid/events/apartment-zones-set/2.0',data:{planId,expectedRevision,zones:items}},
});

it('private zones require a current plan, operator and revision across clients and restarts',async context=>{
  const dir=await stateDir(context),files=await edgeConfig(context,[]);
  const folder=join(dir,'modules/core/apartment'), model=syntheticApartment();
  await mkdir(folder,{recursive:true,mode:0o700});
  const publish=async()=>writeFile(join(folder,'active.json'),JSON.stringify(model),{mode:0o600});
  await publish();
  const start=async(id:string)=>{
    const core=createCoreModule(), watcher=fixture(id);
    const {runtime}=await run(context,{modules:[core,watcher],configFile:files.config,stateDir:dir});
    const read=async()=>{
      const result=await contextOf(watcher).sdk.sync<ApartmentZonesRecord>(['apartment-zones'],()=>{},{timeoutMs:2000,owner:'bunny/core'});
      if(result.status!=='synced') throw new Error('zone sync refused');
      const current=result.copy.states()[0]?.data;await result.copy.close();assert.ok(current);return current;
    };
    return {runtime,read,core};
  };
  const first=await start('zone-viewer');
  const initial=await first.read();
  assert.deepEqual(initial.zones,[]);
  const denied=await first.core.actions.dispatch(action('plain-zone',0));
  assert.ok('error' in denied);assert.equal(denied.error.code,'forbidden');
  const send=first.core.operatorActions.dispatch.bind(first.core.operatorActions);
  const invalid=await send(action('outside',initial.revision,zones.map(z=>({...z,end:[7,7]}))));
  assert.ok('error' in invalid);assert.deepEqual(await first.read(),initial);
  const save=action('save-zones',initial.revision);
  assert.equal('error' in await send(save),false);
  const stored=await first.read();assert.deepEqual(stored.zones,zones);assert.ok(stored.revision>initial.revision);
  const stale=await send(action('racing',initial.revision,[]));
  assert.ok('error' in stale);assert.equal(stale.error.code,'revision-conflict');
  assert.equal('error' in await send(save),false);
  assert.deepEqual(await first.read(),stored);
  await first.runtime.stop();
  const second=await start('zones-reloaded');assert.deepEqual(await second.read(),stored);await second.runtime.stop();
  model.calibration.planId='another-plan';await publish();
  const third=await start('zones-changed');const blank=await third.read();
  assert.equal(blank.planId,'another-plan');assert.deepEqual(blank.zones,[]);
  assert.ok('error' in await third.core.operatorActions.dispatch(action('wrong-plan',blank.revision)));
  assert.deepEqual(await third.read(),blank);
  await third.runtime.stop();model.calibration.planId='sample-plan';await publish();
  assert.deepEqual(await (await start('zones-resumed')).read(),stored);
});
