## Context

The runtime hook publishes a Claude permission without a request ID and an ordinary tool completion with a tool-use ID. The core sees the same observations whether the pending tool finished or a different parallel tool did. The ambiguity affects every reader of the shared session.

## Goals / Non-Goals

Preserve each evidenced wait and keep work, question answers and finish notices distinct. No new data collection, timers, switches in clients or changes to the native assistant.

## Decisions

- Apply the core's existing Codex resolution rules to ordinary Claude completions. Only an exact, unique match on that session and turn can resolve an identified request. Even an ordered resolution for another turn cannot select it and indirectly retire the current approval. The dedicated question path keeps its own overlap and replay checks.
- Leave `PostToolBatch` unsupported. [PermissionRequest](https://code.claude.com/docs/en/hooks#permissionrequest-input) supplies no shared call or batch ID. A [completed batch](https://code.claude.com/docs/en/hooks#posttoolbatch-input) delivered after a later permission on the same prompt cannot prove which request it covered. Tool names, delivery order and silence cannot supply this evidence.
- Keep the existing SDK and gateway. The hook exits quietly on failure. The core commits the session and any clearing occurrence together. The dashboard, Tidbyt, Pixoo, Nanoleaf, LIFX and automation read the same session view. Exercise the shared case set through the core and these readers to check attention and final clearance. The CHOMPI Send guard still checks native visibility. Exercise these readers with synthetic data.

## Risks / Trade-offs

An answered approval can stay visible until the core sees the matching Stop or denial, a newer turn retires it, or the session ends. Missed events and restarts supply no answer. Existing expiry and explicit operator recovery rules still apply. Diagnose a lingering wait against the native client before recovery.

## Migration Plan

No schema, producer, installation or data migration is required for the rule change. The existing private row carries the wait across restart. Older rows can share a watermark between a literal request ID and an unidentified event of the same name. The core applies the old sequence to both until newer evidence advances one of them. Each then keeps its own sequence. The change cannot reconstruct a wait cleared by an earlier release.
