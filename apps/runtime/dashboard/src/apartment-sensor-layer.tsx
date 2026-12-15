import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import {apartmentContains,apartmentFloorId,type ApartmentModel,type ApartmentPoint} from '../../src/apartment-model.ts';
import {sendAction} from './actions.ts';
import type {DashboardConnection} from './connection.ts';
import type {RuntimeCopy} from './runtime-feeds.ts';
import type {LivePresence,PresencePoint} from './apartment-presence.ts';
import type {ApartmentRenderer,ApartmentZoneOverlay,ProjectedZone} from './apartment-renderer.ts';
import {automaticPoints,floorZone,lastZoneRecord,readFloorZones,replaceZone,sameZones,sharedZones,zoneNameError,ZONE_IDS,ZONE_NAMES,zoneTracking,type FloorZone,type ZoneTracking} from './apartment-zones.ts';

type Filter='auto'|0|1|null;
type Draft={preferredSensorId:string|null;id:string;name:string;revision:number;first?:{roomId:string;point:ApartmentPoint};zone?:FloorZone};
type Sync={connection:DashboardConnection;connected:boolean;copies:readonly RuntimeCopy[]};
type Attempt={zones:NamedFloorZone[];phase:'sending'|'checking'};
const filterOptions=[{label:'Auto',value:'auto'},{label:'Pro 1',value:0},{label:'Pro 2',value:1},{label:'Both',value:null}] as const;
const zoneLabels:Record<ZoneTracking,string>={tracked:'Tracked point',none:'No tracked point',unavailable:'Position unavailable'};

