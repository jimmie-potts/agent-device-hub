## Why

[Issue #2312](https://github.com/jimmie-potts/agent-device-hub/issues/2312) covers a Codex goal that continues automatically after a successful turn. Codex emits the next server start without a prompt hook. Readers can keep showing the previous completion while Codex is working.

## What Changes

- Recognize the transition on the enrolled Desktop connection and bind it to the existing root session.
- Check the predecessor again in the core when the observation arrives. Reject late starts that could replace newer work.
- Handle a matching terminal notification when Codex fails or interrupts the continuation without a terminal hook.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` observes automatic Codex continuations on the selected Desktop connection.
- `shared-event-contract` carries the generation and previous turn in a closed lifecycle version.
- `bunny-runtime` checks the transition against the authoritative session before applying it.

## Impact

Only the runtime, the local observer and shared event contracts change. Existing prompts, approvals, reads and devices keep their contracts. No separate service, new credential, cross-repository change or storage migration is needed.
