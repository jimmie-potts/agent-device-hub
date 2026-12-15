## Why

[Issue #2262](https://github.com/jimmie-potts/agent-device-hub/issues/2262) calls for correcting a local bias without moving estimates in distant areas. Operators also need the separate readings when Rooms opens.

## What Changes

- Apply an optional bounded local offset to one sensor's apartment projection.
- Start with Sensors visible and retain the combined view when hidden.

## Capabilities

### Modified Capabilities

- `presence-pro-observations` covers private calibration.
- `room-models` covers initial visibility and toggling.

## Impact

The private configuration and Rooms change together. No cross-repository or SDK message changes.