export function useApartmentSensorLayer(model:ApartmentModel,live:LivePresence,room:string|null,
  focusFloor:(id:string|null)=>void,{connection,connected,copies}:Sync){
  const {presence}=live;
  const [enabled,setEnabled]=useState(true),[filter,setFilter]=useState<Filter>('auto');
  const [draft,setDraft]=useState<Draft|null>(null),[error,setError]=useState('');
  const [attempt,setAttempt]=useState<Attempt|null>(null);
  const busy=useRef(false);
  const legacy=useMemo(()=>readFloorZones(model),[model]);
  const [floorId,setFloorId]=useState('');
  useEffect(()=>{
    let active=true;
    void apartmentFloorId(model).then(id=>{if(active)setFloorId(id);},()=>{if(active)setError('Floor verification requires a secure connection.');});
    return ()=>{active=false;};
  },[model]);
  const record=useMemo(()=>sharedZones(model,copies,connected,floorId),[model,copies,connected,floorId]);
  const editable=!!record&&connection.getState().runtime.control;
  const conflict=!!record&&!!draft&&record.revision!==draft.revision;
  const nameError=record&&draft?zoneNameError(record.zones,draft.id,draft.name):'';
  const sensorIds=presence.sensors.map(source=>source.record.sensorId);
  const sources=useMemo(()=>typeof filter==='number'?presence.sensors.slice(filter,filter+1):presence.sensors,[filter,presence.sensors]);
  const combined=!enabled||filter==='auto'?live.combined:undefined;
  const points:readonly PresencePoint[]=useMemo(()=>{
    if(!enabled||combined)return [];
    if(filter==='auto')return automaticPoints(presence.points,record?.zones??[]);
    return presence.points.filter(point=>sources.some(source=>source.record.sensorId===point.sensorId));
  },[enabled,combined,filter,presence.points,record,sources]);
  const rows=useMemo(()=>(record??lastZoneRecord(model,copies,floorId))?.zones.map(zone=>({
    ...zone,tracking:record?zoneTracking(zone,combined?[combined]:points,sources):'unavailable' as const,
  }))??[],[model,copies,record,combined,points,sources,floorId]);
  const overlays:ApartmentZoneOverlay[]=useMemo(()=>{
    if(!enabled||!record)return [];
    const shapes=draft?.zone&&!conflict?replaceZone(record.zones,draft.id,{...draft.zone,id:draft.id,name:draft.name}):record.zones;
    return shapes.flatMap(zone=>{
      const floor=model.rooms.find(item=>item.id===zone.roomId);
      return floor?[{id:zone.id,zone,floorY:floor.floorY}]:[];
    });
  },[enabled,record,draft,conflict,model]);

  function openEdit(id:string,name:string,zone?:FloorZone):void{
    if(!editable||draft||busy.current)return;
    focusFloor(zone?.roomId??room);
    const preferredSensorId=record.zones.find(item=>item.id===id)?.preferredSensorId??null;
    setDraft({preferredSensorId,id,name,revision:record.revision,...(zone?{zone:{roomId:zone.roomId,start:zone.start,end:zone.end}}:{})});
    setError('');
  }

  function clearCorner():void{
    if(!draft?.first||busy.current)return;
    setDraft({preferredSensorId:draft.preferredSensorId,id:draft.id,name:draft.name,revision:draft.revision});
    setError('');
  }

  function pick(renderer:ApartmentRenderer|undefined,event:React.MouseEvent<HTMLButtonElement>):void{
    if(!draft||busy.current||conflict||!editable)return;
    const {first,id,name,revision,preferredSensorId}=draft;
    // The frame filters visible floors. Only a picked corner binds a new rectangle to a room.
    const hits=model.rooms.flatMap(floor=>{
      if(room!==null&&floor.id!==room)return [];
      if(first&&floor.id!==first.roomId)return [];
      const point=renderer?.floorPoint(event.clientX,event.clientY,floor.floorY);
      return point&&apartmentContains(floor.footprint,point)?[{floor,point}]:[];
    });
    const hit=hits[0];
    if(!hit){setError(first?'Pick the opposite corner in the same room.':'Pick a corner inside a room.');return;}
    if(hits.length>1){setError('Choose a room in Frame to draw on a shared edge.');return;}
    const {floor,point}=hit;
    if(!first){
      setDraft({id,name,revision,preferredSensorId,first:{roomId:floor.id,point}});setError('');return;
    }
    const zone=floorZone(floor,first.point,point);
    if(zone===undefined){setError('Keep the whole zone inside the room.');return;}
    setDraft({id,name,revision,preferredSensorId,zone});setError('');
  }

  // A successful HTTP response alone never replaces the shared copy.
  useEffect(()=>{
    if(!record||!attempt||attempt.phase==='sending'||!conflict)return;
    if(sameZones(record.zones,attempt.zones)){setDraft(null);setError('');}
    busy.current=false;setAttempt(null);
  },[record,attempt,conflict]);

  async function refresh():Promise<void>{
    const synced=await connection.refreshApartmentZones().catch(()=>false);
    if(!synced){setError('Could not refresh shared zones. Check the connection.');return;}
    if(attempt?.phase==='checking'){
      const current=sharedZones(model,connection.getState().runtime.copies,true,floorId);
      if(!current)return;
      if(current.revision!==draft?.revision)return;
      busy.current=false;setAttempt(null);
      setError('The shared copy is unchanged. Review your draft before saving again.');
    }else setError('');
  }

  async function submit(remove:boolean):Promise<void>{
    if(!record||!editable||!draft||conflict||busy.current)return;
    const previous=record.zones.find(item=>item.id===draft.id);
    const preference=draft.preferredSensorId!==null||previous?.preferredSensorId!=null?{preferredSensorId:draft.preferredSensorId}:{};
    const next=draft.zone?{...draft.zone,...preference,name:draft.name.trim(),id:draft.id}:undefined;
    if(remove?!record.zones.some(zone=>zone.id===draft.id):(!next||nameError!==''))return;
    const zones=replaceZone(record.zones,draft.id,remove?undefined:next);
    busy.current=true;setAttempt({zones,phase:'sending'});setError('');
    const reply=await sendAction({family:'apartment-zones-set',target:'apartment',requestId:crypto.randomUUID(),
      data:{planId:record.planId,floorId:record.floorId,expectedRevision:draft.revision,zones}});
    if('error' in reply&&reply.error.code!=='uncertain-result'){
      busy.current=false;setAttempt(null);
      setError(reply.error.code==='revision-conflict'?'Shared zones changed. Refresh and reopen the editor.':'Could not save the zone. Your draft is still here.');
      return;
    }
    setAttempt({zones,phase:'checking'});
    setError('Waiting for the shared copy. Refresh to check this edit.');
  }

  function cancel():void{if(!busy.current){setDraft(null);setError('');}}
  return {enabled,filter,points,combined,sensorIds,rows,overlays,draft,legacy,editable,available:!!record,conflict,nameError,attempt,
    error:conflict&&!attempt?'Shared zones changed. Cancel and reopen to edit the latest version.':error,
    toggle:()=>{if(!busy.current){setEnabled(value=>!value);cancel();}},setFilter,openEdit,pick,clearCorner,cancel,submit,refresh,
    prefer:(id:string)=>{if(draft&&!busy.current)setDraft({...draft,preferredSensorId:id===''?null:id});},
    rename:(name:string)=>{if(draft&&!busy.current){setDraft({...draft,name});setError('');}}};
}
type Layer=ReturnType<typeof useApartmentSensorLayer>;

