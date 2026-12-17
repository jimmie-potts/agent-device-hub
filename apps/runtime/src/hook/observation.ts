// What a 2.0 agent hook publishes (Hub #926): the 2.0 `lifecycle` observation that the adapter builds (`adapter.ts`), with
// its routing key and draft.
import {sessionEntityId, type LifecycleObservation} from '@jimmie-potts/event-contracts/v2/families';
import type {Message} from '@jimmie-potts/event-contracts/v2';
import type {Draft} from '@jimmie-potts/sdk';
import {producerSource} from './producer.js';

export const LIFECYCLE_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.0';
export const CLAUDE_QUESTION_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.5';
export const LIFECYCLE_TYPE = 'org.bunny.lifecycle.observed';

/** The edge and core both bind this new hook contract to its converted producer after schema validation. */
export function ownsQuestionDialog(message: Message): boolean {
  if (message.dataschema !== CLAUDE_QUESTION_SCHEMA) return true;
  const {provider, client, hostId, sourceId} = (message.data as LifecycleObservation).identity;
  return message.source === producerSource({provider, client, hostId, sourceId});
}

/** The observation's routing key, `bunny.event.lifecycle.<session id>`, and its draft, whose subject is that session. */
export function lifecycleMessage(observation: LifecycleObservation): {key: string; draft: Draft<LifecycleObservation>} {
  const subject = sessionEntityId(observation.identity);
  const dataschema = 'dialog' in observation.event ? CLAUDE_QUESTION_SCHEMA : LIFECYCLE_SCHEMA;
  return {key: `bunny.event.lifecycle.${subject}`, draft: {kind: 'occurrence', type: LIFECYCLE_TYPE, subject, dataschema, data: observation}};
}
