## Why

[Issue #2224](https://github.com/jimmie-potts/agent-device-hub/issues/2224) lets an operator check and pause one Sky Lite 2.0 from the dashboard. The projector replaces a whole effect on each write. Losing a reply can leave it paused.

## What Changes

- Add an opt-in device module and a Mac helper with one private enrollment.
- Show observation age and allow explicit refresh, pause and verified resume.
- Refuse unsupported or unstable settings and preserve uncertainty after interruption.

## Capabilities

### New Capabilities

- `blisslights`: Observe rotation and change only the motor on a qualified effect.

### Modified Capabilities

None.

## Impact

The runtime gateway grants a dedicated helper access to two SDK keys. The module owns the device record, command ledger and dashboard page. No external repository contract changes. Hardware and installation require separate acceptance.
