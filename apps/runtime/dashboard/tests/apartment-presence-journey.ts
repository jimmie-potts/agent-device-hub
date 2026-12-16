import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Page,Response} from 'playwright';
import {syntheticApartmentArtwork} from '../../dist/tests/fixtures/apartment.js';
import {furnishedFixture} from './apartment-fixture.ts';
import {changes,feed,holdDashboardStream,type World} from './harness.ts';
import {viewport, type Journey} from './journey-runner.ts';

const panel=(page:Page)=>page.getByRole('region',{name:'Reported anonymous presence',exact:true});
const marker=(page:Page)=>page.locator('[data-presence-marker]:visible');

async function openSensorLayer(page:Page):Promise<void>{
  await page.getByRole('button',{name:'Sensors',exact:true}).click();
  await page.getByText('Sensor details',{exact:true}).click();
}

async function watchDocumentReload(page:Page,url:string):Promise<()=>Promise<Response|null>> {
  const session=await page.context().newCDPSession(page);
  await Promise.all([session.send('Page.enable'),session.send('Network.enable')]);
  const document=new URL('/',url).href;
  let reloading=false,started=false,committed=false,requestId:string|undefined,status:number|undefined,failed=false;
  session.on('Page.frameStartedNavigating',event=>{
    if(reloading&&event.navigationType==='reload')started=true;
  });
  session.on('Page.frameNavigated',event=>{
    if(reloading&&event.frame.parentId===undefined)committed=true;
  });
  session.on('Network.requestWillBeSent',event=>{
    if(reloading&&event.type==='Document'&&event.request.url===document)requestId=event.requestId;
  });
  session.on('Network.responseReceived',event=>{
    if(event.requestId===requestId)status=event.response.status;
  });
  session.on('Network.loadingFailed',event=>{
    if(event.requestId===requestId)failed=true;
  });
  return async()=>{
    // The connected feed and room controls are the readiness checks after the new document commits.
    reloading=true;
    try{
      return await page.reload({waitUntil:'commit'});
    }catch(error){
      const runtimeStatus=await fetch(document,{signal:AbortSignal.timeout(1000)})
        .then(async response=>{await response.arrayBuffer();return response.status;})
        .catch(()=>null);
      const browser={started,requested:requestId!==undefined,status:status??null,failed,committed};
      console.error(JSON.stringify({journey:'anonymous-apartment-presence',step:'reload after restart',browser,runtimeStatus}));
      throw error;
    }finally{reloading=false;}
  };
}

