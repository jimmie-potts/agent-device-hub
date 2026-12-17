## Why

A parallel Claude Code tool can finish while the owner still sees a permission card. [#2320](https://github.com/jimmie-potts/agent-device-hub/issues/2320) replaces the rule that treated any known completion on that prompt as an answer.

## What Changes

- Keep an unidentified Claude approval visible through ordinary tool completions, failures and replay. Resolve an identified request only on a unique match.
- Preserve question cards, denial interrupts, prompt retirement and existing operator recovery.
- Check whether a batch completion proves membership of a waiting request before accepting it as evidence.

## Capabilities

### Modified Capabilities

- `bunny-runtime` keeps the wait in shared session state and publishes a clearing event only with attributable evidence.
- `runtime-agent-hooks` keeps the same producer inputs and checks their effects through the gateway.

## Impact

The runtime core owns the decision. The dashboard and displays read its session view. CHOMPI keeps its own visible-card refusal. No hook registration, native permission, SDK message, storage format, other provider or retained 1.x contract changes.
