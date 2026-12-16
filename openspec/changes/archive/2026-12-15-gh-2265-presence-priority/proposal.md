## Why

[Issue #2265](https://github.com/jimmie-potts/agent-device-hub/issues/2265) addresses duplicate and lingering positions on the floor plan. Two devices may agree in one area and disagree in another.

## What Changes

Add automatic selection, shared zone preferences and expiry for live points. Keep individual reports available for inspection. Leave device configuration, occupancy and identity alone.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `room-models` selects live markers and drives the tracking cues from that selection.
- `shared-event-contract` carries an optional preferred source through the existing zone command and state.

## Impact

The dashboard, runtime gateway, core and event contracts ship together. No external repository changes or device commands.
