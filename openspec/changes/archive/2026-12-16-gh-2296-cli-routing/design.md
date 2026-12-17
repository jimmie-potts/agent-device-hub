## Context

The official 0.163.0 terminal negotiates WebSocket frames on a Unix socket. It rejects a stdio remote and neither execution mode accepts a remote. This change crosses a local process boundary and needs explicit limits for failure and privacy.

## Goals / Non-Goals

Allow one operator to select the native terminal for one launch. Keep the same core, lifecycle source and local hooks. Exclude global aliases, daemon changes, history scans, synthetic user actions and device access.

## Decisions

Use a short private socket directory for the native app server and a transparent relay. A second client would see different requests. Start the observer and native server together. Give the terminal its original file descriptors. Only the server inherits the observer handoff so the existing direct-parent check protects nested commands.

Copy bytes into bounded WebSocket decoders because client unmasking mutates the input. Admit only the verified terminal initialization, its matching successful reply and resolution support. Reuse the Desktop request matcher for typed IDs and the existing lifecycle publisher for ordered SDK messages, trace identity and bounded retries under ADR 0012. Hook enrollment must succeed before takeover. The core remains the sole owner of wait retirement. No observer frame, response, credential or private identifier belongs in a diagnostic.

## Risks / Trade-offs

A missed resolution can leave a wait visible. Degrade observation on uncertain evidence, keep forwarding unchanged and never infer a decision. A failed startup may return to the native CLI only before the UI starts. Stop the private app server on exit and remove the sockets. Keep the unselected command for unsupported options, versions and shutdown recovery. This requires no migration or new credential.
