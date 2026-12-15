## Why

The dashboard can dim a Beam pattern but the owner still needs an external writer to create one. Hub #2231 brings painting, preview, recall and bounded playback into the installed control path.

## What Changes

Add an editor on a qualified Beam card, a private core library and tracked Beam controls. Preserve the sole writer, command guards and old device controls. Keep session status separate.

## Capabilities

### Modified Capabilities

- `lifx-module` owns guarded rendering, stop and conditional restoration.
- `runtime-dashboard` owns interaction and library controls.

## Impact

The event contract gains private library metadata. The runtime, LIFX owner and browser use the existing SDK and public gateway. Test with simulated bulbs. Installation and watched hardware verification are separate.
