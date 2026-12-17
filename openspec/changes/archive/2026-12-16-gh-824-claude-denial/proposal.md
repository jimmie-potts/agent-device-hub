## Why

Claude Code can end a turn when the owner denies a permission card. Without
the [native Interrupt hook](https://code.claude.com/docs/en/hooks#interrupt),
the shared session can keep asking for approval until the next prompt
([#824](https://github.com/jimmie-potts/agent-device-hub/issues/824)).

## What Changes

- Admit a Claude denial that ended a root turn when the hook identifies its session and prompt.
- Send only the existing interruption observation. Keep approvals visible if that evidence is missing.
- Remember denials and unselected Stops privately so delayed starts cannot displace live work.
- Keep a possible continuation after Stop visible until stronger evidence arrives.
- Exercise the hook, shared session owner and readers with a denial that arrives after a newer prompt.

## Capabilities

### New Capabilities

### Modified Capabilities

- `runtime-agent-hooks` gains a Claude Code denial input.

## Impact

The runtime adapter, private session bookkeeping and shared supported-source
list change. The SDK, lifecycle wire format, core store, device consumers
and retained Hub stay compatible. Selection of an installed hook and proof on a real client are
separate from this source change.
