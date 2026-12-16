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

A [Stop hook can block completion](https://code.claude.com/docs/en/hooks#stop-decision-control).
Claude can then ask for permission again on the same prompt ID. The first
Stop clears the approval it finds. A later request stays visible even if
its timestamp precedes the Stop. A further Stop may be a duplicate. It can
update metadata but cannot clear that request or publish a second finish.
A turn-ending denial still clears the matching unidentified wait.

During active work a Stop for another prompt can clear that other prompt's
unidentified wait without changing the selected work or publishing a finish.
If the next prompt's start was lost after work finished, a first Stop for
that different prompt still leaves both notices.

Keep up to 256 distinct root Claude prompt IDs privately with the reason
for remembering each. Both a denial and a Stop for an unselected prompt
protect against delayed starts and repeated Stops. Only a denial blocks
further unidentified approvals. A denial replaces an earlier Stop marker.
The core commits the marker with the wait change. Older rows start empty.

These markers cannot establish which prompt came first. SessionEnd
still retires the session and children unless the existing retired-turn
or ordering evidence rejects it. Copy the remembered IDs into the bounded
retirement guard so late starts cannot displace a resumed session's work.
Keep the current and ending turns, held attention and notices ahead of
the replay IDs at capacity. The rules for identified waits, generic
questions, child work and ordered streams stay unchanged.

## Risks / Trade-offs

An evicted ID cannot suppress a delayed request. Missing evidence leaves
the marker visible. The existing manual recovery path remains available.
A delayed event may leave work uncertain. Confirm
support separately with an installed client and a disposable denial. Enable
the entry only on a compatible client and remove only that entry to stop
collection. An older client needs no change.
