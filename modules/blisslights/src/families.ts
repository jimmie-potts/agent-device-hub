import {MessageValidator, RETRYABLE} from '@jimmie-potts/event-contracts/v2';
import {registerCoreFamilies} from '@jimmie-potts/event-contracts/v2/families';
import {registerDeviceFamilies} from '@jimmie-potts/event-contracts/v2/devices';
import {actions, failures, schema, target} from './contract.js';

const integer = {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER};
const id = {type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.-]+$'};
const flag = {type: 'boolean'};
function closed(properties: Record<string, object>) {
  return {type: 'object', additionalProperties: false, required: Object.keys(properties), properties};
}
const ticket = closed({epoch: id, sequence: integer});
const reading = closed({rotation: {enum: ['rotating', 'paused']}, resumable: flag, observedAtMs: integer});
const work = {requestId: id, action: {enum: actions}};
const families = [
  ['blisslights-control', 'command', 'org.bunny.blisslights.control.requested',
    closed({...work, expectedConfigurationRevision: integer, expectedGeneration: ticket})],
  ['blisslights-work', 'command', 'org.bunny.blisslights.work.requested', closed(work)],
  ['blisslights-result', 'occurrence', 'org.bunny.blisslights.result.reported',
    closed({requestId: id, result: {oneOf: [reading, closed({error: {oneOf: failures.map(code =>
      closed({code: {const: code}, retryable: {const: RETRYABLE[code]}}))}})]}})],
  ['blisslights-state', 'state', 'org.bunny.blisslights-state.updated',
    closed({id: {const: target}, revision: integer, configurationRevision: integer, generation: ticket,
      observationRevision: integer, reading: {oneOf: [reading, {type: 'null'}]}, available: flag, pending: flag, uncertain: flag, simulated: flag})],
] as const;
export const schemas = Object.fromEntries(families.map(([name,,,body]) => [schema(name),
  {$schema: 'https://json-schema.org/draft/2020-12/schema', $id: schema(name), ...body}]));
export function registerFamilies(validator: MessageValidator): void {
  for (const [name, kind, type] of families) {
    const body = schemas[schema(name)];
    if (!body) throw new Error('Missing family schema');
    validator.register(schema(name), body, message =>
      message.kind === kind && message.type === type && message.subject === target ? undefined : 'Invalid Sky Lite envelope');
  }
}
export function validatorForModule(): MessageValidator {
  const validator = new MessageValidator();
  registerCoreFamilies(validator);
  registerDeviceFamilies(validator);
  registerFamilies(validator);
  return validator;
}
