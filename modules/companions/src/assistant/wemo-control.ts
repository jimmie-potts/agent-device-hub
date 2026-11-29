import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {ASSISTANT_WEMO_OWNER, type AssistantDeviceAction} from '@jimmie-potts/event-contracts/v2/assistant';
import type {DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import {deviceLabel} from './devices.js';
import {controlReferenceSnapshot, parseControlSelection, resolveModelControl, type ControlReference, type ModelControlProof, type ModelControlScope} from './model-control.js';

const MAX_PLUGS = 2;

export function wemoControlReference(device: DeviceRecord, allowed: boolean): ControlReference {
  return {id: device.id, label: deviceLabel(device), allowed, eligible: false, binding: JSON.stringify([device.configurationRevision,
    device.generation.epoch, device.generation.sequence, device.capabilities.power.supported])};
}

// Registry order and a sibling's writer generation do not identify the selected plug.
export function wemoSelectionSnapshot(scope: ModelControlScope): string {
  const candidates = scope.references.map(({id, label, allowed, eligible}) => JSON.stringify([id, label, allowed, eligible]));
  return createHash('sha256').update(JSON.stringify(candidates.sort())).digest('hex');
}

export function sameWemoBindings(saved: ModelControlProof, scope: ModelControlScope): boolean {
  return isDeepStrictEqual(saved.references.map(({snapshot}) => snapshot).sort(),
    scope.references.map(controlReferenceSnapshot).sort());
}

export function resolveWemoControl(scope: ModelControlScope, input: Readonly<Record<string, unknown>>) {
  const selection = parseControlSelection(input, MAX_PLUGS);
  if (selection === undefined || typeof input.on !== 'boolean' || Object.keys(input).length !== 4) {
    return {kind: 'refused', code: 'invalid-request'} as const;
  }
  return resolveModelControl(scope, {requestId: scope.request.id, selection, settings: input.on}, true, MAX_PLUGS);
}

export function planWemoPower(device: DeviceRecord, on: boolean): AssistantDeviceAction {
  return {family: 'power-set', owner: ASSISTANT_WEMO_OWNER, target: device.id, data: {on,
    expectedConfigurationRevision: device.configurationRevision, expectedGeneration: device.generation}};
}
