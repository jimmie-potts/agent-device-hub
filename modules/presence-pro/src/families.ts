import {MessageValidator, SCHEMA_BASE, type Message} from '@jimmie-potts/event-contracts/v2';
import {registerCoreFamilies} from '@jimmie-potts/event-contracts/v2/families';
import {FAMILY, SCHEMA, SIGNAL_BATCH_SIZE, SIGNAL_SCHEMA, SIGNAL_TYPE, SIGNAL_UNITS, SOURCE, TYPE, type PresenceObservation, type SignalBatch} from './contracts.js';

const block = (name: string): object => ({$ref: `${SCHEMA_BASE}blocks/2.0#/$defs/${name}`});
const closed = (properties: Record<string, object>): object => ({type: 'object', additionalProperties: false, required: Object.keys(properties), properties});
const tagged = (value: object): object => ({oneOf: [closed({status: {const: 'unknown'}}), closed({status: {const: 'known'}, value})]});
const number = {type: 'number', minimum: -1e9, maximum: 1e9};
const instant = tagged(block('instantMs'));
const occupancy = {enum: ['occupied', 'vacant', 'unknown']};
const report = (value: object): object => closed({value, receivedAtMs: instant});
const target = closed({slot: {type: 'integer', minimum: 1, maximum: 3}, active: report(tagged({type: 'boolean'})),
  rawMm: closed({x: tagged(number), y: tagged(number), xReceivedAtMs: instant, yReceivedAtMs: instant}),
  apartmentMeters: tagged(closed({x: number, z: number})), calibrationRevision: tagged(block('revision'))});
const body = closed({id: block('id'), sensorId: block('id'), revision: block('revision'), roomId: block('id'), mappingRevision: block('revision'),
  connection: {enum: ['starting', 'connected', 'disconnected']}, reason: {enum: ['starting', 'none', 'unavailable', 'unsupported-capability', 'forbidden', 'invalid-message']},
  occupancy: report(occupancy), held: report(tagged({type: 'boolean'})),
  zones: {type: 'array', maxItems: 4, items: closed({id: block('id'), roomId: block('id'), value: occupancy, receivedAtMs: instant})},
  targets: {type: 'array', maxItems: 3, items: target}});
const channel = {type: 'string', maxLength: 133,
  pattern: '^(occupancy|held|pir|static|tracking|mmwave|zone-[a-z0-9]+(-[a-z0-9]+)*|target-[123]-(active|x|y|speed|distance|angle|resolution))$'};
const receipt = {channel, receivedAtMs: block('instantMs'), possiblyCached: {type: 'boolean'}, unit: {enum: SIGNAL_UNITS}};
const signals = closed({
  sensorId: block('id'), runId: {type: 'string', pattern: '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'},
  connection: block('revision'), mappingRevision: block('revision'), calibrationRevision: tagged(block('revision')),
  configured: {type: 'array', minItems: 1, maxItems: 31, uniqueItems: true, items: channel},
  sequence: block('revision'), receivedAtMs: block('instantMs'), dropped: {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER},
  event: {enum: ['readings', 'connected', 'disconnected']},
  readings: {type: 'array', maxItems: SIGNAL_BATCH_SIZE, items: {oneOf: [
    closed({...receipt, status: {enum: ['missing', 'invalid']}}),
    closed({...receipt, status: {const: 'reported'}, value: {oneOf: [number, {type: 'boolean'}]}}),
  ]}},
});
export const presenceSchemas: Readonly<Record<string, object>> = {
  [SCHEMA]: {$schema: 'https://json-schema.org/draft/2020-12/schema', $id: SCHEMA, ...body},
  [SIGNAL_SCHEMA]: {$schema: 'https://json-schema.org/draft/2020-12/schema', $id: SIGNAL_SCHEMA, ...signals},
};
export function registerPresenceFamilies(validator: MessageValidator): void {
  validator.register(SIGNAL_SCHEMA, presenceSchemas[SIGNAL_SCHEMA] as object, (message: Message) => {
    const batch = message.data as unknown as SignalBatch;
    if (message.kind !== 'occurrence' || message.type !== SIGNAL_TYPE || message.source !== SOURCE || message.subject !== batch.sensorId) return 'signal identity mismatch';
    if ((batch.event === 'readings') !== (batch.readings.length > 0) || !batch.configured.includes('occupancy')) return 'invalid signal batch';
    for (const item of batch.readings) {
      const binary = !item.channel.startsWith('target-') || item.channel.endsWith('-active');
      if (!batch.configured.includes(item.channel) || binary !== (item.unit === 'binary')
        || item.status === 'reported' && binary !== (typeof item.value === 'boolean')) return 'signal binding mismatch';
    }
    return undefined;
  });
  validator.register(SCHEMA, presenceSchemas[SCHEMA] as object, (message: Message) => {
    const state = message.data as unknown as PresenceObservation;
    if (message.kind !== 'state' || message.type !== TYPE || message.source !== SOURCE || message.subject !== state.id || state.id !== state.sensorId) return 'presence owner/kind/type/identity mismatch';
    if (new Set(state.targets.map(target => target.slot)).size !== state.targets.length || new Set(state.zones.map(zone => zone.id)).size !== state.zones.length) return 'presence duplicate slot or zone';
    if (state.connection !== 'connected' && (state.occupancy.value !== 'unknown' || state.held.value.status !== 'unknown'
      || state.zones.some(zone => zone.value !== 'unknown') || state.targets.some(target => target.active.value.status !== 'unknown' || target.rawMm.x.status !== 'unknown' || target.rawMm.y.status !== 'unknown' || target.apartmentMeters.status !== 'unknown'))) return 'disconnected presence contains live values';
    for (const target of state.targets) if (target.apartmentMeters.status === 'known' && (target.active.value.status !== 'known' || !target.active.value.value
      || target.rawMm.x.status !== 'known' || target.rawMm.y.status !== 'known' || target.rawMm.x.value === 0 && target.rawMm.y.value === 0 || target.calibrationRevision.status !== 'known')) return 'presence point lacks reported evidence';
    return undefined;
  });
}
export function presenceValidator(): MessageValidator {
  const validator = new MessageValidator();
  registerCoreFamilies(validator);
  registerPresenceFamilies(validator);
  return validator;
}
/** Existing history supports numeric object leaves; array and hold receipts remain ordinary history changes. */
export const bookkeeping = {[FAMILY]: ['/occupancy/receivedAtMs/value']};
