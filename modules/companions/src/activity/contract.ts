/** Internal input and private document v1. No coordinates, message text, model or device grants. */
export const AREAS = ['couch', 'desk', 'floor'] as const;
export type Area = typeof AREAS[number];
export type Period = {fromAtMs: number; toAtMs: number};
export type Selection = {area: Area; zoneId: string; reports: {sensorId: string; zoneId: string}[]};
export type ActivityConfig = {areas: Selection[]; singleOccupant: boolean};
export type Reference = {
  sensorId: string; revision: number; mappingRevision: number; calibrationRevision: number | null;
  channel: string; receivedAtMs: number; firstReceivedAtMs: number; firstRevision: number;
};
export type Location = {area: Area; zoneId: string};
export type Association = 'one-human' | 'anonymous' | 'assumed-owner' | 'confirmed-owner' | 'other';
export type Posture = 'unknown' | 'sitting' | 'standing' | 'other';
export type Finding = {
  location: Location; occupancy: 'occupied' | 'vacant'; posture: Posture; association: Association;
  basis: 'point' | 'stock-zone' | 'combined' | 'reference' | 'estimate' | 'correction' | 'conversation';
};
export type Evidence = {
  planId: string; floorId: string; zoneRevision: number; areaZones: string[]; ambiguousTargets: boolean; sources: Reference[]; algorithm: string;
};
export type Interval = Period & Finding & {
  schema: 'activity-interval/1.0'; id: string; continuityId: string; revision: number; evidence: Evidence; recordedAtMs: number;
};
export type ActivityEdit = {expectedRevision: number; id: string} & (
  {action: 'delete'} | {action: 'correct'; replacement: Period & Pick<Finding, 'posture' | 'association' | 'occupancy'>}
);
export type Totals = {
  presenceMs: number; reportedPresenceMs: number; estimatedPresenceMs: number; sittingMs: number; estimatedSittingMs: number;
  ownerSittingMs: number; assumedOwnerSittingMs: number; unknownMs: number;
};
export type Session = Period & {id: string; ids: string[]; location: Location; totals: Totals};
export type ActivityDocument = Period & {
  schema: 'activity-history/1.0'; revision: number; timeZone: string; singleOccupant: boolean;
  totals: Totals; byArea: Record<Area, Totals>; sessions: Session[];
  intervals: Interval[]; corrections?: Interval[];
};
