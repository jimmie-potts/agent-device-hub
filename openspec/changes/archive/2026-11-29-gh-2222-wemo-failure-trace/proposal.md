## Why

Issue [#2222](https://github.com/jimmie-potts/agent-device-hub/issues/2222) tracks a diagnostic gap. A lost Wemo power response leaves a durable uncertain outcome, but the private trace cannot locate the failure in the local SOAP path.

## What Changes

- Record the observed phase and bounded failure reason on the existing private power trace.
- Qualify the source with a loopback SOAP simulator and the runtime exporter. Preserve public receipts and uncertainty holds.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bunny-wemo`: Explain failed power attempts without changing their effect semantics.
- `shared-observability-contract`: Register Wemo failure details in profile 1.13.

## Impact

The Wemo module produces one additional private span on failure. The observability artifact adds one compatible profile. No event payload, writer, release or recovery authority changes.
