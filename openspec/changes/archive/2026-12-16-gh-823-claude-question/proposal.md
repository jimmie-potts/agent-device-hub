## Why

[Hub #823](https://github.com/jimmie-potts/agent-device-hub/issues/823) reports that a Claude question card appears as a permission request. The permission hook lacks a request ID, so a general completion could also erase another wait.

## What Changes

- Distinguish Claude's exact `AskUserQuestion` hook from ordinary permissions using only the tool name.
- Carry that distinction through a closed extension of the lifecycle family. Retire only the observed question on safe evidence.
- Preserve generic questions, other approvals, the CHOMPI card guard and the retained Hub.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `runtime-agent-hooks` classifies Claude cards and keeps the same deadline and content restrictions.
- `shared-event-contract` admits Claude question dialog evidence in lifecycle/2.5.
- `bunny-runtime` retires only a correlated question without a request ID.

## Impact

The existing SDK carries one lifecycle observation to the existing session owner. Consumers keep the same public session and occurrence formats. The installed Claude client and bridge need separate qualification.
