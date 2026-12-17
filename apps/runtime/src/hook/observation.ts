// Hook and observer lifecycle publications share a session key and a converted producer identity.
import {sessionEntityId, type LifecycleObservation} from '@jimmie-potts/event-contracts/v2/families';
import type {Message} from '@jimmie-potts/event-contracts/v2';
import type {Draft} from '@jimmie-potts/sdk';
import {producerSource} from './producer.js';

export const LIFECYCLE_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.0';
export const CLAUDE_QUESTION_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.5';
export const CODEX_CONTINUATION_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.6';
export const CODEX_RESUME_SCHEMA = 'https://bunny.invalid/events/lifecycle/2.7';
export const LIFECYCLE_TYPE = 'org.bunny.lifecycle.observed';

/** The edge and core bind these observations to the converted hook producer after schema validation. */
export function ownsBoundLifecycle(message: Message): boolean {
  if (message.dataschema !== CLAUDE_QUESTION_SCHEMA && message.dataschema !== CODEX_CONTINUATION_SCHEMA && message.dataschema !== CODEX_RESUME_SCHEMA) return true;
  const {provider, client, hostId, sourceId} = (message.data as LifecycleObservation).identity;
  return message.source === producerSource({provider, client, hostId, sourceId});
}

/** The observation's routing key, `bunny.event.lifecycle.<session id>`, and its draft, whose subject is that session. */
export function lifecycleMessage(observation: LifecycleObservation): {key: string; draft: Draft<LifecycleObservation>} {
  const subject = sessionEntityId(observation.identity);
  const dataschema = 'resume' in observation.event ? CODEX_RESUME_SCHEMA :
    'continuation' in observation.event ? CODEX_CONTINUATION_SCHEMA :
    'dialog' in observation.event ? CLAUDE_QUESTION_SCHEMA : LIFECYCLE_SCHEMA;
  return {key: `bunny.event.lifecycle.${subject}`, draft: {kind: 'occurrence', type: LIFECYCLE_TYPE, subject, dataschema, data: observation}};
}
