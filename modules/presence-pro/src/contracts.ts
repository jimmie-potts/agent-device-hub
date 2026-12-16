import type {Tagged} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Known, Unknown} from '@jimmie-potts/event-contracts/v2';
import {SCHEMA_BASE} from '@jimmie-potts/event-contracts/v2/errors';

export const FAMILY = 'presence-observation';
export const SCHEMA = `${SCHEMA_BASE}${FAMILY}/2.0`;
export const TYPE = 'org.bunny.presence-observation.updated';
export const SOURCE = 'bunny/modules/presence-pro';
export const keyOf = (id: string): string => `bunny.state.${FAMILY}.${id}`;
export type {Tagged};
export type {Report, Occupancy, Target, PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
export const unknown = (): Unknown => ({status: 'unknown'});
export const known = <T>(value: T): Known<T> => ({status: 'known', value});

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
