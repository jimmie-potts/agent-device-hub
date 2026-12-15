import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {syntheticApartmentArtwork} from '../../dist/tests/fixtures/apartment.js';
import {furnishedFixture} from './apartment-fixture.ts';
import {sharedZones,replaceZone,sameZones,zoneTracking,zoneNameError} from '../src/apartment-zones.ts';

const model=furnishedFixture(syntheticApartmentArtwork().image);
const zones:NamedFloorZone[]=Array.from({length:5},(_,i)=>({
  roomId:'studio',id:'spot-'+i,name:'Spot '+i,start:[i*.6,.5],end:[i*.6+.4,1],
}));
const first=zones[0];assert.ok(first);
const record={id:'apartment' as const,revision:6,planId:model.calibration.planId,zones};
const copy={owner:'bunny/core',family:'apartment-zones' as const,synced:true,records:[record]};

void test('floor overlays only trust a current, complete copy for this plan',()=>{
  assert.equal(sharedZones(model,[copy],true),record);
  assert.equal(sharedZones(model,[copy],false),undefined);
  assert.equal(sharedZones(model,[{...copy,synced:false}],true),undefined);
  assert.equal(sharedZones(model,[],true),undefined);
  assert.equal(sharedZones(model,[{...copy,records:[{...record,planId:'old'}]}],true),undefined);
  assert.equal(sharedZones(model,[{...copy,records:[{...record,zones:[...zones,{...first,roomId:'reading'}]}]}],true),undefined);
  assert.equal(zoneTracking(first,[],[]),'unavailable');
});

void test('one named zone can change while all other IDs and shapes stay intact',()=>{
  assert.notEqual(zoneNameError(zones,'extra',' Ｓpot 0 '),'');
  assert.notEqual(zoneNameError(zones,'extra',' '),'');
  assert.equal(zoneNameError(zones,first.id,'spot 0'),'');
  const edited=replaceZone(zones,first.id,{...first,name:'Table',end:[.3,.9]});
  assert.deepEqual(edited.slice(1),zones.slice(1));
  assert.equal(sameZones(edited,zones),false);
  assert.ok(sameZones(edited,structuredClone(edited)));
  const cleared=replaceZone(edited,first.id,undefined);
  assert.deepEqual(cleared,zones.slice(1));
  assert.deepEqual(replaceZone(cleared,first.id,first),[...cleared,first]);
  assert.equal(first.name,'Spot 0');
});
