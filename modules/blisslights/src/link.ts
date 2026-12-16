import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {Sdk, Subscription} from '@jimmie-potts/sdk';
import {effectWork, lightingWork, owner, resultKey, sameEffect, schema, settingsResult, target, workKey, type Reading, type Work} from './contract.js';
import {validatorForModule} from './families.js';
import type {Rotation} from './rotation.js';

/** The same handoff serves the simulated writer and the Mac. The responder never retries a lost report. */
export async function serveWriter(sdk: Sdk, writer: Rotation, now: () => number): Promise<Subscription> {
  const validator = validatorForModule();
  let active = false;
  // A newly connected helper must supply its own observation, even if another
  // enrollment reported exactly the same settings moments earlier.
  let observed: Reading | undefined;
  return sdk.respond<Work>(workKey, command => {
    const deadline = Date.parse(command.expiresat ?? '');
    if (command.source !== owner) return errorBody('forbidden');
    if ((command.dataschema !== schema('blisslights-work') && command.dataschema !== lightingWork && command.dataschema !== effectWork) || !validator.validate(command).ok) return errorBody('invalid-message');
    if (!Number.isFinite(deadline) || deadline <= now()) return errorBody('expired');
    if (active) return errorBody('unavailable');
    const {requestId} = command.data;
    if ('expected' in command.data && (!observed?.settings || observed.observedAtMs !== command.data.observedAtMs ||
        !sameEffect(observed.settings, command.data.expected))) return errorBody('invalid-state');
    observed = undefined;
    active = true;
    void writer.run(requestId, 'expected' in command.data ? command.data : command.data.action, deadline).then(async result => {
      await sdk.publish(resultKey, {
        kind: 'occurrence', subject: target, type: 'org.bunny.blisslights.result.reported',
        dataschema: settingsResult, data: {requestId, result: 'code' in result ? errorBody(result.code) : result},
      }, {parent: command});
      if (!('code' in result)) observed = result;
    }).catch(() => {
      // The owner times out and fences changes. Never publish raw Bluetooth errors.
    }).finally(() => {active = false;});
    return {status: 'accepted'};
  });
}
