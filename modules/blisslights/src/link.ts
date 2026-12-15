import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {Sdk, Subscription} from '@jimmie-potts/sdk';
import {lightingWork, owner, resultKey, schema, settingsResult, target, workKey, type Work} from './contract.js';
import {validatorForModule} from './families.js';
import type {Rotation} from './rotation.js';

/** The same handoff serves the simulated writer and the Mac. The responder never retries a lost report. */
export async function serveWriter(sdk: Sdk, writer: Rotation, now: () => number): Promise<Subscription> {
  const validator = validatorForModule();
  let active = false;
  return sdk.respond<Work>(workKey, command => {
    const deadline = Date.parse(command.expiresat ?? '');
    if (command.source !== owner) return errorBody('forbidden');
    if ((command.dataschema !== schema('blisslights-work') && command.dataschema !== lightingWork) || !validator.validate(command).ok) return errorBody('invalid-message');
    if (!Number.isFinite(deadline) || deadline <= now()) return errorBody('expired');
    if (active) return errorBody('unavailable');
    const {action, requestId} = command.data;
    active = true;
    void writer.run(requestId, action === 'apply' ? command.data : action, deadline).then(result => sdk.publish(resultKey, {
      kind: 'occurrence', subject: target, type: 'org.bunny.blisslights.result.reported',
      dataschema: settingsResult, data: {requestId, result: 'code' in result ? errorBody(result.code) : result},
    }, {parent: command})).catch(() => {
      // The owner times out and fences changes. Never publish raw Bluetooth errors.
    }).finally(() => {active = false;});
    return {status: 'accepted'};
  });
}
