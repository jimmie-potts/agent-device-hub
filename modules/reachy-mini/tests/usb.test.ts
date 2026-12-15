import assert from 'node:assert/strict';
import {test} from 'node:test';
import {configureReachy} from '../src/configuration.js';
import {REACHY_SIMULATED_SECTION} from '../src/registration.js';

const physical = {id: 'mini-lite-usb', backend: 'mac-usb', configurationRevision: 1, ownership: 'exclusive'};
void test('USB selection has a separate identity and no endpoint or name can redirect it', () => {
  assert.deepEqual(configureReachy(physical), {config: physical, devices: ['mini-lite-usb']});
  for (const patch of [{id:'reachy-sim'}, {endpoint:REACHY_SIMULATED_SECTION.endpoint}, {name:'Basil'}, {ownership:'shared'}]) {
    assert.ok('error' in configureReachy({...physical, ...patch}));
  }
  assert.ok('error' in configureReachy({...REACHY_SIMULATED_SECTION, id:physical.id}));
});

import {parseUsb, liteReady, sampleTime} from '../src/mac-usb.js';

const device = (name:string, vendor:number, product:number, id:string) =>
  '    +-o ' + name + '@01  <class IOUSBHostDevice, id 0x' + id + ', registered>\n' +
  '      "idVendor" = ' + vendor + '\n      "idProduct" = ' + product + '\n      "USB Serial Number" = "synthetic-' + id + '"\n';
const serial = device('USB Single Serial',6790,21971,'a');
const tree = '  +-o Hub@01\n' + serial + device('Reachy Mini Audio',14587,4097,'b') + device('Reachy Mini Camera',14587,4098,'c');
const port = serial + '  "IOCalloutDevice" = "/dev/cu.usbmodem123"\n';
void test('USB identity needs the unique serial adapter and direct Mini siblings mapped to its serial port', () => {
  const identity = parseUsb(tree,port);
  assert.match(identity.digest,/^[a-f0-9]{64}$/);
  assert.equal(identity.port,'/dev/cu.usbmodem123');
  for (const other of [tree+serial, tree.replace('4098','4096'), tree.replace(serial,serial+'  +-o Other@02\n'),tree.replace('synthetic-a','')])
    assert.throws(() => parseUsb(other,port));
  assert.throws(() => parseUsb(tree,port.replace('0xa','0xb')));
});
void test('replayed, absent, future and stale vendor timestamps cannot refresh a USB pose', () => {
  const sample = {timestamp:new Date(123456).toISOString()};
  assert.equal(sampleTime(sample,123450,123500),123456);
  assert.throws(()=>sampleTime(sample,123456,123500));
  assert.throws(()=>sampleTime(sample,123450,123455));
  assert.throws(()=>sampleTime(sample,123450,123956));
  assert.throws(()=>sampleTime({},123450,123500));
});
void test('a live USB daemon still refuses capture, a stale backend, simulation or another writer', () => {
  const backend = {ready:true, motor_control_mode:'enabled', last_alive:100, error:null};
  const status = {state:'running',version:'1.16.0',simulation_enabled:false,mockup_sim_enabled:false,no_media:true,wireless_version:false,error:null,backend_status:backend};
  assert.equal(liteReady(status,{state:'free'},[],100100),true);
  for (const change of [{simulation_enabled:true},{mockup_sim_enabled:true},{no_media:false},{version:'1.14.0.dev0'},{wireless_version:true},
      {backend_status:{...backend,ready:false}},{backend_status:{...backend,last_alive:99}},{backend_status:null}])
    assert.equal(liteReady({...status,...change},{state:'free'},[],100100),false);
  assert.equal(liteReady(status,{state:'busy'},[],100100),false);
  assert.equal(liteReady(status,{state:'free'},[{uuid:'other'}],100100),false);
});


import {parsePilot} from '../src/mac-pilot.js';

void test('a private pilot names a one-shot ordered sequence and expires without resumption', () => {
  const pilot = {handoff:'exclusive',configurationRevision:1,deviceDigest:'a'.repeat(64),token:'a'.repeat(48),expiresAtMs:20000,
    sequence:[{gesture:'neutral',automatic:false},{gesture:'notice',automatic:true}]};
  assert.deepEqual(parsePilot(pilot,10000),pilot);
  for (const change of [{handoff:undefined},{expiresAtMs:10000},{expiresAtMs:1000000},{sequence:[]},{token:''},{endpoint:'http://example.org'},
      {sequence:[{gesture:'sleep',automatic:false}]},{sequence:[{gesture:'notice',automatic:false,raw:[1,2]}]}]) {
    assert.throws(()=>parsePilot({...pilot,...change},10000));
  }
});

import {evidence, type Receipt} from '../src/usb-route.js';
void test('no completion credit for missing stage authorization, replayed receipts, stale poses or conflicting results', () => {
  const receipt:Receipt = {target:'mini-lite-usb',configurationRevision:1,operationId:'operation',result:'completed',code:null,
    receipts:[{task:'one',pose:{observedAtMs:1000,antennas:[.2,-.2]}},{task:'two',pose:{observedAtMs:1900,antennas:[0,0]}}]};
  const judge = (checks:number[], patch:Partial<Receipt> = {}) => evidence('notice',checks,{...receipt,...patch},2000);
  assert.equal(judge([300,1200]).result,'completed');
  assert.equal(judge([],{receipts:[]}).result,'unknown');
  assert.equal(judge([300]).result,'unknown');
  assert.equal(judge([300,1200],{receipts:receipt.receipts.slice(0,1)}).result,'unknown');
  const sameTick = receipt.receipts.map(item=>({...item,pose:item.pose && {...item.pose,observedAtMs:1900}}));
  assert.equal(judge([1800,1900],{receipts:sameTick}).result,'unknown');
  assert.equal(judge([300,1200],{receipts:receipt.receipts.map(item=>({...item,task:'same'}))}).result,'unknown');
  assert.equal(judge([300,1200],{result:'refused',code:'unavailable'}).result,'unknown');
  assert.equal(judge([300,1200],{result:'cancelled',code:'cancelled'}).transmitted,true);
  assert.equal(evidence('notice',[300,1200],receipt,3050).result,'unknown');
});
