## Why

[Issue #2276](https://github.com/jimmie-potts/agent-device-hub/issues/2276) needs an answered Codex prompt to disappear while another stays visible. The permission hook runs before review and cannot identify a decision. The existing Mac observer can see each routed request and resolution on the original connection.

## What Changes

- Let the operator enroll the existing local lifecycle producer alongside Desktop read receipts.
- Report only requests routed to the user and resolve each by its original identity. Keep automatic reviews out of the human queue.
- Keep the pre-review hook for unobserved launches. Suppress a duplicate hint only for the selected native process with working observation.
- Preserve ambiguous waits and native byte forwarding when observation fails.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` gains passive Desktop request correlation and selection between the anonymous permission hook and the enrolled observer.

## Impact

The Mac launcher, observer and local hook reuse lifecycle/2.0, the SDK and the core session owner. The dashboard and devices keep their existing session readers. No cross-repository contract, stored format, personal setting, app file or permission policy changes. Installed activation is separate.
