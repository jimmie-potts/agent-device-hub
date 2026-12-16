## Why

[Hub #2283](https://github.com/jimmie-potts/agent-device-hub/issues/2283)
needs the transitions and equal repeats the live map can skip. They let
private consumers compare presence filters using the same evidence.

## What Changes

Bind optional stock signals and publish ordered receipts as SDK occurrences.
Keep current positions, authentication, core storage and sensor ownership.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `presence-pro-observations`: preserve selected scalar arrivals in private history.

## Impact

The existing Mac runtime consumes the new module schema. History grows with
arrivals. Tests use synthetic reports. Installation remains separate.
