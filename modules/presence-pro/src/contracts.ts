import type {Known, Unknown} from '@jimmie-potts/event-contracts/v2';
import {SCHEMA_BASE} from '@jimmie-potts/event-contracts/v2/errors';

export const FAMILY = 'presence-observation';
export const SCHEMA = `${SCHEMA_BASE}${FAMILY}/2.0`;
export const TYPE = 'org.bunny.presence-observation.updated';
export const SOURCE = 'bunny/modules/presence-pro';
export const keyOf = (id: string): string => `bunny.state.${FAMILY}.${id}`;
export type Tagged<T> = Known<T> | Unknown;
export const unknown = (): Unknown => ({status: 'unknown'});
export const known = <T>(value: T): Known<T> => ({status: 'known', value});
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

/** Ordered private evidence. Only the map family above participates in state sync. */
export const SIGNAL_SCHEMA = `${SCHEMA_BASE}presence-signals/2.0`;
export const SIGNAL_TYPE = 'org.bunny.presence-signals.observed';
export const SIGNAL_BATCH_SIZE = 32;
export const SIGNAL_UNITS = ['binary', 'mm', 'cm', 'm', 'mm/s', 'cm/s', 'm/s', '°', 'deg', 'unknown'] as const;
export type SignalUnit = typeof SIGNAL_UNITS[number];
export type SignalReading = {
  channel: string;
  receivedAtMs: number;
  possiblyCached: boolean;
  unit: SignalUnit;
} & ({status: 'reported'; value: boolean | number} | {status: 'invalid' | 'missing'});
export type SignalBatch = {
  sensorId: string;
  runId: string;
  connection: number;
  mappingRevision: number;
  calibrationRevision: Tagged<number>;
  configured: string[];
  sequence: number;
  receivedAtMs: number;
  dropped: number;
  event: 'readings' | 'connected' | 'disconnected';
  readings: SignalReading[];
};