export function ApartmentSensorTools({layer,failed,sensorCount,roomName}:{layer:Layer;failed:boolean;sensorCount:number;roomName:(id:string)=>string}):React.JSX.Element{
  const {draft,attempt,rows,editable}=layer;
  const locked=failed||!editable||layer.conflict||!!attempt;
  const full=rows.length>=32;
  return <section className="apartment-sensor-tools" aria-label="Sensor layer">
    <div className="apartment-segment" role="group" aria-label="Sensor filter">
      {filterOptions.map(({label,value})=><button key={label} type="button" aria-pressed={layer.filter===value}
        disabled={typeof value==='number'&&value>=sensorCount} onClick={()=>{layer.setFilter(value);}}>{label}</button>)}
    </div>
    {!layer.available?<span role="status">Shared zones unavailable.</span>:!editable?<span>Shared zones are read-only.</span>:null}
    {draft===null&&<ul className="apartment-zone-list">
      {rows.map(zone=><li key={zone.id} data-zone-status={zone.id} data-tracking={zone.tracking}>
        <span>{zone.name}</span><small>{zoneLabels[zone.tracking]}</small>
        {editable&&<button type="button" disabled={failed} onClick={()=>{layer.openEdit(zone.id,zone.name,zone);}}
          aria-label={'Edit '+zone.name}>Edit</button>}
      </li>)}
      {editable&&!full&&ZONE_IDS.map(id=>{
        const local=layer.legacy[id],name=ZONE_NAMES[id];
        const present=rows.some(zone=>zone.id===id||zone.name.toLowerCase()===name.toLowerCase());
        if(present&&!local)return null;
        if(local&&rows.some(zone=>zone.name===name&&sameZones([zone],[{...local,id:zone.id,name:zone.name}])))return null;
        return <li key={'preset:'+id}><span>{name}</span>
          <button type="button" disabled={failed} onClick={()=>{layer.openEdit(present?crypto.randomUUID():id,name,local);}}
            aria-label={(local?'Import ':'Draw ')+name}>{local?'Import from browser':'Draw'}</button>
        </li>;
      })}
      {editable&&<li>{full?'32 zones saved':<button type="button" disabled={failed}
        onClick={()=>{layer.openEdit(crypto.randomUUID(),'');}}>Add zone</button>}</li>}
    </ul>}
    {draft!==null&&<div className="apartment-zone-editor">
      <label>Zone name <input maxLength={48} value={draft.name} disabled={!!attempt} onChange={event=>{layer.rename(event.target.value);}}/></label>
      <label>Preferred sensor <select disabled={locked} value={draft.preferredSensorId??''} onChange={event=>{layer.prefer(event.target.value);}}>
        <option value="">No preference</option>
        {layer.sensorIds.map((id,index)=><option key={id} value={id}>Pro {index+1}</option>)}
        {draft.preferredSensorId!==null&&!layer.sensorIds.includes(draft.preferredSensorId)&&
          <option value={draft.preferredSensorId}>Saved sensor unavailable</option>}
      </select></label>
      <span>{draft.zone?roomName(draft.zone.roomId)+' · Pick two corners to redraw':draft.first?'Pick the opposite corner in '+roomName(draft.first.roomId):'Pick the first floor corner'}</span>
      {draft.first&&<button type="button" disabled={locked} onClick={layer.clearCorner}>Clear corner</button>}
      <button type="button" disabled={locked||!draft.zone||layer.nameError!==''} onClick={()=>{void layer.submit(false);}}>Save zone</button>
      <button type="button" disabled={!!attempt} onClick={layer.cancel}>Cancel</button>
      {rows.some(zone=>zone.id===draft.id)&&<button type="button" disabled={locked} onClick={()=>{void layer.submit(true);}}>Clear zone</button>}
      {layer.error===''&&draft.name!==''&&layer.nameError!==''&&<span role="status">{layer.nameError}</span>}
    </div>}
    {layer.error!==''&&<p role="status" className="apartment-zone-error">{layer.error}</p>}
    {(!layer.available||layer.error!=='')&&attempt?.phase!=='sending'&&<button type="button"
      onClick={()=>{void layer.refresh();}}>Refresh zones</button>}
  </section>;
}

export function applyZoneProjection(region:HTMLDivElement|null,zones:ProjectedZone[]):void{
  if(region===null)return;
  const byId=new Map(zones.map(zone=>[zone.id,zone]));
  for(const shape of region.querySelectorAll<HTMLElement>('[data-floor-zone]')){
    const zone=byId.get(shape.dataset.floorZone??'');
    shape.hidden=zone===undefined;
    if(zone!==undefined)shape.style.clipPath='polygon('+zone.corners.map(({x,y})=>x+'px '+y+'px').join(',')+')';
  }
  for(const label of region.querySelectorAll<HTMLElement>('[data-floor-zone-label]')){
    const center=byId.get(label.dataset.floorZoneLabel??'')?.center;
    label.hidden=center?.visible!==true;
    if(center?.visible===true){label.style.left=center.x+'px';label.style.top=center.y+'px';}
  }
}

export function ApartmentZoneOverlays({layer,region}:{layer:Layer;region:React.Ref<HTMLDivElement>}):React.JSX.Element{
  return <div className="apartment-floor-zones" ref={region} aria-hidden="true">
    {layer.overlays.map(({id})=><div key={id} className="apartment-floor-zone-item">
      <div data-floor-zone={id} data-tracking={layer.rows.find(row=>row.id===id)?.tracking} hidden/>
      <span data-floor-zone-label={id} hidden>{layer.draft?.id===id&&!layer.conflict?layer.draft.name:layer.rows.find(row=>row.id===id)?.name}</span>
    </div>)}
  </div>;
}
