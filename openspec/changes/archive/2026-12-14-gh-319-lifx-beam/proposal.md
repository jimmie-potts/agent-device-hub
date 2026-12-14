## Why

[Hub #319](https://github.com/jimmie-potts/agent-device-hub/issues/319) needs manual control of the [qualified Beam](https://github.com/jimmie-potts/agent-device-hub/issues/319#issuecomment-7702791109). The current brightness command would replace a multicolor pattern with a single color.

## What Changes

Qualify vendor 1 product 38 on firmware 2.90. Expose manual power, brightness, color and temperature. Scale a fresh zone reading in the existing queue. Keep automatic status disabled for the Beam.

## Capabilities

### New Capabilities

### Modified Capabilities

- `lifx-module` gains manual Beam controls and multizone capability reporting.

## Impact

The runtime module owns the protocol, simulator and versioned light record. Existing dashboard and MCP consumers use the same command paths. Keep the A19, legacy controller and installed system unchanged. Installation and physical acceptance belong to [#320](https://github.com/jimmie-potts/agent-device-hub/issues/320).
