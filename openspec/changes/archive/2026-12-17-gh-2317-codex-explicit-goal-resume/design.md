## Context

This changes a shared contract and two components. The native server can emit a new root start before replying to an explicit goal activation. A restarted client has no adjacent completion. The normal SessionStart hook establishes an idle root and the server sends no prompt hook in this case.

## Goals / Non-Goals

Report a supported resume, including the first work after retirement. Keep existing hooks, read enrollment and the core as sole owner. Avoid profile changes, polling, permission decisions and content capture.

## Decisions

- Correlate the loaded root, status change, new native turn and matching replies on one bounded connection. A goal setting alone also succeeds on an unloaded thread, so it cannot establish work.
- Use the existing synced copy and generation binding for a completed predecessor. For an empty root, use an additive closed lifecycle version. A bare prompt event could replace newer work.
- Recheck the binding at the owner. Keep an overtaking terminal in the existing guard table under a separate key for the delivery window. Its own capacity limit protects ordinary retirement guards. Route identified waits immediately and preserve them on a matching start. A late SessionStart leaves selected work alone. Optional private fields use the current JSON rows without a database migration.
- Follow ADR 0012 for SDK traces, failures and retries. Reuse the bounded observer queue and its stable message identity. Source refusal or validation failure changes no session. Uncertain delivery can reach the owner once. Gaps cancel unsent starts. Native traffic remains independent and no additional logging is needed.

## Risks / Trade-offs

An unsupported thread shape, missing activation evidence or stale owner copy leaves work unconfirmed. A lost terminal cannot justify a permission decision. Install the qualified receiver before selecting the new observer. Older observers retain existing coverage.
