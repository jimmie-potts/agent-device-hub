## Why

[Sky Lite effects #2237](https://github.com/jimmie-potts/agent-device-hub/issues/2237) needs a way to start breathing and return to steady light without changing the color, star intensity, brightness or motor setting. A running effect can fade to darkness. That observation cannot establish standby.

## What Changes

- Offer explicit breathing and steady targets on a fresh, supported reading.
- Check the complete effect before and after one change through the existing writer.
- Retain pause and resume. Distinct nonzero speeds remain unverified.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `blisslights` gains independently verified effect controls.

## Impact

The existing dashboard, gateway, Sky Lite owner, simulator and Mac helper share additive versioned control and work messages. No new writer, dependency, stored settings table or external contract is required.
