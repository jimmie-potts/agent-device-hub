import {Ajv2020} from 'ajv/dist/2020.js';
import {compileOnFirstUse} from './compile-on-first-use.js';
import {MessageValidator, RETRYABLE, type Message} from '@jimmie-potts/event-contracts/v2';
import {registerCoreFamilies} from '@jimmie-potts/event-contracts/v2/families';
import {registerDeviceFamilies} from '@jimmie-potts/event-contracts/v2/devices';
import {controls, families, gestures, schemaOf, typeOf, type ReachyState} from './contracts.js';
const integer = {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER};
const id = {type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.-]+$'};
const ticket = {type: 'object', additionalProperties: false, required: ['epoch', 'sequence'], properties: {epoch: id, sequence: integer}};
const closed = (properties: Record<string, object>, required = Object.keys(properties)): object => ({type: 'object', additionalProperties: false, properties, required});
const nullable = (schema: object): object => ({anyOf: [{type: 'null'}, schema]});
const guards = {requestId: id, expectedConfigurationRevision: integer, expectedGeneration: ticket, heldRequestId: id, recovered: {const: true}};
const command = (extra: Record<string, object>, guarded=false): object => closed({...guards, ...extra}, ['requestId', ...(guarded?['expectedConfigurationRevision','expectedGeneration']:[]), ...Object.keys(extra)]);
export const outcomeSchema = closed({requestId:id,result:{enum:['succeeded','failed','uncertain']},evidence:{enum:['none','transmitted','observed']},error:closed({code:{enum:Object.keys(RETRYABLE)},retryable:{type:'boolean'},requestId:id,traceId:{type:'string',pattern:'^[0-9a-f]{32}$'},detail:{type:'string',minLength:1,maxLength:1024}},['code','retryable'])},['requestId','result','evidence']);
export const stateSchema = {
  type: 'object', additionalProperties: false,
  required: ['id', 'revision', 'configurationRevision', 'generation', 'simulated', 'connection', 'enabled', 'takeover', 'observation', 'active', 'pending', 'held', 'lastOutcome', 'lastTransmission', 'lastRecovery'],
  properties: {
    id, revision: integer, configurationRevision: integer, generation: ticket, simulated: {type: 'boolean'},
    connection: {enum: ['unknown', 'available', 'unavailable', 'stale', 'mismatch']}, enabled: {type: 'boolean'}, takeover: {type: 'boolean'},
    observation: nullable(closed({antennas: {type: 'array', minItems: 2, maxItems: 2, items: {type: 'number'}}, observedAtMs: integer})),
    lastRecovery: nullable(closed({requestId:id,heldRequestId:id})),
    active: nullable(closed({requestId: id, gesture: {enum: gestures}, moveId: nullable(id), automatic: {type: 'boolean'}})),
    pending: {...integer, maximum: 128},
    held: nullable(closed({requestId: id, heldAtMs: integer, moveId: nullable(id)})),
    lastTransmission: {anyOf: [closed({status: {const: 'unknown'}}), closed({status: {const: 'known'}, requestId: id, transmittedAtMs: integer, operationIds: {type:'array', items:id}}, ['status','transmittedAtMs','operationIds'])]},
    lastOutcome: nullable(outcomeSchema),
  },
} as const;
const route = {target: {const: 'mini-lite-usb'}, configurationRevision: integer};
const operation = {...route, operationId: id};
const pose = closed({observedAtMs:integer, antennas:{type:'array',minItems:2,maxItems:2,items:{type:'number'}}});
const proof = closed({task:id,pose:nullable(pose)});
const usbTypes: Record<string, string> = {
  'reachy-usb-endpoint': 'org.bunny.reachy-usb.endpoint.requested',
  'reachy-usb-verify': 'org.bunny.reachy-usb.verify.requested',
  'reachy-usb-work': 'org.bunny.reachy-usb.work.requested',
  'reachy-usb-interrupt': 'org.bunny.reachy-usb.interrupt.requested',
  'reachy-usb-observation': 'org.bunny.reachy-usb.observed',
  'reachy-usb-result': 'org.bunny.reachy-usb.reported',
  'reachy-usb-lost': 'org.bunny.reachy-usb.endpoint-lost',
};
const entries: Record<string, object> = {
  'reachy-usb-endpoint': closed({...route, requestId:id}),
  'reachy-usb-verify': closed({...operation, requestId:id, stage:{type:'integer',minimum:0,maximum:1}}),
  'reachy-usb-work': closed({...operation, requestId:id, gesture:{enum:gestures}, automatic:{type:'boolean'}, deadlineMs:integer}),
  'reachy-usb-interrupt': closed({...operation, requestId:id}),
  'reachy-usb-observation': closed({...route, sequence:integer, observedAtMs:integer, antennas:{type:'array',minItems:2,maxItems:2,items:{type:'number'}}}),
  'reachy-usb-result': closed({...operation, result:{enum:['completed','cancelled','refused','unknown']},
    receipts:{type:'array',maxItems:2,items:proof}, code:nullable({enum:['invalid-state','unavailable','cancelled','expired','uncertain-result']})}),
  'reachy-usb-lost': closed({id}),
  'reachy-gesture': command({gesture: {enum: gestures}},true),
  'reachy-stop': command({},true),
  'reachy-control': command({action: {enum: controls}}),
  'reachy-auto': command({gesture: {enum: ['notice','attention']}, opportunityId: {type:'string',pattern:'^[0-9a-f]{64}$'}, validUntilMs:integer},true),
  'reachy-state': stateSchema,
};
export const reachySchemas = Object.fromEntries(Object.entries(entries).map(([family, body]) =>
  [schemaOf(family), {$schema: 'https://json-schema.org/draft/2020-12/schema', $id: schemaOf(family), ...body}]));
export function registerReachyFamilies(validator: MessageValidator): void {
  for (const [family, body] of Object.entries(reachySchemas)) {
    const name = family.slice('https://bunny.invalid/events/'.length).split('/')[0];
    if (name === undefined) throw new Error('missing Reachy family');
    const usbType = usbTypes[name];
    if (usbType !== undefined) {
      validator.register(family, body, message =>
        message.kind === (usbType.endsWith('.requested') ? 'command' : 'occurrence') && message.type === usbType
          ? undefined : 'USB family kind/type mismatch');
      continue;
    }
    const isCommand = families.some(value => value === name);
    validator.register(family, body, (message: Message) =>
      message.kind !== (isCommand ? 'command' : 'state') || message.type !== (isCommand ? typeOf(name) : 'org.bunny.reachy-state.updated')
        ? 'Reachy family kind/type mismatch' : !isCommand && (typeof message.data !== 'object' || message.data === null || !('id' in message.data) || message.data.id !== message.subject) ? 'Reachy state subject mismatch' : undefined);
  }
}
export function reachyValidator(): MessageValidator {
  const validator = new MessageValidator(); registerCoreFamilies(validator); registerDeviceFamilies(validator); registerReachyFamilies(validator); return validator;
}
export const validState = compileOnFirstUse(() => new Ajv2020({strict: false}).compile<ReachyState>(stateSchema));
