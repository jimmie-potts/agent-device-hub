## Context

Claude Code 2.1.335 introduced the main conversation Interrupt hook. The
[reference](https://code.claude.com/docs/en/hooks#interrupt) lists the prompt
ID among common inputs but omits it in the stop example. A user can submit
another prompt while the interrupt hook runs.

## Goals / Non-Goals

Retire the denied prompt's unidentified approval through the core's existing
transition. Leave the CHOMPI guard, retained 1.x providers and permission
authority unchanged.

## Decisions

Admit Interrupt in the shared Claude source definition. Require the event's
own prompt ID. Selecting the latest prompt could clear a newer wait. Check
the documented source and denial reason without attributing an action to a
particular person. The separate PermissionDenied event concerns automatic
mode and does not establish the end of a turn.

Skip enrichment on this new input even with versioned producers. No transcript
or path lookup is needed to end a wait. Reuse the existing SDK publication,
trace and bounded fail-open hook. No wire or storage migration is needed.

Claude Stop and denial identify a closed prompt, even if a different turn
is active. A late approval can have a different observation key, and receipt
time cannot order the prompts. Keep up to 256 distinct closed prompt IDs in
the same private session transaction as the interruption or stop. This list
is independent of retry keys and superseded turns. Retiring the active turn
instead would also suppress its legitimate SessionEnd. An older row has no
list, so it starts empty. No public record gains this field.

While the selected prompt works or waits, an unordered terminal event for
another prompt can clear that prompt's unidentified wait without changing
the active prompt's work or metadata. After a finished turn, a Stop whose
start was lost still leaves both notices.
Only an actual terminal event closes the prompt. A tool result can precede
further requests on that turn. The existing rules for identified waits,
questions, children and ordered streams still apply.

## Risks / Trade-offs

An evicted ID cannot suppress a delayed request. Missing evidence leaves
the marker visible. The existing manual recovery path remains available.
A delayed event may leave work uncertain. Confirm
support separately with an installed client and a disposable denial. Enable
the entry only on a compatible client and remove only that entry to stop
collection. An older client needs no change.
