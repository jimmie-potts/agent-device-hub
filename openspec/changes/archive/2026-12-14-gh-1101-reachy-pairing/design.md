## Context

The companions module owns the private Conversation store, providers and speech. The dashboard's fixed coding suggestions stay independent.

## Goals / Non-Goals

Allow one deliberate review at a time and an explicit refinement. Keep the submitted text out of the normal tool-capable transcript, speech queue until requested and external diagnostics. Automatic extraction remains future work.

## Decisions

- Use new actions on the existing staged assistant upload. A regular conversation can invoke tools and offer automatic speech. Here the configured provider receives one bounded owner selection, empty tools and no history. Private review rows use the module's existing SQLite connection. Charge the shared spend ledger before the call. Never repeat a lost call.
- Return only a matching review on the private content route. The assistant state revision wakes a pending reader. It carries no review text. The browser discards late results and keeps the original outside the editable draft.
- Recitation names one explicit request and selected revision. The existing coordinator owns arbitration, Quiet, endpoint loss and uncertain receipts. The initiating page alone accepts the matching speech token and text. Replace or revoke that selection on edits or loss.
- Keep the stable profile ID independent of the companion's replaceable name. A future wake listener needs separate authorization.

## Risks / Trade-offs

A provider can misinterpret untrusted text. Keep the evidence and original visible, reject tool calls and malformed or overlong replies, and require a separate Copy or Read action. A private result survives failure of its browser connection. The module follows ADR 0012 for registry errors, tracing, live-only commands and restart. A timeout or restart leaves an interrupted provider request uncertain. Speech can fail independently.

## Migration Plan

Create only additive private tables. No existing conversation changes. A return to the previous source ignores those tables. Installed speech and physical tests remain separate.
