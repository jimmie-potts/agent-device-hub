## Why

[Hub #2233](https://github.com/jimmie-potts/agent-device-hub/issues/2233) lets the operator inspect a Sky Lite without changing it. Refresh currently rejects complete replies for dark and breathing effects and hides the values it does receive.

## What Changes

Show seven raw settings from one observation and explain when rotation is unavailable. Keep the existing controls, freshness threshold and recovery rules.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `blisslights` shows the complete reply even when the effect prevents rotation changes.

## Impact

The Mac writer, SDK result and state schemas, runtime owner, simulator and dashboard change together. Retain old readings and allow an older helper during rollout. No new credential, polling or hardware authority.
