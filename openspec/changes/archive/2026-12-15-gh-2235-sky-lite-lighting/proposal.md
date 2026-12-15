## Why

[Hub #2235](https://github.com/jimmie-potts/agent-device-hub/issues/2235) and [Hub #2236](https://github.com/jimmie-potts/agent-device-hub/issues/2236) change the same Sky Lite effect. The operator needs to choose color, brightness and stars without overwriting motion or an intervening change.

## What Changes

Edit one draft and apply it once. Keep the fixed star color, allow independent channel selection and refuse darkness, zero brightness and unsupported effects. Check the entire reading before and after a write. Do not claim a power state or percentage scale.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `blisslights` adds verified manual lighting edits alongside rotation.

## Impact

The dashboard, gateway, runtime owner, SDK family registrations, simulator and sole Mac writer share the existing tracked request path. Keep existing clients and rotation actions compatible. No credential or enrollment migration.
