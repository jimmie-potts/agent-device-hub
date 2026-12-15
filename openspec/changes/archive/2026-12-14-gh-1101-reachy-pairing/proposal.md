## Why

[Hub #1101](https://github.com/jimmie-potts/agent-device-hub/issues/1101) lets the owner discuss a selected coding result and prepare a reply. The existing coding suggestions use fixed checks and cannot explain an arbitrary result or revise the owner's reply.

## What Changes

- Accept deliberate input from either coding client and distinguish its claims, supplied checks, suggested reply and source.
- Review or refine a draft through one tool-free request to the configured Conversation provider.
- Allow explicit copying and recitation of the current draft through the selected browser.
- Keep the companion's name separate from its routing identity.

## Capabilities

### Modified Capabilities

- `bunny-companions` gains a private coding review and a revision-bound speech request.

## Impact

The companions module owns the form, private staged input and results. Reuse Conversation's provider, spending and sharing rules, the existing assistant upload and content routes, and the selected speech endpoint. No automatic extraction, client submission, microphone, device control or new service.
