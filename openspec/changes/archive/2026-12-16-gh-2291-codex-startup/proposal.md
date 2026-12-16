## Why

[Issue #2291](https://github.com/jimmie-potts/agent-device-hub/issues/2291) needs a single Mac launch that also tells the owner whether the active Codex connection has monitoring. The existing preflight checks files. An already running app can keep its previous connection.

## What Changes

- Offer one launch or reactivation through macOS, with a bounded check for observation on the selected application.
- Report initialization, SDK acceptance and degraded coverage separately. Keep ordinary launches available and preserve the receipt producer.
- Leave the core's sign-in behavior and existing agent permissions alone.

## Capabilities

### New Capabilities

### Modified Capabilities

- `runtime-agent-hooks` gains a local launch and observation check for Mac Codex.

## Impact

The host launcher, its synthetic tests and the runtime guide change. The observer supplies advisory process titles. Neither shared messages nor external repository contracts change. No service, enrollment, app or device change occurs while verifying the source.
