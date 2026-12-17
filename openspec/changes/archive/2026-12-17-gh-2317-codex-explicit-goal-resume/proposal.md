## Why

[Issue #2317](https://github.com/jimmie-potts/agent-device-hub/issues/2317) covers an explicit goal resume without a prompt. The server starts a new turn while readers can still show the previous completion, an idle root or no session.

## What Changes

- Correlate a Desktop activation with the same connection's loaded root and fresh native turn.
- Use the existing continuation path when the owner has a matching completed predecessor. Qualify a fresh root separately across a restart.
- Keep prompted turns, permissions, reads and completion notices with their current owners.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` observes explicit activation and terminal evidence.
- `shared-event-contract` binds fresh resume observations to the local Codex source.
- `bunny-runtime` admits a resume without replacing another turn or clearing a wait.

## Impact

The Mac observer, runtime and shared lifecycle contract change within this repository. Existing clients and device readers retain their contracts. This requires no additional service, credential or storage migration.
