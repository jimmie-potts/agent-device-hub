## Context

The launcher, receipt observer and local permission hook share a boundary. A missing or duplicated observation can leave a user waiting or hide a real prompt. This requires a design for failure and recovery.

## Goals / Non-Goals

Report identifiable user requests from a selected Desktop connection. Keep the core responsible for resolution and the SDK responsible for delivery. Do not connect another client, read transcripts, alter the app, authorize a tool or claim that a resolution means approval.

## Decisions

Use the existing bounded stdio decoder and initialization checks. Separate client read IDs from server request IDs. Use a fresh namespace per connection, an opaque ID per typed request and the original turn for resolution. A server can replay pending requests after a reconnect without replaying missed answers. Preserve earlier waits when continuity is unknown.

The operator explicitly selects a local hook producer file. The receipt credential cannot publish lifecycle activity. Exclude pre-routing hints only on the selected launch with a positive check of the enrolled observer and its direct child. Keep the shared codex/local identity. Never infer the client from a process name. Regular hooks still own turn starts and completion. Automatic reviews cannot satisfy a user request.

Use bounded asynchronous SDK publication in order. Preserve original IDs and trace on transient retry. A bad frame or ambiguous correlation cannot produce a decision. Restrict diagnostics to coarse coverage. Never copy native bodies into the delivery queue or log them.

## Risks / Trade-offs

A connection gap can leave a wait visible. Timeouts cannot tell whether a user has answered. Preserve unidentified requests, degrade coverage on failure and retain hook fallback. No new store or migration. The operator can restore the existing two-argument launcher after a coordinated quit. Keep older release files until their processes end.
