import type {Known, Unknown} from './index.js';

export type Tagged<T> = Known<T> | Unknown;
export const POSITION_LIFETIME_MS = 5000;
/** Receipt time only. Initial subscriptions can return old firmware-cached values. */
export type Report<T> = {value: T; receivedAtMs: Tagged<number>};
export type Occupancy = 'occupied' | 'vacant' | 'unknown';
export type Target = {
  slot: number;
  active: Report<Tagged<boolean>>;
  rawMm: {x: Tagged<number>; y: Tagged<number>; xReceivedAtMs: Tagged<number>; yReceivedAtMs: Tagged<number>};
  apartmentMeters: Tagged<{x: number; z: number}>;
  calibrationRevision: Tagged<number>;
};
/** Latest same-connection scalar reports, never a frame, sample-age or identity claim. */
export type PresenceObservation = {
  id: string; sensorId: string; revision: number; roomId: string; mappingRevision: number;
  connection: 'starting' | 'connected' | 'disconnected';
  reason: 'starting' | 'none' | 'unavailable' | 'unsupported-capability' | 'forbidden' | 'invalid-message';
  occupancy: Report<Occupancy>;
  zones: {id: string; roomId: string; value: Occupancy; receivedAtMs: Tagged<number>}[];
  held: Report<Tagged<boolean>>;
  targets: Target[];
};
