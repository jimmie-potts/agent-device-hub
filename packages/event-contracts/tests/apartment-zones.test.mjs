import assert from 'node:assert/strict';
import test from 'node:test';
import {MessageValidator} from '../dist/v2/index.js';
import {registerCoreFamilies} from '../dist/v2/families.js';

const validator = new MessageValidator();
registerCoreFamilies(validator);
const zone = {id:'window', name:'By the window', roomId:'studio', start:[1,1], end:[2,2]};
const envelope = (command, zones = [zone]) => ({
  specversion:'1.0', bunnyprofile:'2.0', id:'zones-test', source:'bunny/core', subject:'apartment',
  type:command ? 'org.bunny.apartment-zones.set.requested' : 'org.bunny.apartment-zones.updated',
  time:'2026-10-17T12:00:00.000Z', kind:command ? 'command' : 'state', datacontenttype:'application/json',
  dataschema:'https://bunny.invalid/events/apartment-zones'+(command?'-set':'')+'/2.0',
  traceparent:'00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
  ...(command ? {expiresat:'2026-10-17T12:00:10.000Z'} : {}),
  data:{planId:'sample-plan',floorId:'a'.repeat(64),zones,...(command?{requestId:'zones-test',expectedRevision:0}:{id:'apartment',revision:1})},
});

test('named zones have bounded, unambiguous state and commands', () => {
  for (const command of [false,true]) {
    const valid = envelope(command);
    assert.deepEqual(validator.validate(valid).ok,true);
    for (const bad of [
      [zone,{...zone,name:'Elsewhere'}], [zone,{...zone,id:'other',name:'BY THE WINDOW'}],
      [{...zone,name:' '}], [{...zone,name:'a'.repeat(49)}], [{...zone,name:'Bad\nname'}],
      [{...zone,start:[2,1]}], [{...zone,end:[1,2]}], [{...zone,end:[3,101]}], [{...zone,device:'lamp'}],
      Array.from({length:33},(_,n)=>({...zone,id:'a'+n,name:'Area '+n})),
    ]) assert.equal(validator.validate(envelope(command,bad)).ok,false);
    assert.equal(validator.validate({...valid,subject:'other'}).ok,false);
  }
  assert.equal(validator.validate({...envelope(false),source:'bunny/modules/test'}).ok,false);
  assert.equal(validator.validate({...envelope(true),data:{...envelope(true).data,floorId:'short'}}).ok,false);
  const stale=envelope(true);delete stale.data.expectedRevision;
  assert.equal(validator.validate(stale).ok,false);
});

test('2.1 carries an optional preferred sensor without widening 2.0',()=>{
  for(const command of [false,true]){
    for(const preferredSensorId of ['sensor-a',null,'','invalid id',false,'x'.repeat(129)]){
      const original=envelope(command,[{...zone,preferredSensorId}]);
      assert.equal(validator.validate(original).ok,false);
      const updated={...original,dataschema:original.dataschema.replace('/2.0','/2.1')};
      assert.equal(validator.validate(updated).ok,preferredSensorId==='sensor-a'||preferredSensorId===null);
    }
  }
});