/** Real stock-report owner, authenticated SDK copies and apartment renderer over fictional inputs. */
export async function apartmentPresenceJourney(run: Journey, world: World):Promise<void> {
  const {bytes,image}=syntheticApartmentArtwork(),model=furnishedFixture(image);
  const folder=join(world.stateDir,'modules/core/apartment');await mkdir(join(folder,'assets'),{recursive:true,mode:0o700});
  await writeFile(join(folder,'active.json'),JSON.stringify(model),{mode:0o600});
  await writeFile(join(folder,'assets',image.id+'.png'),bytes,{mode:0o600});
  const report=(id:string,key:number,value:number|string|boolean|null,missing=false):void=>world.presence.act({device:'presence-pro',action:'report',id,key,value,missing});
  const refreshSeparate=():void=>{
    for(const id of ['presence-a','presence-b']){
      report(id,2,1000);report(id,3,2000);
    }
  };
  const source=(id:string,action:'offline'|'online'):void=>world.presence.act({device:'presence-pro',action,id});
  const capture=async(page:Page,name:string,section=false):Promise<void>=>{
    if(process.env.DASHBOARD_RECEIPTS===undefined)return;
    await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();});
    const path=join(process.env.DASHBOARD_RECEIPTS,name);
    if(section)await panel(page).screenshot({path});
    else await page.getByRole('region',{name:'Apartment 3D model',exact:true}).screenshot({path});
  };
  run.step('Desktop apartment presence');
  const desktop=await run.newContext({viewport: viewport.tallDesktop});
  try{
    const page=await run.page(desktop, 'controls');
    const reload=await watchDocumentReload(page,world.url);
    const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
    const sent=changes(page);await page.goto(world.url+'/#/rooms');await feed(page,'connected');
    const layout={rooms:[{id:'studio',name:'Studio'},{id:'reading',name:'Reading room'}],assignments:[],groups:[],home:null};
    const saved=await page.request.post(world.url+'/api/v2/commands/lighting-layout-set',{headers:{origin:world.url,'bunny-request':'1'},data:{target:'lighting',requestId:'presence-fixture-layout',data:{expectedRevision:0,layout}}});
    assert.equal(saved.status(),200);const baseline=sent.length;
    const apartment=page.getByRole('region',{name:'Apartment 3D model',exact:true});
    await apartment.locator('canvas[data-rendered=true]').waitFor();
    const layer=apartment.getByRole('button',{name:'Sensors',exact:true});
    await layer.waitFor();
    assert.equal(await layer.getAttribute('aria-pressed'),'true');
    await apartment.getByRole('button',{name:'Auto',exact:true,pressed:true}).waitFor();
    await layer.click();
    assert.equal(await layer.getAttribute('aria-pressed'),'false');
    assert.equal(await panel(page).count(),0);
    assert.equal(await marker(page).count(),0);
    const combined=apartment.locator('[data-presence-combined]');
    const refreshOverlap=():void=>{
      report('presence-a',2,1000);report('presence-a',3,2000);
      report('presence-b',2,1000);report('presence-b',3,200);
    };
    refreshOverlap();
    await combined.waitFor({state:'visible'});
    assert.equal(await marker(page).count(),1);
    await capture(page,'presence-combined.png');
    refreshOverlap();
    await layer.click();
    await combined.waitFor({state:'visible'});
    await apartment.getByRole('button',{name:'Both',exact:true}).click();
    assert.equal(await combined.count(),0);
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===2);
    await apartment.getByRole('button',{name:'Overhead',exact:true}).click();
    refreshOverlap();
    await layer.click();
    await combined.waitFor({state:'visible'});
    report('presence-b',5,true);
    await combined.waitFor({state:'hidden'});
    report('presence-b',5,false);
    refreshOverlap();
    await combined.waitFor({state:'visible'});
    await combined.waitFor({state:'hidden'});
    refreshSeparate();
    await openSensorLayer(page);
    const view=panel(page),studio=view.locator('[data-presence-room=studio]'),reading=view.locator('[data-presence-room=reading]');
    await studio.locator('strong').getByText('Studio · occupied',{exact:true}).waitFor();
    await reading.locator('strong').getByText('Reading room · occupied',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===2);
    await apartment.getByRole('button',{name:'Pro 1',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===1);
    assert.equal(await marker(page).textContent(),'1·1');
    await apartment.getByRole('button',{name:'Pro 2',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-presence-marker]:not([hidden])')?.textContent==='2·1');
    await apartment.getByRole('button',{name:'Both',exact:true}).click();
    const frame=page.getByRole('combobox',{name:'Frame the apartment or a room'});
    await frame.selectOption({label:'Studio'});
    await apartment.getByRole('button',{name:'Draw Couch',exact:true}).click();
    await apartment.locator('canvas[data-camera=overhead]').waitFor();
    const preferred=apartment.getByRole('combobox',{name:'Preferred sensor'});
    await preferred.selectOption({label:'Pro 1'});
    refreshSeparate();
    const target=page.locator('[data-presence-marker]:visible').filter({hasText:'1·1'});
    const floor=apartment.getByRole('button',{name:'Pick floor corners',exact:true});
    await floor.scrollIntoViewIfNeeded();
    await target.waitFor();
    const box=await target.boundingBox();assert.ok(box,'the source point is visible in the overhead editor');
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.click(x-8,y-8);await page.mouse.click(x-8,y-8);
    await apartment.getByRole('status').filter({hasText:'Keep the whole zone inside the room.'}).waitFor();
    assert.equal(await apartment.getByRole('button',{name:'Save zone',exact:true}).isDisabled(),true);
    const retry=await target.boundingBox();assert.ok(retry);
    await page.mouse.click(retry.x+retry.width/2+8,retry.y+retry.height/2+8);
    await apartment.getByRole('button',{name:'Save zone',exact:true}).click();
    refreshSeparate();
    const couch=apartment.locator('[data-zone-status=couch]');
    await couch.getByText('Tracked point',{exact:true}).waitFor();
    await apartment.getByRole('button',{name:'Pro 2',exact:true}).click();
    await couch.getByText('No tracked point',{exact:true}).waitFor();
    await apartment.getByRole('button',{name:'Both',exact:true}).click();
    await apartment.getByRole('button',{name:'Edit Couch',exact:true}).click();
    assert.equal(await preferred.inputValue(),'presence-a');
    await apartment.getByRole('button',{name:'Cancel',exact:true}).click();
    await couch.getByText('Tracked point',{exact:true}).waitFor();
    await apartment.getByRole('button',{name:'Draw Kitchen work area',exact:true}).click();
    await floor.scrollIntoViewIfNeeded();
    refreshSeparate();await target.waitFor();
    const kitchenBox=await target.boundingBox();assert.ok(kitchenBox);
    const kitchenX=kitchenBox.x+kitchenBox.width/2,kitchenY=kitchenBox.y+kitchenBox.height/2;
    await page.mouse.click(kitchenX-23,kitchenY+12);await page.mouse.click(kitchenX-11,kitchenY+24);
    await apartment.getByRole('button',{name:'Save zone',exact:true}).click();
    await apartment.getByRole('button',{name:'Edit Kitchen work area',exact:true}).waitFor();
    for(const [index,name] of ['Table','Window seat'].entries()){
      await apartment.getByRole('button',{name:'Add zone',exact:true}).click();
      await apartment.getByRole('textbox',{name:'Zone name'}).fill(name);
      await floor.scrollIntoViewIfNeeded();
      refreshSeparate();await target.waitFor();
      const dot=await target.boundingBox();assert.ok(dot);
      const left=dot.x+dot.width/2-20-index*14,top=dot.y+dot.height/2-25;
      await page.mouse.click(left,top);await page.mouse.click(left+10,top+10);
      await apartment.getByRole('button',{name:'Save zone',exact:true}).click();
      await apartment.getByRole('button',{name:'Edit '+name,exact:true}).waitFor();
    }
    run.step('Draw in the other room from the whole apartment');
    await frame.selectOption({label:'Whole apartment'});
    await apartment.getByRole('button',{name:'Add zone',exact:true}).click();
    assert.equal(await frame.inputValue(),'','adding a zone keeps the whole apartment visible');
    assert.ok(await frame.isEnabled());
    const nameInput=apartment.getByRole('textbox',{name:'Zone name'});
    await nameInput.fill('Reading chair');
    const pickCorner=async(dx:number,dy:number):Promise<void>=>{
      const bounds=await floor.boundingBox();assert.ok(bounds);
      const scale=Math.min(bounds.width,bounds.height);
      await floor.click({position:{x:bounds.width/2+dx*scale,y:bounds.height/2+dy*scale}});
    };
    // Reading room is right of center. Both sensors are assigned to Studio on the left.
    await pickCorner(.15,-.06);
    await pickCorner(-.15,.06);
    const saveZone=apartment.getByRole('button',{name:'Save zone',exact:true});
    assert.ok(await saveZone.isDisabled(),'corners in different rooms cannot be saved');
    await frame.selectOption('reading');
    await frame.selectOption('');
    assert.equal(await nameInput.inputValue(),'Reading chair');
    await pickCorner(.23,.06);
    await saveZone.click();
    await apartment.getByRole('button',{name:'Edit Reading chair',exact:true}).waitFor();
    assert.equal(await apartment.locator('[data-zone-status]').count(),5);
    await apartment.locator('[data-floor-zone=kitchen]').waitFor();
    await frame.selectOption({label:'Whole apartment'});
    await apartment.getByRole('button',{name:'Dollhouse',exact:true}).click();
    await apartment.locator('[data-floor-zone=couch]').waitFor();
    await capture(page,'presence-zones.png');
    await layer.click();
    assert.equal(await apartment.getByRole('region',{name:'Sensor layer'}).count(),0);
    assert.equal(await apartment.locator('[data-floor-zone]').count(),0);
    await openSensorLayer(page);
    refreshSeparate();
    await apartment.getByRole('button',{name:'Auto',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===1&&
      document.querySelector('[data-presence-marker]')?.textContent==='1·1');
    await couch.getByText('Tracked point',{exact:true}).waitFor();
    await apartment.getByRole('button',{name:'Both',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    const sensorA=view.locator('[data-presence-sensor=presence-a]');await sensorA.locator('summary').click();
    await sensorA.getByText(/Approximate device-reported position X 4.00 m, Z 2.00 m/).waitFor();
    assert.match(await sensorA.innerText(),/Active last report received .*; X .*; Y /);
    const lastReport=await studio.innerText();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===0);
    await couch.getByText('Position unavailable',{exact:true}).waitFor();
    await sensorA.getByText(/Last-known position expired/).waitFor();
    assert.equal(await studio.innerText(),lastReport,'silence does not turn connected reports unknown');
    refreshSeparate();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    report('presence-b',1,false);await studio.getByText('Sources disagree',{exact:false}).waitFor();
    assert.equal(await studio.getAttribute('data-occupancy'),'occupied');
    report('presence-a',1,false);await studio.locator('strong').getByText('Studio · vacant',{exact:true}).waitFor();
    assert.equal(await marker(page).count(),0,'a vacant source cannot keep its position');
    report('presence-a',1,true);report('presence-b',1,true);refreshSeparate();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    report('presence-a',5,true);await sensorA.locator('summary').getByText(/held/).waitFor();
    await sensorA.getByText(/Position held/).waitFor();
    assert.equal(await marker(page).count(),1);
    report('presence-a',5,null,true);await sensorA.locator('summary').getByText(/hold unknown/).waitFor();
    await page.locator('[data-presence-marker][data-held=unknown]').waitFor();
    report('presence-a',8,15);await sensorA.getByText(/No usable calibrated point reported/).waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===1);
    report('presence-a',8,0);report('presence-a',2,1000);report('presence-a',3,2000);
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    report('presence-a',4,false);await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===1);
    report('presence-a',4,true);report('presence-a',2,1000);
    assert.equal(await page.locator('[data-presence-marker]').count(),1,'reactivation cannot reuse the previous Y');
    report('presence-a',3,2500);await sensorA.getByText(/Room boundary is ambiguous/).waitFor();
    assert.equal(await page.locator('[data-presence-marker]').count(),1);
    report('presence-a',3,2000);await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    const releaseStream=await holdDashboardStream(page);world.dropDashboardStreams();
    await view.getByRole('status').filter({hasText:'Presence reports are last-known.'}).waitFor();
    await couch.getByText('Position unavailable',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-presence-marker]').count(),0);
    assert.equal(await studio.getAttribute('data-occupancy'),'unknown');
    await sensorA.locator('summary').getByText(/Last-known connection: connected.*Last-known hold unknown/).waitFor();
    await sensorA.getByText(/Last-known source status: connected/).waitFor();
    await capture(page,'presence-last-known.png',true);
    releaseStream();await feed(page,'connected');refreshSeparate();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    source('presence-a','offline');await sensorA.locator('summary').getByText(/disconnected/).waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===1);
    report('presence-b',1,false);
    await studio.locator('strong').getByText('Studio · unknown',{exact:true}).waitFor();
    assert.equal(await studio.getAttribute('data-occupancy'),'unknown','one vacant plus one disconnected is unknown');
    source('presence-b','offline');await reading.locator('strong').getByText('Reading room · unknown',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-presence-marker]').count(),0);
    source('presence-a','online');source('presence-b','online');
    await sensorA.locator('summary').getByText(/· connected/).waitFor();
    report('presence-b',1,true);refreshSeparate();
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===2);
    refreshSeparate();
    await frame.selectOption({label:'Reading room'});
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===1);
    assert.equal(await view.locator('[data-presence-room=studio]').count(),0);
    run.step('Restore the apartment after restart');
    report('presence-a',1,false);report('presence-b',1,false);
    await world.restart();
    const reloaded=await reload();
    assert.equal(reloaded?.status(),200,'the restarted runtime serves the dashboard document');
    await feed(page,'connected');
    await layer.waitFor();
    assert.equal(await layer.getAttribute('aria-pressed'),'true','reload restores Sensors');
    await page.getByText('Sensor details',{exact:true}).click();
    await apartment.getByRole('button',{name:'Edit Couch',exact:true}).waitFor();
    await apartment.getByRole('button',{name:'Edit Kitchen work area',exact:true}).waitFor();
    await studio.locator('strong').getByText('Studio · vacant',{exact:true}).waitFor();
    await capture(page,'presence-desktop.png');
    run.step('Share edits across independent Rooms clients');
    const mobile=await run.newContext({viewport:viewport.phone,isMobile:true,hasTouch:true});
    try{
      const other=await run.page(mobile,'controls'),requests=changes(other);
      const key='bunny.rooms.floor-zones.v1:'+model.calibration.planId;
      const local=JSON.stringify({couch:{roomId:'studio',start:[1,1],end:[2,2]}});
      await other.addInitScript(({key,local})=>localStorage.setItem(key,local),{key,local});
      await other.goto(world.url+'/#/rooms');await feed(other,'connected');
      await other.getByRole('button',{name:'Sensors',exact:true,pressed:true}).waitFor();
      const mobileButton=(name:string)=>other.getByRole('button',{name,exact:true});
      const desktopButton=(name:string)=>apartment.getByRole('button',{name,exact:true});
      const input=other.getByRole('textbox',{name:'Zone name'});
      await mobileButton('Edit Reading chair').waitFor();
      await mobileButton('Edit Couch').tap();
      assert.equal(await other.getByRole('combobox',{name:'Preferred sensor'}).inputValue(),'presence-a');
      await mobileButton('Cancel').tap();
      await other.getByRole('combobox',{name:'Frame the apartment or a room'}).selectOption('');
      assert.equal(await other.locator('[data-zone-status]').count(),5);
      await other.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
      const mobileFrame=other.getByRole('combobox',{name:'Frame the apartment or a room'});
      await mobileButton('Add zone').tap();
      assert.equal(await mobileFrame.inputValue(),'');
      assert.ok(await mobileFrame.isEnabled());
      await input.fill('Temporary');
      await mobileFrame.selectOption('reading');
      const mobileFloor=mobileButton('Pick floor corners');
      const size=await mobileFloor.boundingBox();assert.ok(size);
      await mobileFloor.tap({position:{x:size.width/2,y:size.height/2}});
      await mobileFrame.selectOption('');
      await mobileButton('Clear corner').tap();
      assert.ok(await mobileButton('Save zone').isDisabled());
      assert.equal(await input.inputValue(),'Temporary');
      await mobileButton('Cancel').tap();
      await mobileButton('Edit Reading chair').tap();
      assert.equal(await mobileFrame.inputValue(),'reading','the first corner chose the saved room');
      await mobileButton('Cancel').tap();
      await mobileButton('Import Couch').tap();
      assert.ok(await mobileButton('Save zone').isDisabled());
      await mobileButton('Cancel').tap();assert.equal(requests.length,0);
      await desktopButton('Edit Table').click();
      await mobileButton('Edit Table').tap();await input.fill('Console');
      await other.route('**/api/v2/commands/apartment-zones-set',route=>route.fulfill({
        status:403,json:{error:{code:'forbidden',retryable:false}},
      }),{times:1});
      await mobileButton('Save zone').tap();
      await other.getByText(/Your draft is still here/).waitFor();
      assert.equal(await input.inputValue(),'Console');
      await other.route('**/api/v2/commands/apartment-zones-set',route=>route.fulfill({status:200,json:{}}),{times:1});
      await mobileButton('Save zone').tap();
      await other.getByText(/Waiting for the shared copy/).waitFor();
      assert.ok(await mobileButton('Save zone').isDisabled());
      assert.ok(await mobileFrame.isDisabled(),'wait for the shared copy while the save is uncertain');
      await mobileButton('Refresh zones').tap();
      await other.getByText(/The shared copy is unchanged/).waitFor();
      assert.equal(requests.length,2);
      await mobileButton('Save zone').tap();
      await mobileButton('Edit Console').waitFor();
      await apartment.getByText(/Shared zones changed/).waitFor();
      assert.ok(await desktopButton('Save zone').isDisabled());
      await desktopButton('Cancel').click();await desktopButton('Edit Console').waitFor();
      await mobileButton('Import Couch').tap();await input.fill('Saved seat');
      await mobileButton('Save zone').tap();await desktopButton('Edit Saved seat').waitFor();
      assert.equal(await other.evaluate(key=>localStorage.getItem(key),key),local);
      await desktopButton('Edit Saved seat').click();
      await floor.scrollIntoViewIfNeeded();
      const label=apartment.locator('[data-floor-zone-label]').filter({hasText:'Saved seat'});
      await label.waitFor();const point=await label.boundingBox();assert.ok(point);
      await page.mouse.click(point.x+point.width/2-12,point.y+point.height+5);await page.mouse.click(point.x+point.width/2+12,point.y+point.height+21);
      await desktopButton('Save zone').click();await desktopButton('Edit Saved seat').waitFor();
      await desktopButton('Edit Saved seat').click();await desktopButton('Clear zone').click();
      await mobileButton('Edit Saved seat').waitFor({state:'detached'});
      await desktopButton('Edit Console').waitFor();
      assert.equal(await other.locator('[data-zone-status]').count(),5);
      assert.deepEqual(requests,Array(4).fill('/api/v2/commands/apartment-zones-set'));
      assert.deepEqual(sent.slice(baseline),Array(7).fill('/api/v2/commands/apartment-zones-set'));
    }finally{await run.closeContext(mobile);}

    report('presence-a',1,true);report('presence-b',1,true);refreshSeparate();
    await apartment.getByRole('button',{name:'Both',exact:true}).click();
    await frame.selectOption({label:'Reading room'});
    await page.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===1);
    assert.equal(await studio.count(),0,'the restored Reading room frame hides the Studio');
    assert.deepEqual(sent.slice(baseline),Array(7).fill('/api/v2/commands/apartment-zones-set'));
    run.step('Open the apartment without WebGL');
    const fallback=await desktop.newPage();await fallback.addInitScript(()=>{HTMLCanvasElement.prototype.getContext=()=>null;});
    const fallbackSent=changes(fallback);await fallback.goto(world.url+'/#/rooms');await feed(fallback,'connected');
    await fallback.getByText('3D rendering is unavailable. The fixture list and lighting controls remain available.',{exact:true}).waitFor();
    await fallback.getByText('Sensor details',{exact:true}).click();
    await panel(fallback).getByText('Studio · occupied',{exact:true}).waitFor();
    assert.equal(fallbackSent.length,0);await fallback.close();assert.deepEqual(errors,[]);
    run.step('Expire an overlap across a wall-clock correction');
    const clockPage=await desktop.newPage();
    await clockPage.clock.install();
    await clockPage.goto(world.url+'/#/rooms');
    await feed(clockPage,'connected');
    await clockPage.locator('canvas[data-rendered=true]').waitFor();
    await clockPage.getByRole('button',{name:'Sensors',exact:true,pressed:true}).click();
    const clockDot=clockPage.locator('[data-presence-combined]');
    refreshOverlap();
    await clockDot.waitFor({state:'visible'});
    await clockPage.clock.setSystemTime(new Date(Date.now()-3_600_000));
    await clockPage.clock.runFor(2800);
    assert.equal(await clockDot.count(),0,'browser wall-clock correction cannot extend the scheduled expiry');
    // The simulator stamps the four axes synchronously with the runtime's wall time. Restore the browser to a
    // sample taken after those receipts: a sample sent before them can reach Chromium late and leave all four
    // in its future. The fresh held-status report publishes the eligible pair on this same page and clock.
    refreshOverlap();
    await clockPage.clock.setSystemTime(new Date());
    report('presence-b',5,false);
    await clockDot.waitFor({state:'visible'});
    report('presence-b',3,2000);
    await clockPage.close();
  }finally{await run.closeContext(desktop);}
  run.step('Phone apartment presence');
  const phoneContext=await run.newContext({viewport: viewport.phone,isMobile:true,hasTouch:true});
  try{
    const phone=await run.page(phoneContext, 'controls'),sent=changes(phone);
    await phone.goto(world.url+'/#/rooms');await feed(phone,'connected');
    const toggle=phone.getByRole('button',{name:'Sensors',exact:true});
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    await phone.getByRole('button',{name:'Auto',exact:true,pressed:true}).waitFor();
    refreshSeparate();
    await phone.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]').length===1&&
      document.querySelector('[data-presence-marker]')?.textContent==='1·1');
    await phone.getByRole('button',{name:'Both',exact:true}).tap();
    refreshSeparate();
    await phone.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===2);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-pressed'),'false');
    assert.equal(await phone.locator('[data-presence-marker]').count(),0);
    assert.equal(await phone.locator('[data-zone-status]').count(),0);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    await phone.getByText('Sensor details',{exact:true}).tap();
    await phone.getByRole('button',{name:'Edit Console',exact:true}).waitFor();
    await panel(phone).getByText('Studio · occupied',{exact:true}).waitFor();
    refreshSeparate();
    await phone.waitForFunction(()=>document.querySelectorAll('[data-presence-marker]:not([hidden])').length===2);
    await panel(phone).locator('[data-presence-sensor=presence-b] summary').tap();
    await panel(phone).getByText(/Approximate device-reported position X 6.00 m, Z 2.00 m/).waitFor();
    await phone.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
    await capture(phone,'presence-phone.png');
    assert.equal(sent.length,0);
  }finally{await run.closeContext(phoneContext);}
  console.log(JSON.stringify({journey:'anonymous-apartment-presence',sources:2,combined:true,expiry:true,roomOnly:true,approximate:true,held:true,invalidCalibration:true,boundaryAmbiguous:true,sdkStale:true,reconnect:true,phone:true,sharedZones:true,zeroDeviceCommands:true,physical:false}));
}
