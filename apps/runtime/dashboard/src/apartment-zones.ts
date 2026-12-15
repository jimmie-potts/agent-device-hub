import type {ApartmentZonesRecord,NamedFloorZone} from '@jimmie-potts/event-contracts/v2/families';
import type {RuntimeCopy} from './runtime-feeds.ts';
import {apartmentContainsShape,type ApartmentModel,type ApartmentPoint,type ApartmentRoom} from '../../src/apartment-model.ts';
import type {ApartmentMapPoint,PresencePoint,PresenceSensor} from './apartment-presence.ts';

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

function contains(zone:FloorZone,{roomId,position:[x,,z]}:ApartmentMapPoint):boolean{
  const {start:[x1,z1],end:[x2,z2]}=zone;
  return zone.roomId===roomId&&x>=x1&&x<=x2&&z>=z1&&z<=z2;
}

/** Resolve a disagreement only if exactly one device wins at its own position. */
export function automaticPoints(points:readonly PresencePoint[],zones:readonly NamedFloorZone[]):readonly PresencePoint[]{
  const [first,second]=points;
  if(points.length!==2||!first||!second||first.sensorId===second.sensorId)return points;
  const winners:PresencePoint[]=[];
  for(const point of points){
    const choices=new Set(zones.filter(zone=>zone.preferredSensorId!=null&&contains(zone,point)).map(zone=>zone.preferredSensorId));
    if(choices.size>1)return points;
    if(choices.has(point.sensorId))winners.push(point);
  }
  return winners.length===1?winners:points;
}

export function zoneTracking(zone:FloorZone,points:readonly ApartmentMapPoint[],sensors:readonly PresenceSensor[]):ZoneTracking{
  if(points.some(point=>contains(zone,point)))return 'tracked';
  if(sensors.length===0||sensors.some(source=>!source.current||
    (source.record.roomId===zone.roomId&&source.record.occupancy.value!=='vacant'&&!source.slots.some(slot=>slot.point!==undefined))))return 'unavailable';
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

/** A new plan needs a real revision-zero record. An empty copy is unavailable. */
export function sharedZones(model:ApartmentModel,copies:readonly RuntimeCopy[],connected:boolean,floorId:string):ApartmentZonesRecord|undefined{
  const copy=copies.find(item=>item.owner==='bunny/core'&&item.family==='apartment-zones');
  if(!connected||copy?.synced!==true)return undefined;
  return lastZoneRecord(model,copies,floorId);
}

/** While disconnected retain names for the unavailable list only. */
export function lastZoneRecord(model:ApartmentModel,copies:readonly RuntimeCopy[],floorId:string):ApartmentZonesRecord|undefined{
  const {planId}=model.calibration;
  const copy=copies.find(item=>item.owner==='bunny/core'&&item.family==='apartment-zones');
  if(copy?.records.length!==1)return undefined;
  const record=copy.records[0] as ApartmentZonesRecord;
  if(record.planId!==planId||record.floorId!==floorId||!record.zones.every(zone=>{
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

function sameFootprint(a:FloorZone,b:FloorZone):boolean{
  return a.roomId===b.roomId&&a.start.every((n,k)=>n===b.start[k])&&a.end.every((n,k)=>n===b.end[k]);
}

/** Legacy browser saves have neither a stable ID nor a source preference. */
export function matchesLegacyZone(zone:NamedFloorZone,name:string,local:FloorZone):boolean{
  return zone.name===name&&sameFootprint(zone,local);
}

export function sameZones(actual:NamedFloorZone[],expected:NamedFloorZone[]):boolean{
  return actual.length===expected.length&&actual.every((zone,i)=>{
    const other=expected[i];
    return other!==undefined&&zone.id===other.id&&zone.name===other.name&&sameFootprint(zone,other)&&
      (zone.preferredSensorId??null)===(other.preferredSensorId??null);
  });
}
