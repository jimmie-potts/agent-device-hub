## Context

A local model fixture on the bundled Codex app-server produced a prompted turn and a goal continuation. Both reported starts, Stop hooks and completions. Only the first ran UserPromptSubmit. A failed continuation emitted a terminal notification without Stop. The existing hook and observer can publish at different times.

## Goals / Non-Goals

Report automatic work while preserving a newer prompt, pending attention, notices and reader evidence. Keep the official client, hook fallback and one session owner. Leave unobserved turns unknown. Do not infer permission decisions or collect model content.

## Decisions

A cross-component change needs a design because delivery order affects approval safety. Use the [native notifications](https://learn.chatgpt.com/docs/app-server) on the same qualified stream. Require a successful goal predecessor, a distinct in-progress root turn and no intervening client request to start work. A permission hint offers no equivalent work evidence. Keep prompts and normal terminal hooks with their existing producer. Limit terminal fallback to an observed continuation that fails or is interrupted without its hook.

Bind through the existing synced session copy. Only the matching local lifecycle producer sends the observation. The read credential grants no publish right for this contract. Keep metadata bounded, discard candidates across gaps and send the allowlisted fields in the existing ordered SDK queue. Retrying a transient refusal reuses the message and trace. An uncertain delivery never authorizes a fresh replacement.

The core checks the generation, completed predecessor and unoccupied root at admission. A stale snapshot alone cannot protect a newer prompt. The new lifecycle version lets the owner reject an outdated handoff without changing earlier clients. Existing same-turn rules govern terminal attention. Readers still share the core record.

## Risks / Trade-offs

A missing notification or stale copy can miss an automatic start. The observer keeps native traffic flowing and the normal hooks remain available. Keep pending approvals intact across uncertainty. Neither a generic end nor a successful publish reports tool success. No message bodies, answers, private identifiers or credentials enter diagnostics.

## Migration Plan

Qualify the integrated runtime first. Select the matching host release for a coordinated Desktop restart. Keep the previous release and launcher backup for the documented recovery procedure. No pending work is replayed.
