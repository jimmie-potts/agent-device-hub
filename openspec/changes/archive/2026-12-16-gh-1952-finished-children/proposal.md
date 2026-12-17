## Why

[Issue #1952](https://github.com/jimmie-potts/agent-device-hub/issues/1952) reports that a stopped Claude or Codex subagent leaves its parent counting uncertain work. Repeated stops add unread cards even though the hook identifies no completed user turn.

## What Changes

- Let the runtime core recognize a child stop under the reported parent without choosing a turn for either session.
- End the child's work without creating an unread reply or repeating the stop.
- Keep pending attention, earlier notices, parent work and ordinary root completion independent.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` specifies how the runtime handles a known child on an unknown turn and what readers see after the stop.

## Impact

The change uses the existing lifecycle intake, session transaction and shared records consumed by the dashboard and Pixoo. The retained 1.x owner, cross-repository contracts and device writers keep their current interfaces. Existing notices survive. Verify the new observations and restart behavior with synthetic sessions before the Mac batch.
