/** Internal input and private document v1. No coordinates, message text, model or device grants. */
export const BASE_AREAS = ['couch', 'desk', 'floor'] as const;
export const AREAS = [...BASE_AREAS, 'kitchen'] as const;
export const ACTIVITIES = ['stationary', 'passing', 'preparing', 'cooking', 'waiting', 'cleaning', 'visiting'] as const;
export type Activity = typeof ACTIVITIES[number];
export type Purpose = 'calibration' | 'evaluation';
export type MapSelection = {planId: string; floorId: string; zoneRevision: number};
export type CoverageTotals = {reportedMs: number; vacantMs: number; conflictingMs: number; missingMs: number};
export type Band = Period & {kind: keyof CoverageTotals};
export type Label = {
  coverage: CoverageTotals; spans: Band[];
  author: 'operator'; source: 'manual'; activity: Activity; purpose: Purpose; uncertaintyMs: number;
};
export type LabelInput = Period & {
  action: 'label'; id: string; expectedRevision: number; selection: MapSelection; zoneId: string;
  activity: Activity | 'cooking-wait'; purpose: Purpose; uncertaintyMs: number; posture: Posture; association: Exclude<Association, 'assumed-owner'>;
};
export const cookingWait = 'manual-cooking-wait-v1';
/** The existing stored waiting label remains readable by prior releases. */
export function activityOf(row: LabelSummary): LabelInput['activity'] {
  return row.label.activity === 'waiting' && row.evidence.algorithm === cookingWait ? 'cooking-wait' : row.label.activity;
}
export type LabelView = {
  schema: 'activity-labels/1.0'; revision: number; historyRevision: number; nowMs: number; timeZone: string;
  selection: MapSelection | null; zones: (Location & {name: string})[]; records: LabelSummary[]; more: boolean;
};
export type LabelSummary = Omit<Interval, 'label'> & {label: Omit<Label, 'spans'>};
export type LabeledInterval = Interval & {label: Label};
export type Coverage = Period & CoverageTotals & {schema: 'activity-coverage/1.0'; zoneId: string; selection: MapSelection};
export type Area = typeof AREAS[number];
export type Period = {fromAtMs: number; toAtMs: number};
export const workAreas = ['preparation', 'sink', 'refrigerator', 'stove'] as const;
export type WorkArea = typeof workAreas[number];
export type Selection = {area: Area; zoneId: string; workArea?: WorkArea; reports: {sensorId: string; zoneId: string}[]};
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
export type Parameters = {settleMs: number; maxGapMs: number; insetMeters: number; jumpMeters: number; speedMps: number; median: boolean};
export const endings = ['departure', 'jump', 'expiry', 'clock', 'loss', 'revision', 'conflict', 'source', 'continued', 'posture'] as const;
export type Ending = typeof endings[number];
export type Link = {sensorId: string; channel: string; runId: string; connection: number; firstSequence: number; sequence: number};
export type Evidence = {
  filter?: {primary: string; parameters: Parameters; reason: Ending; links: Link[]};
  visual?: {camera: 'reachy' | 'pc'; sampledAtMs: number; receivedAtMs: number; expiresAtMs: number};
  planId: string; floorId: string; zoneRevision: number; kitchenSelected?: true; areaZones: string[]; ambiguousTargets: boolean; sources: Reference[]; algorithm: string;
};
export type Interval = Period & Finding & {
  schema: 'activity-interval/1.0'; label?: Label; id: string; continuityId: string; revision: number; evidence: Evidence; recordedAtMs: number;
};
export type ActivityEdit = {expectedRevision: number; id: string} & (
  {action: 'delete'} | {action: 'correct'; replacement: Period & Pick<Finding, 'posture' | 'association' | 'occupancy'>}
);
export type Totals = {
  presenceMs: number; reportedPresenceMs: number; estimatedPresenceMs: number; sittingMs: number; estimatedSittingMs: number;
  ownerSittingMs: number; assumedOwnerSittingMs: number; unknownMs: number;
};
export type Session = Period & {id: string; ids: string[]; location: Location; totals: Totals};
export type MeasuredSpan = Period & {ids: string[]};
export type ActivityMeasures = Period & {
  schema: 'activity-measures/1.0'; timeZone: string; revision: number;
  places: Record<typeof BASE_AREAS[number], Totals>;
  inputs: (Pick<Interval, 'id' | 'revision' | 'basis' | 'association'> &
    {activity?: LabelInput['activity']; uncertaintyMs?: number})[];
  kitchen: {
    presenceMs: number; reportedMs: number; vacantMs: number; conflictingMs: number; unknownMs: number;
    visits: (MeasuredSpan & {kind: 'passing' | 'lingering' | 'short-visit'})[];
  };
  cooking: {
    activeMs: number; elapsedMs: number; ownerActiveMs: number; ownerElapsedMs: number;
    status: 'supported' | 'unknown' | 'excluded'; conflictingMs: number; unknownMs: number;
    sessions: (MeasuredSpan & {activeMs: number; waitMs: number})[];
  };
  pacing: {
    algorithm: 'alternating-path-v1'; status: 'estimated' | 'no-pattern' | 'unknown';
    paths: (MeasuredSpan & {revisions: number[]})[]; estimatedMs: number; coveredMs: number; unknownMs: number;
  };
};
export type ActivityDocument = Period & {
  schema: 'activity-history/1.0'; mode?: 'filtered'; revision: number; timeZone: string; singleOccupant: boolean;
  totals: Totals; byArea: Record<Area, Totals>; sessions: Session[];
  intervals: Interval[]; corrections?: Interval[];
};
