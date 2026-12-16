## Why

[Sky Lite timers](https://github.com/jimmie-potts/agent-device-hub/issues/2239) need explicit power evidence. Only the disposable simulator supplies it. The operator wants the plug-style maximum on time and a one-time delayed start without native scene storage.

## What Changes

- Give each simulated run a persistent start and an optional recurring Auto-off limit. Allow one delayed On in standby.
- Show saved settings and deadlines separately from observed power. Keep physical timers unavailable.

## Capabilities

### Modified Capabilities

- `blisslights` extends explicit simulated power with timers, recovery and freshness checks.

## Impact

The dashboard and gateway use the tracked Sky Lite command path. The module, simulated writer and simulated device share versioned timer evidence. Physical Bluetooth, weekly automation, plug limits and native projector storage stay unchanged.
