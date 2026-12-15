## Why

[Hub #622](https://github.com/jimmie-potts/agent-device-hub/issues/622) needs a way for the Mac runtime to reach one explicitly selected USB Mini Lite. The simulator must continue to reject hardware. The [reviewed route](https://github.com/jimmie-potts/agent-device-hub/issues/627#issuecomment-6585454054) keeps the vendor daemon on the Mac.

## What Changes

- Add a restricted physical configuration, Mac helper, private USB identity check, live observations and bounded gesture handling. Stop must reach the helper while it is executing.
- Preserve the simulator, dashboard command tracking and read-only status. Keep physical verification separate.

## Capabilities

### New Capabilities

### Modified Capabilities

- `bunny-reachy` adds a distinct physical route.
- `bunny-sdk` supports an independently queued interrupt on a connection-bound endpoint.
- `bunny-runtime` admits a dedicated local robot helper role.

## Impact

Reachy module, Mac helper, SDK remote transport, gateway grants, container startup and their tests. No daemon lifecycle, hardware activation, media, speech or firmware management.
