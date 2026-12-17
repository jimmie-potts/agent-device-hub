## Context

The hook carries an agent ID and the parent selector. It does not identify a child turn. The generic reducer treats the activity change as a conflict and turns the stop into an unread completion. The core can fix both effects before any reader sees them.

## Goals / Non-Goals

End evidenced child work for Claude Code and Codex. Preserve the child's identity and any requests it holds. Keep the status of the parent's own work, approvals, outcomes and acknowledgments independent. Do not infer tool success, a read, a child turn or a missing parent session.

## Decisions

- Use the common core transaction. Recognize the unordered start and stop shapes emitted by the adapters for a child with a known, consistent parent and no known turn. Leave ordered evidence, native tasks, conflicting relationships and known turns on their existing paths.
- A stop sets child activity to idle. The shared counts already exclude idle children with no conflicting evidence. A stopped subtree still needs to meet the existing capacity and retirement rules. Never clear an approval or remove an existing notice on this path.
- The child has no completed user turn to announce. Skip the notification and its occurrence. A separate root stop still creates its normal notice.
- Use the earlier of the occurrence time and observation time, as the runtime already does for restart. Compare these times only within this child's hook stream to avoid undoing a more recent start or stop on delayed delivery. Prefer stop for equal times. A later start can report resumed child work. Keep the last child work observation privately with the session across restart. A later stop on an idle child advances the private time without refreshing the public record or its expiry. An exact repeat changes nothing. A retired child carries its last work time in the existing bounded retirement guard. That guard keeps the same expiry and count limits. Do not promote this best-effort signal to ordered provider evidence.
- An idle child remains idle across restart. A running child that the core can no longer confirm still counts as unconfirmed. An explicit stop can settle it. Earlier releases did not record a separate child work time. Leave existing records intact until new evidence arrives.

## Risks / Trade-offs

A clock change or a delayed hook that first runs after a newer hook can obscure the original order. No timestamp proves a request was answered. Keep the existing evidence, confidence and parent safeguards. A refused transaction changes no state. Existing bounded intake, retry and diagnostics rules apply. The private timestamp needs no table migration, new wire field or extra log.
