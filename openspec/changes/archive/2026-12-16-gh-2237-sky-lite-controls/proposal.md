## Why

The operator wants to adjust the reported Sky Lite motor level during ordinary use. Current evidence cannot distinguish hardware standby from darkness. The disposable projector can exercise an independent power signal.

## What Changes

- Add explicit motor level changes to a moving steady effect.
- Model standby and wake in the simulator only. Preserve the effect across both.
- Keep the existing Pause, Resume and recovery behavior.

## Capabilities

### New Capabilities

### Modified Capabilities

- `blisslights` - Verify motor level separately from speed and keep simulated power isolated from the Mac.

## Impact

#2237 and #2234 share the browser gateway, module, writer, simulator and operator page. Only the shipped simulator adds a table to retain its settings and power across restarts. Production storage and Bluetooth power support are unchanged.
