import type {ApartmentZonesRecord,NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import type {RuntimeCopy} from './runtime-feeds.ts';
import {apartmentContainsShape,type ApartmentModel,type ApartmentPoint,type ApartmentRoom} from '../../src/apartment-model.ts';
import type {PresencePoint,PresenceSensor} from './apartment-presence.ts';

export const ZONE_NAMES={couch:'Couch',kitchen:'Kitchen work area'} as const;
export type ZoneId=string;
type Preset=keyof typeof ZONE_NAMES;
export const ZONE_IDS:readonly Preset[]=['couch','kitchen'];
export type FloorZone={roomId:string;start:ApartmentPoint;end:ApartmentPoint};
export type FloorZones=Partial<Record<Preset,FloorZone>>;
export type ZoneTracking='tracked'|'none'|'unavailable';

export function zoneCorners({start:[x1,z1],end:[x2,z2]}:FloorZone):[ApartmentPoint,ApartmentPoint,ApartmentPoint,ApartmentPoint]{
  return [[x1,z1],[x2,z1],[x2,z2],[x1,z2]];
}

export function floorZone(room:ApartmentRoom,a:ApartmentPoint,b:ApartmentPoint):FloorZone|undefined{
  const start:ApartmentPoint=[Math.min(a[0],b[0]),Math.min(a[1],b[1])],end:ApartmentPoint=[Math.max(a[0],b[0]),Math.max(a[1],b[1])];
  if(![...start,...end].every(Number.isFinite)||start[0]===end[0]||start[1]===end[1])return undefined;
  const zone={roomId:room.id,start,end};
  return apartmentContainsShape(room.footprint,zoneCorners(zone))?zone:undefined;
}

export function zoneTracking(zone:FloorZone,points:readonly PresencePoint[],sensors:readonly PresenceSensor[]):ZoneTracking{
  const {roomId,start:[x1,z1],end:[x2,z2]}=zone;
  if(points.some(({roomId:id,position:[x,,z]})=>id===roomId&&x>=x1&&x<=x2&&z>=z1&&z<=z2))return 'tracked';
  if(sensors.length===0||sensors.some(source=>!source.current||
    (source.record.roomId===roomId&&source.record.occupancy.value!=='vacant'&&!points.some(point=>point.sensorId===source.record.sensorId))))return 'unavailable';
  return 'none';
}

function object(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}

function point(value:unknown):ApartmentPoint|undefined{
  if(!Array.isArray(value)||value.length!==2)return undefined;
  const a:unknown=value[0],b:unknown=value[1];
  return typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)?[a,b]:undefined;
}

function storageKey(model:ApartmentModel):string{
  return 'bunny.rooms.floor-zones.v1:'+model.calibration.planId;
}

function readStoredZones(model:ApartmentModel):FloorZones{
  const text=window.localStorage.getItem(storageKey(model));
  if(text===null||text.length>4096)return {};
  const value:unknown=JSON.parse(text);
  if(!object(value))return {};
  const zones:FloorZones={};
  for(const id of ZONE_IDS){
    const zone=value[id];
    if(!object(zone))continue;
    const room=model.rooms.find(item=>item.id===zone.roomId),start=point(zone.start),end=point(zone.end);
    if(room===undefined||start===undefined||end===undefined)continue;
    const valid=floorZone(room,start,end);
    if(valid!==undefined)zones[id]=valid;
  }
  return zones;
}

export function readFloorZones(model:ApartmentModel):FloorZones{
  try{return readStoredZones(model);}catch{return {};}
}

/** An empty, completed sync is possible when the first plan was prepared after startup. */
export function sharedZones(model:ApartmentModel,copies:readonly RuntimeCopy[],connected:boolean):ApartmentZonesRecord|undefined{
  const copy=copies.find(item=>item.owner==='bunny/core'&&item.family==='apartment-zones');
  if(!connected||copy?.synced!==true||copy.records.length>1)return undefined;
  if(copy.records.length===0)return {id:'apartment',revision:0,planId:model.calibration.planId,zones:[]};
  return lastZoneRecord(model,copies);
}

/** While disconnected retain names for the unavailable list only. */
export function lastZoneRecord(model:ApartmentModel,copies:readonly RuntimeCopy[]):ApartmentZonesRecord|undefined{
  const {planId}=model.calibration;
  const copy=copies.find(item=>item.owner==='bunny/core'&&item.family==='apartment-zones');
  if(copy?.records.length!==1)return undefined;
  const record=copy.records[0] as ApartmentZonesRecord;
  if(record.planId!==planId||!record.zones.every(zone=>{
    const room=model.rooms.find(item=>item.id===zone.roomId);
    return room!==undefined&&floorZone(room,zone.start,zone.end)!==undefined;
  }))return undefined;
  return record;
}

export function zoneNameError(zones:NamedFloorZone[],id:string,name:string):string{
  const key=(text:string)=>text.normalize('NFKC').trim().toLowerCase();
  if(key(name)===''||[...name.trim()].length>48||/\p{Cc}/u.test(name.trim()))return 'Choose a name between 1 and 48 characters.';
  if(zones.some(item=>item.id!==id&&key(item.name)===key(name)))return 'Choose a different name. This one is in use.';
  return '';
}

export function replaceZone(zones:NamedFloorZone[],id:string,next:NamedFloorZone|undefined):NamedFloorZone[]{
  if(!next)return zones.filter(item=>item.id!==id);
  return zones.some(item=>item.id===id)?zones.map(item=>item.id===id?next:item):[...zones,next];
}

export function sameZones(actual:NamedFloorZone[],expected:NamedFloorZone[]):boolean{
  return actual.length===expected.length&&actual.every((zone,i)=>{
    const other=expected[i];
    return other!==undefined&&zone.id===other.id&&zone.name===other.name&&zone.roomId===other.roomId&&
      zone.start.every((n,k)=>n===other.start[k])&&zone.end.every((n,k)=>n===other.end[k]);
  });
}
