import {maxMinutes} from './timers.js';
import {effectLimit, nameLimit} from './effects.js';
import {MessageValidator, RETRYABLE} from '@jimmie-potts/event-contracts/v2';
import {registerCoreFamilies} from '@jimmie-potts/event-contracts/v2/families';
import {registerDeviceFamilies} from '@jimmie-potts/event-contracts/v2/devices';
import {timerControl, timerWork, timerState, timerResult, actions, effectControl, effectWork, failures, layerState, libraryControl, libraryState, levelControl, levelWork, lightingControl, lightingWork, schema, settingsResult, settingsState, simulatedResult, simulatedState, target} from './contract.js';

const integer = {type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER};
const id = {type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.-]+$'};
const flag = {type: 'boolean'};
function closed(properties: Record<string, object>) {
  return {type: 'object', additionalProperties: false, required: Object.keys(properties), properties};
}
const ticket = closed({epoch: id, sequence: integer});
const common = {resumable: flag, observedAtMs: integer};
const legacy = closed({rotation: {enum: ['rotating', 'paused']}, ...common});
const byte = {type: 'integer', minimum: 0, maximum: 255};
const layers = {red: byte, green: byte, blue: byte, stars: byte};
const motor = {requestId: id, action: {const: 'set-motor'}, motor: {type: 'integer', minimum: 1, maximum: 255}};
const power = {requestId: id, action: {const: 'set-power'}, enabled: flag};
const breathing = {requestId: id, action: {const: 'set-breathing'}, enabled: flag};
const edit = {requestId: id, action: {const: 'apply'}, lighting: closed({...layers, brightness: {type: 'integer', minimum: 1, maximum: 3}})};
const settings = closed({...layers, motor: byte, brightness: byte, breathing: byte});
const readingFields = {rotation: {enum: ['rotating', 'paused', 'unknown']}, ...common, settings};
const current = closed(readingFields);
const simulated = closed({...readingFields, powered: flag});
const minutes = {type: 'integer', minimum: 1, maximum: maxMinutes};
const nullableTime = {oneOf: [integer, {type: 'null'}]};
const timedPower = {powered: flag, timers: closed({enabled: flag, minutes, startedAtMs: nullableTime, wakeAtMs: nullableTime})};
const timed = closed({...readingFields, ...timedPower});
const timerActions = [
  {requestId: id, action: {const: 'set-limit'}, enabled: flag, minutes},
  {requestId: id, action: {const: 'delay-on'}, minutes},
  {requestId: id, action: {const: 'cancel-on'}},
];
const work = {requestId: id, action: {enum: actions}};
const error = closed({error: {oneOf: failures.map(code => closed({code: {const: code}, retryable: {const: RETRYABLE[code]}}))}});
const resultBody = (reading: object) => closed({requestId: id, result: {oneOf: [reading, error]}});
const stateBody = (reading: object, extra = {}) => closed({id: {const: target}, revision: integer, configurationRevision: integer, generation: ticket,
  observationRevision: integer, reading: {oneOf: [reading, {type: 'null'}]}, available: flag, pending: flag, uncertain: flag, simulated: flag, ...extra});
const name = {type: 'string', minLength: 1, maxLength: nameLimit};
const library = {effects: {type: 'array', maxItems: effectLimit, items: closed({name, lighting: edit.lighting})}};
const libraryCommand = {requestId: id, name, expectedConfigurationRevision: integer, expectedGeneration: ticket};
const families = [
  [timerControl, 'command', 'org.bunny.blisslights.control.requested', {oneOf: timerActions.map(action =>
    closed({...action, expectedConfigurationRevision: integer, expectedGeneration: ticket}))}],
  [timerWork, 'command', 'org.bunny.blisslights.work.requested', {oneOf: timerActions.map(action =>
    closed({...action, expected: settings, observedAtMs: integer, expectedPower: closed(timedPower), effectiveAtMs: integer}))}],
  [timerResult, 'occurrence', 'org.bunny.blisslights.result.reported', resultBody(timed)],
  [timerState, 'state', 'org.bunny.blisslights-state.updated', {oneOf:
    [{}, library].flatMap(fields => [stateBody(timed, {simulated: {const: true}, ...fields}),
      stateBody(timed, {simulated: {const: true}, ...fields, previous: closed(layers)})])}],
  [libraryControl, 'command', 'org.bunny.blisslights.control.requested', {oneOf: [
    closed({...libraryCommand, action: {enum: ['save-effect', 'replace-effect']}, lighting: edit.lighting}),
    closed({...libraryCommand, action: {const: 'delete-effect'}}),
  ]}],
  [libraryState, 'state', 'org.bunny.blisslights-state.updated', {oneOf: [
    ...[false, true].flatMap(sim => {
      const fields = {...library, simulated: {const: sim}};
      const readings = sim ? [current, simulated] : [current];
      return [stateBody({oneOf: [legacy, ...readings]}, fields),
        stateBody({oneOf: readings}, {...fields, previous: closed(layers)})];
    }),
  ]}],
  [schema('blisslights-control'), 'command', 'org.bunny.blisslights.control.requested',
    closed({...work, expectedConfigurationRevision: integer, expectedGeneration: ticket})],
  [levelControl, 'command', 'org.bunny.blisslights.control.requested',
    {oneOf: [motor, power].map(edit => closed({...edit, expectedConfigurationRevision: integer, expectedGeneration: ticket}))}],
  [levelWork, 'command', 'org.bunny.blisslights.work.requested',
    {oneOf: [motor, power].map(edit => closed({...edit, expected: settings, observedAtMs: integer}))}],
  [effectControl, 'command', 'org.bunny.blisslights.control.requested',
    closed({...breathing, expectedConfigurationRevision: integer, expectedGeneration: ticket})],
  [effectWork, 'command', 'org.bunny.blisslights.work.requested', closed({...breathing, expected: settings, observedAtMs: integer})],
  [lightingControl, 'command', 'org.bunny.blisslights.control.requested',
    closed({...edit, expectedConfigurationRevision: integer, expectedGeneration: ticket})],
  [lightingWork, 'command', 'org.bunny.blisslights.work.requested', closed({...edit, expected: settings, observedAtMs: integer})],
  [schema('blisslights-work'), 'command', 'org.bunny.blisslights.work.requested', closed(work)],
  [schema('blisslights-result'), 'occurrence', 'org.bunny.blisslights.result.reported', resultBody(legacy)],
  [simulatedResult, 'occurrence', 'org.bunny.blisslights.result.reported', resultBody(simulated)],
  [simulatedState, 'state', 'org.bunny.blisslights-state.updated',
    {oneOf: [stateBody(simulated, {simulated: {const: true}}),
      stateBody(simulated, {simulated: {const: true}, previous: closed(layers)})]}],
  [settingsResult, 'occurrence', 'org.bunny.blisslights.result.reported', resultBody(current)],
  [schema('blisslights-state'), 'state', 'org.bunny.blisslights-state.updated', stateBody(legacy)],
  [layerState, 'state', 'org.bunny.blisslights-state.updated', stateBody(current, {previous: closed(layers)})],
  [settingsState, 'state', 'org.bunny.blisslights-state.updated', stateBody(current)],
] as const;
export const schemas = Object.fromEntries(families.map(([name,,,body]) => [name,
  {$schema: 'https://json-schema.org/draft/2020-12/schema', $id: name, ...body}]));
export function registerFamilies(validator: MessageValidator): void {
  for (const [name, kind, type] of families) {
    const body = schemas[name];
    if (!body) throw new Error('Missing family schema');
    validator.register(name, body, message =>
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
