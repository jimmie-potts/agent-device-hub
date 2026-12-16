## Context

The hook has no request ID at permission time. A tool-use ID exists only after execution. The existing session reducer preserves generic questions and treats ordinary Claude tool completion as evidence about approvals.

## Goals / Non-Goals

Show a Claude card as a question. Keep permission decisions, bridge guards, read receipts and Codex independent. No new host, credential, poller or clock-based expiry is needed.

## Decisions

Use the existing SDK and an additive lifecycle/2.5 discriminator for the two question events. A synthetic request ID would claim correlation the client never provided. Keep the turn and identity from the hook. Validate the discriminator and bind the producer on both gateway entries.

Record the question's observation instant privately on its attention item in the core. A second distinct card makes completion ambiguous. A generic question sharing the same unknown-ID marker takes precedence and survives. The marker survives a restart, carries no content and never leaves the owner. Existing records without the optional field continue to mean a generic question. No database conversion or startup rewrite is required.

A valid later completion clears one unambiguous marker. Keep tool completion identity stable for replay. Turn retirement, end and interruption can remove card markers independently of a post-tool event. Same-turn completion never answers a permission.

## Risks / Trade-offs

A lost hook can leave a wait until a terminal observation. An older runtime can reject a new schema, so use the qualified release and its matching hook together. If evidence is missing or an older retained store has no marker, leave the request visible. Synthetic replay cannot qualify installed client delivery.
