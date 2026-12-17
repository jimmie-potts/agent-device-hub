## Context

See [#2291](https://github.com/jimmie-potts/agent-device-hub/issues/2291). A second launch can activate a singleton with a different connection. The conditional design applies because startup races and ownership of the existing observer need an explicit decision.

## Goals / Non-Goals

Give the operator a single action and a local status check. Preserve the direct launcher, preflight, hooks, enrollment and process lifetime. The core owns sessions. The sign-in operator alone manages runtime startup.

## Decisions

Let macOS open or activate the selected bundle. It can arbitrate concurrent launches without a separate server, lock file or a second client. Supply only the launcher-selected environment, including paths to private configuration. Never pass a token or native payload.

After activation, sample the process table for a bounded time without reading arguments. Match the selected executable, a single direct observer and its native child. The observer changes its short advisory title when it qualifies the connection, reports SDK acceptance or loses coverage. Keep the status local and omit identities and raw command output. An inspection alone samples once. File preflight cannot imply observation.

## Risks / Trade-offs

A process snapshot can age immediately. Report only the point-in-time observation and refuse ambiguous evidence. A missing enrollment, unsupported update, permission restriction, unavailable process table or unobserved client leaves coverage degraded. A successful SDK publication does not establish a device result. Recheck after a delayed start. Never start a replacement server or trust an advisory title for a state transition.

## Migration Plan

Qualify the source and combined observer first. Retain the prior launcher and host release. Under the Mac deployment owner, update the private launch command and verify the selected launch, a second activation, and a restart. Restore the previous launcher if selection fails. Do not interrupt an active client for a retry.
