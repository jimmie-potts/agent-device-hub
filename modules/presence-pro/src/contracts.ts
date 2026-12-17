import type {Tagged} from '@jimmie-potts/event-contracts/v2/presence-data';
import type {Known, Unknown} from '@jimmie-potts/event-contracts/v2';
import {SCHEMA_BASE} from '@jimmie-potts/event-contracts/v2/errors';

export const FAMILY = 'presence-observation';
export const SCHEMA = `${SCHEMA_BASE}${FAMILY}/2.0`;
export const TYPE = 'org.bunny.presence-observation.updated';
export {PRESENCE_SOURCE as SOURCE, SIGNAL_BATCH_SIZE, SIGNAL_SCHEMA, SIGNAL_TYPE, SIGNAL_UNITS,
  type SignalBatch, type SignalReading, type SignalUnit} from '@jimmie-potts/event-contracts/v2/presence-data';
export const keyOf = (id: string): string => `bunny.state.${FAMILY}.${id}`;
export type {Tagged};
export type {Report, Occupancy, Target, PresenceObservation} from '@jimmie-potts/event-contracts/v2/presence-data';
export const unknown = (): Unknown => ({status: 'unknown'});
export const known = <T>(value: T): Known<T> => ({status: 'known', value});
