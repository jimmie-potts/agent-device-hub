import assert from 'node:assert/strict';
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {ApartmentZonesRecord, NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {apartmentFloorId} from '../src/apartment-model.js';
import {createCoreModule} from '../src/core/core.js';
import type {Action} from '../src/core/tracker.js';
import {contextOf,edgeConfig,fixture,it,run,stateDir} from './support.js';
import {syntheticApartment} from './fixtures/apartment.js';

const zones: NamedFloorZone[] = Array.from({length:5},(_,i)=>({
  id:'zone-'+i, roomId:'studio', name:'Seat '+i, start:[.5*i,.5], end:[.5*i+.4,1],
}));
zones.push({id:'far',name:'Far end',roomId:'reading',start:[4.1,1],end:[5,2]});
const originalFloor=await apartmentFloorId(syntheticApartment());
const action=(requestId:string,expectedRevision:number,items=zones,planId='sample-plan',floorId=originalFloor):Action=>({
  key:'bunny.cmd.apartment-zones-set.apartment',requestedBy:'bunny/parts/operator',requestId,
  draft:{type:'org.bunny.apartment-zones.set.requested',subject:'apartment',
    dataschema:'https://bunny.invalid/events/apartment-zones-set/'+(items.some(item=>item.preferredSensorId!==undefined)?'2.1':'2.0'),data:{planId,floorId,expectedRevision,zones:items}},
});

it('private zones require a current plan, operator and revision across clients and restarts',async context=>{
  const reader={id:'external',source:'bunny/parts/external',token:'synthetic-zone-controller',scopes:['read','control'] as const};
  const dir=await stateDir(context),files=await edgeConfig(context,[reader]);
  const folder=join(dir,'modules/core/apartment'), model=syntheticApartment();
  await mkdir(folder,{recursive:true,mode:0o700});
  const publish=async()=>writeFile(join(folder,'active.json'),JSON.stringify(model),{mode:0o600});
  await publish();
  const start=async(id:string)=>{
    const core=createCoreModule(), watcher=fixture(id);
    const {runtime}=await run(context,{modules:[core,watcher],configFile:files.config,stateDir:dir,edge:{schemas:{}}});
    const snapshot=async()=>{
      const result=await contextOf(watcher).sdk.sync<ApartmentZonesRecord>(['apartment-zones'],()=>{},{timeoutMs:2000,owner:'bunny/core'});
      if(result.status!=='synced') throw new Error('zone sync refused');
      const current=result.copy.states()[0]?.data;await result.copy.close();return current;
    };
    const read=async()=>{const record=await snapshot();assert.ok(record);return record;};
    return {runtime,read,snapshot,core};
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
  const response=await fetch(first.runtime.url+'/api/v2/commands/apartment-zones-set',{
    method:'POST',headers:{authorization:'Bearer '+reader.token,'content-type':'application/json','bunny-request':'1'},
    body:JSON.stringify({target:'apartment',requestId:'external-clear',data:action('external-clear',stored.revision,[]).draft.data}),
  });
  assert.equal(response.status,403,await response.text());
  assert.deepEqual(await first.read(),stored);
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
  const planPath=join(folder,'active.json');
  await rename(planPath,planPath+'.offline');
  const recovering=await start('zones-recovering');
  assert.equal(await recovering.snapshot(),undefined);
  await rename(planPath+'.offline',planPath);
  assert.deepEqual(await recovering.read(),stored);
  await recovering.runtime.stop();
  const reading=model.rooms.find(room=>room.id==='reading');assert.ok(reading);
  const previous=reading.footprint;
  reading.footprint=[[5.5,0],[7,0],[7,3],[5.5,3]];
  await publish();
  const changed=await start('zones-rescanned');
  const clean=await changed.read();
  assert.deepEqual(clean.zones,[]);
  assert.notEqual(clean.floorId,stored.floorId);
  const replace=changed.core.operatorActions.dispatch.bind(changed.core.operatorActions);
  assert.ok('error' in await replace(action('original-floor',0,[])));
  const valid=zones.filter(zone=>zone.roomId==='studio');
  assert.equal('error' in await replace(action('new-floor',0,valid,clean.planId,clean.floorId)),false);
  assert.deepEqual((await changed.read()).zones,valid);
  const withSource=valid.map(zone=>({...zone,preferredSensorId:'sensor-a'}));
  const update=async (id:string,items:NamedFloorZone[])=>{
    assert.equal('error' in await replace(action(id,(await changed.read()).revision,items,clean.planId,clean.floorId)),false);
    return (await changed.read()).zones;
  };
  assert.deepEqual(await update('prefer',withSource),withSource);
  assert.deepEqual(await update('legacy',valid),withSource);
  assert.deepEqual(await update('clear',valid.map(zone=>({...zone,preferredSensorId:null}))),valid);
  await changed.runtime.stop();
  reading.footprint=previous;await publish();
  assert.deepEqual(await (await start('zones-resumed')).read(),stored);
});
