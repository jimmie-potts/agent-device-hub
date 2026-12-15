## Why

[Issue #2247](https://github.com/jimmie-potts/agent-device-hub/issues/2247) needs the same operator-defined sensor areas on every Rooms client. A browser currently stores two private rectangles.

## What Changes

- Let an operator name, draw, rename, redraw and remove zones on a prepared apartment.
- Share definitions through the core and let each browser offer its existing local shapes for explicit import.
- Keep placement, anonymous point evidence and reported occupancy separate.

## Capabilities

### Modified Capabilities

- `room-models` changes floor zone editing and persistence.

- `shared-event-contract` defines the private zone record and operator replacement command.

## Impact

The event contracts, core, authenticated gateway and dashboard adopt a guarded layout command and synchronized state under ADR 0012. This additive change needs no changes to sensor firmware or legacy room models.
