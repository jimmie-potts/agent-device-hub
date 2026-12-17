## Why

[Hub #2296](https://github.com/jimmie-potts/agent-device-hub/issues/2296) needs a way to distinguish simultaneous terminal approvals. A Mac Codex hook carries no decision ID, while the official terminal UI receives routed requests and matching resolutions.

## What Changes

- Select a single local interactive launch with a private, temporary app server and a passive observer.
- Publish qualified requests through the existing local hook producer. Keep the ordinary CLI and unsupported invocations on native hooks.
- Verify client startup, cancellation, overlapping waits, gaps, shutdown and fallback without an account or a device.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` gains optional observation of the originating terminal UI connection.

## Impact

The Mac launcher in `apps/runtime` uses the existing Codex request matcher, lifecycle publisher, SDK and core. It declares the already locked WebSocket library. No new API, stored state, device changes or host enrollment.
