# Provider qualification

Source qualification for [Hub #2](https://github.com/jimmie-potts/agent-device-hub/issues/2), inspected on 2026-09-08. The OpenSpec identity is `gh-2-agent-lifecycle-contract`, capability `agent-lifecycle-contract`. That source qualification does not qualify an installed producer or establish delivery timing; later sections name the issue behind each installed observation.

## Evidence classes

- Documented: a primary source describes the signal or delivery behavior.
- Observed artifact: an installed manifest, executable identity or package layout was inspected. This does not establish emitted events.
- Observed live: an authorized installed-client exercise records actual behavior. None was performed for the Hub #2 source delivery; later sections name the issue that recorded each observation.
- Unsupported: a particular interface documents an exclusion.
- Inaccessible or unknown: available evidence cannot establish the claim. Neither means that a client lacks the capability.

## Installed artifact matrix

| Client and execution path | Inspected artifact | Version | Evidence boundary |
| --- | --- | --- | --- |
| Codex CLI, WSL Linux | Global npm manifest; package target `x86_64-unknown-linux-musl` | 0.153.4 | Linux executable version check passed; live hooks unverified |
| Codex CLI, Windows native | Windows npm manifest; package target `x86_64-pc-windows-msvc` | 0.153.4 | Windows binary present; invocation and live hooks unverified |
| Codex Desktop, Windows app with Windows or WSL work | Installed directory `OpenAI.Codex_2p2nqsd0c76g0` | Inaccessible | WindowsApps read denied; neither Desktop version nor hook path established |
| Claude Code, WSL Linux | Active symlink to native `versions/2.1.236`, x86-64 ELF | 2.1.236 artifact | Target verified; live hooks unverified |
| Claude Code, Windows native | Active executable matches native `versions/2.1.237`, x86-64 PE | 2.1.237 artifact | Byte identity verified; live hooks unverified |

Both Codex manifests hash to `302ed64d0846795501768be9f60f78133688c0c09162c76e80a8a04b045664cb`. Windows Claude hashes to `406167231b3636e55a01d0ce93567256c61e7973489e645883302f14808ae668`; WSL Claude hashes to `6c8818fa22187aa555c242be4abbacc44d6b71a32ac9631ee7b2b5d12f51f752`. These establish artifact provenance only.

## Documented provider signals

The current [Codex hook reference](https://learn.chatgpt.com/docs/hooks) describes `session_id` and event-specific `turn_id`. Subagent hooks retain the parent `session_id` and add `agent_id`. `UserPromptSubmit`, `PermissionRequest`, `Stop`, `Interrupt` and `SessionEnd` supply distinct observations. Interrupt applies to active root turns; SessionEnd excludes subagents. Pre/PostToolUse expose tool-call identity, but PermissionRequest's listed fields do not establish unique approval identity. Hosted tools lack these tool hooks; specialized tools may bypass them. Async command hooks can finish out of order. Eight run concurrently per session; additional invocations wait. Shutdown cancels unfinished background hooks. SessionEnd is synchronous. Most default timeouts are 600 seconds; Interrupt and SessionEnd default to one second and allow at most three. These defaults do not establish the required monitoring bounds.

The current [Claude hook reference](https://code.claude.com/docs/en/hooks) describes `session_id`, child `agent_id` and `prompt_id`, introduced in 2.1.196 and absent before first input. Prompt identity can supply turn evidence. UserPromptSubmit, PermissionRequest, Stop, SessionEnd, SubagentStart/Stop and PostToolUse/PostToolUseFailure are documented events. PermissionRequest input omits `tool_use_id`; PostToolUse and PostToolUseFailure carry it and run after the tool, and therefore its dialog, finished. Neither runs for a manually denied dialog. Elicitation and ElicitationResult can provide input-request evidence with optional correlation identity. See [Claude denial interrupts](#claude-denial-interrupts) for the later turn-ending event. Async command hooks run independently without deduplication. Once backgrounded, their configured timeout is not enforced. Their output can enter later model context; asyncRewake can wake the agent. A monitoring producer must enforce its own lifetime and remain silent.

These pages are not version-pinned installed-client observations. Neither common-field inventory establishes a native event ID or total ordering.

## Claude permission requests and tool batches

[Claude Code's PermissionRequest](https://code.claude.com/docs/en/hooks#permissionrequest-input)
omits `tool_use_id`. [PostToolBatch](https://code.claude.com/docs/en/hooks#posttoolbatch-input)
lists the completed calls and their IDs. Neither hook gives the other a batch
ID. [The prompt ID](https://code.claude.com/docs/en/hooks#common-input-fields)
identifies the prompt, which can span several batches.

A parallel tool can finish while permission is still pending. Even a batch
report could arrive late, after another request for the same tool on that
prompt. A missed report or a restart also breaks any count based on delivery
order. The current runtime therefore ignores `PostToolBatch`. An ordinary
tool completion can resolve a uniquely identified request but leaves an
unidentified permission visible. Even an answered permission can remain
visible until the first matching Stop, a [turn-ending denial](#claude-denial-interrupts),
turn retirement or session removal. Silence supplies no answer.

The [Agent SDK hook table](https://code.claude.com/docs/en/agent-sdk/hooks#available-hooks)
lists batch support for TypeScript only. Its
[permission input](https://code.claude.com/docs/en/agent-sdk/typescript#permissionrequesthookinput)
also lacks the call ID. The SDK documents an optional
[callback argument](https://code.claude.com/docs/en/agent-sdk/hooks#inputs)
for correlating PreToolUse with PostToolUse. That gives the installed command
hook no additional fields. This assessment uses documentation checked on
2026-12-17 and synthetic source tests. Installed client support remains unverified.

## Claude question cards

The current runtime distinguishes [Claude question cards](https://github.com/jimmie-potts/agent-device-hub/issues/823) from permission decisions. The [hook reference](https://code.claude.com/docs/en/hooks#permissionrequest-input) documents `tool_name` without a tool-use ID at permission time. Only an exact `AskUserQuestion` raises a question. Bash, ExitPlanMode and missing, malformed or unfamiliar names stay approvals. The hook makes no decision and copies no tool name, question, input or answer.

A root PostToolUse or PostToolUseFailure for that same tool needs both `prompt_id` and `tool_use_id`. The tool-use ID identifies the completion. The original card still has no request ID. The core clears a single unambiguous card on that session and turn only when the completion was observed later. An unrelated tool or a different turn cannot clear it. A replay with the same tool-use ID is ignored while its key remains among the session's 256 retained semantic keys. After eviction, an old ID with a fresh timestamp can look like a new completion.

Distinct messages can report identical cards in one millisecond. For the last 256 distinct prompts on which an answer, Stop or interruption removed a card, the core remembers the latest removal time across restarts. A delayed opening observed at or before that time may have overlapped another card, even if its title differs. A tool completion leaves ambiguous cards visible. A strictly newer opening can resolve normally when no other card is pending.

A [blocked Stop](https://github.com/jimmie-potts/agent-device-hub/issues/824#issuecomment-7789219813) can lead to another card on the same prompt ID. A Stop must be later than the newest opening to retire a card. The core ignores a repeated Stop. A retained denial prevents a delayed card from reopening the prompt. Turn retirement removes the card. A generic question sharing the marker stays visible.

The historical report used Claude Desktop 2.19675.0.0 and Hub 0.6.1. Synthetic replay verifies the current hook, gateway and core only. Check the selected client separately for actual tool names, timing and delivery. CHOMPI retains its own visible-card guard. Reporting a question gives no authority to send, answer or approve.

## Mapping and consumer boundaries

These general Hub mappings require qualified provider evidence. The current runtime's Claude question cards follow the more specific rules above.

| Observation | Meaning | Limitation |
| --- | --- | --- |
| SessionStart | `session.started` | No inferred parent or notice acknowledgment. A root start claims no work (#397): a new root is idle with no work turn, and a known root keeps its work and turn |
| UserPromptSubmit | `turn.started` | Exclude prompt; missing turn stays unknown |
| PermissionRequest | `attention.approval` | Never decide permissions or invent correlation |
| Explicit continuing-input operation | `question.continuing` | Requires qualified operation semantics, never prose classification |
| Explicit blocking-input operation | `attention.input` | Requires qualified operation semantics |
| Matched input/result | `attention.resolved` | Resolve only the evidenced attention item |
| Claude PostToolUse/PostToolUseFailure | `attention.resolved` with `tool_use_id` on the `prompt_id` turn | The current runtime requires both fields and a root session. It preserves unidentified approvals and never copies `tool_input`, `tool_response` or `cwd`. The retained 1.x owner still clears that turn's unidentified approvals |
| Stop | `turn.ended` | Neither success nor readership; forgets that turn's approvals without a request ID |
| Codex Interrupt | `turn.interrupted` | Clears only approvals without a request ID on the same known turn. Absence does not prove uninterrupted execution |
| Claude Interrupt | `turn.interrupted` for a [turn-ending denial](#claude-denial-interrupts) | Requires the root session and prompt. Clears only approvals without a request ID on that turn |
| SessionEnd | `runtime.ended` | Every supported path retires the known record and its known descendants; the reason is never copied |
| SubagentStart/Stop | Child session/turn events | Child identity plus evidenced parent selector |
| Monitor dismissal | `notice.acknowledged` | Consumer/notice-scoped, never provider read state |
| Qualified Desktop marker | `read.observed` | Optional evidence, not universal readership |

Silence is not evidence. A client that works without sending events, such as Codex on the Mac (no tool events) or one long tool call, keeps the work state its last evidence gave it until new evidence, a core restart, its end or the 24-hour expiry ([Hub #1947](https://github.com/jimmie-potts/agent-device-hub/issues/1947) removed the five-minute work deadline). Only a restart leaves running work unconfirmed without explicit evidence. The dashboard shows how long ago the hub last heard from each session, so a stuck "working" session can be told apart from real work.

The session selector identifies the actual child when `agent_id` is present; the parent hook `session_id` belongs in the evidenced parent selector. Project IDs/labels never merge sessions and require explicit user choice. Missing parentage is not a top-level assertion. Use only validated metadata for deduplication and retain its key on retry; indistinguishable observations can collide.

[Nanoleaf's existing source](https://github.com/jimmie-potts/codex-nanoleaf/blob/ea3b95661352f927aceaf92b62d74660978c201f/bridge/README.md#questions-blocks-and-read-status) distinguishes continuing questions and blocked waits, retains unread notices after runtime end and documents same-tool approval ambiguity. Its Desktop unread reconciliation is implementation-specific. This contract neither replaces it nor exports private metadata. `request_user_input_async` coverage in a particular provider version must be qualified; the legacy mapping alone does not establish shared support.

## Native assistant conversations

The native B.U.N.N.Y. assistant (`bunny`/`assistant`, [Hub #505](https://github.com/jimmie-potts/agent-device-hub/issues/505)) is not a hook provider. Each profile's conversation is one session, and each task in it, one owner message and everything it causes, is one turn named by the task ID. The companions module reports its own committed task state in `lifecycle/2.2`, in the transaction that changes the task, with one known ordering sequence per conversation; the core accepts the source from that module only. A conversation's model-written or owner-given title travels as display metadata in `lifecycle/2.3` ([Hub #2025](https://github.com/jimmie-potts/agent-device-hub/issues/2025)). Its mapping is documented and implemented in source with synthetic tasks; installed qualification is [Hub #1869](https://github.com/jimmie-potts/agent-device-hub/issues/1869).

| Task change | Observation | Limitation |
| --- | --- | --- |
| A new task starts | `turn-started` on the task's turn | A conversation opening is not work; a later task's start supersedes the earlier task's notice |
| A saved clarification or approval | `attention-input` or `attention-approval` on the turn | A delegation wait raises no attention |
| An answer | `attention-resolved` for that question, then `activity-observed`, on the same turn | Resolves only that question; no new turn |
| A resume of a paused or uncertain task | `activity-observed` on the same turn | No new turn |
| The run stops at a question or delegation | `turn-waiting` | No notice |
| The run is cut off (paused) | `turn-interrupted` | No running-work claim |
| A call's fate is unknown (uncertain) | `turn-uncertain` | Not terminal |
| Succeeded, failed or cancelled | `turn-ended` with `result` | A cancel's notice is acknowledged for every consumer |

## Codex Desktop read marker

[Hub #191](https://github.com/jimmie-potts/agent-device-hub/issues/191) inspected the installed Windows Desktop state read-only from WSL on 2026-09-23. The Desktop version remains inaccessible, as recorded above.

- Desktop keeps its state in the Windows Codex home, not WSL `~/.codex`. In `.codex-global-state.json`, `electron-thread-read-state-v1` has `version: 1` and `unreadByIdentity`. Each host entry maps identity keys to lists of unread thread IDs, which match Desktop session IDs. Nothing lists read threads.
- The key legacy Nanoleaf reads, `electron-persisted-atom-state.unread-thread-ids-by-host-v1`, no longer exists.
- Desktop also lists unopened subagent threads, so only top-level sessions qualify.
- No hook reports reads, and a Linux file watcher on `/mnt/c` received no events. The reader therefore checks the file's size and modification time every two seconds and parses it only when they change.

A listed session is `unread`. An unlisted session is `read` when it was unread, or when its read value is unknown, it is not known to be active, and its last lifecycle evidence is at least five seconds old. Desktop sets the flag shortly after Stop; legacy Nanoleaf used the same wait. Unordered Interrupt leaves activity unknown; Desktop SessionEnd removes the record. The read rule excludes a known running turn and never recreates an absent session. A missing, oversized, malformed or other-version file produces no evidence. The standalone Hub's optional `codexDesktop` configuration enables this reader; see [the Hub guide](../apps/hub/README.md#configuration-and-authority).

## Required-client stops

[Hub #8](https://github.com/jimmie-potts/agent-device-hub/issues/8) owns authorized installed-path observation and setup. Keep a path disabled when its required version/path/coverage is unverified; mandatory identity or attention correlation cannot be established; privacy canaries fail; or the producer changes permissions, emits context, waits on devices, exceeds its deadline or permits unbounded processes/queues. Required missing signals need an accepted degraded mode exposing uncertainty. Optional unread evidence can remain unknown.

Source fixtures validate this contract. Live Codex Windows/WSL, Desktop and Claude gaps remain for #8 and device acceptance. No settings, hooks, agent sessions or devices were changed to obtain this matrix.

## Codex Desktop goal continuations

With the bundled app-server 0.178.0-alpha.5, a private local model fixture
produced a prompted turn with UserPromptSubmit, an automatic goal turn
without it and a failed continuation without Stop. All three emitted
server start and completion notifications. The [Desktop qualification
procedure](mac-codex-hook-qualification.md#automatic-goal-continuations)
describes the required binding and gaps. This exercise covers the bundled
server. Verify the installed Desktop connection separately.

The same bundled server produced a new root turn without UserPromptSubmit
when a paused or blocked goal resumed on a loaded thread. After a restart
the first work could carry SessionStart. Activating before loading the
thread produced no work until the resume. The [explicit resume checks](mac-codex-hook-qualification.md#explicit-goal-resume)
use synthetic Desktop requests. The actual client can omit evidence and
requires separate verification.

## Mac Codex approvals and subagents

[Hub #1867](https://github.com/jimmie-potts/agent-device-hub/issues/1867) forwards Codex PermissionRequest, SubagentStart and SubagentStop from the Mac Codex hook wrapper (`apps/runtime/bin/mac-codex-hook.mjs`). The [Codex hook reference](https://learn.chatgpt.com/docs/hooks) was read on 2026-11-19. The evidence classes for that path differ:

| Claim | Class | Evidence and limit |
| --- | --- | --- |
| PermissionRequest runs when Codex is about to ask for approval, carries `session_id` and `turn_id`, and lets the normal approval prompt continue when the hook makes no decision | Documented | The reference lists no approval or tool-call ID, so approvals carry no request ID. It does not say whether PermissionRequest runs inside subagents |
| Codex's generated PermissionRequest input schema lists an optional `agent_id` and `agent_type` beside the required `session_id` and `turn_id` | Documented | [`permission-request.command.input.schema.json`](https://github.com/openai/codex/blob/16d85e270817de21e3a6afe6162b44c13df1d1c0/codex-rs/hooks/schema/generated/permission-request.command.input.schema.json) in openai/codex, read on 2026-11-19 at that commit, its latest change. A child's PermissionRequest may therefore carry `agent_id`, so the wrapper drops it whole rather than attribute it to the parent. The schema does not establish that a client emits one |
| SubagentStart and SubagentStop carry the parent's `session_id`, the child's `agent_id` and a `turn_id`; Interrupt and SessionEnd do not run for subagents | Documented | The reference does not say whether a subagent's `turn_id` is the parent's turn or the child's, and documents no other parent field |
| The wrapper forwards a root PermissionRequest with a valid `turn_id`, and SubagentStart and SubagentStop with only `session_id` and `agent_id` | Implemented in source | A root approval is raised on its turn. The core clears it at that turn's Stop or Interrupt, when a newer turn retires it or when the session ends. A child is its own session under its parent with an unknown turn and no title. A payload without a valid `agent_id`, or whose `agent_id` is its own `session_id`, sends nothing. A child's PermissionRequest and every other payload with `agent_id` are dropped, so a child approval, if Codex emits one, does not appear. Synthetic wrapper, adapter and core tests prove the mapping, not delivery |
| An installed Codex Desktop or CLI on the Mac emits these hooks with these fields | Unknown | Actual-client observation belongs to [Hub #1869](https://github.com/jimmie-potts/agent-device-hub/issues/1869), together with installing the wrapper and adding the three hook definitions. Until then no installed client is claimed |

Each forwarded hook is one blocking Node process. In the source measurement on the owner's PC (WSL, Node 24), each new hook took about 160 ms from start to exit, so it delays the approval prompt and each subagent's start and stop by that much. Mac latency is measured under #1869. No per-tool-call hook is added.

An unordered Interrupt of running work can leave the work unknown. The core still clears that turn's approval without a request ID ([Hub #1951](https://github.com/jimmie-potts/agent-device-hub/issues/1951)). Approvals with a request ID, requests on other turns, questions and input requests stay in place. Interrupt creates no completion notice and implies no permission decision.

Claude and Codex report a subagent's start and stop with the parent and child IDs. When the child has no turn of its own, SubagentStop leaves it idle. The parent loses the working child from its count and gains no unconfirmed child. Pixoo drops the subagent marker if that was the only child. The dashboard adds no unread reply. Repeated stops leave the count unchanged. Neither the child's nor the parent's requests are answered by a child stop.

For these unordered hooks, the core compares observation times within the same child. It uses an earlier occurrence time when supplied. A stop wins a tie. A later start can report resumed work. The core cannot recover the original order if the provider runs the hooks out of order or the host clock changes. Conflicting parent IDs prevent attribution to either parent. An independent report of lost activity can still make the child count uncertain. If the core makes room by retiring an idle child, its existing bounded retirement guard keeps the last child work time. While that guard remains, an earlier start cannot restore the retired work.

## Performance handoff

[Hub #30](https://github.com/jimmie-potts/agent-device-hub/issues/30) measures the delivered Linux hook in Ubuntu WSL using pinned source and synthetic isolated state. Native Windows comparison and cross-OS forwarding measurements are not required. Record cold/warm starts, repeat counts, load and artifact revisions. Separate producer return, admission, reduction, publication, consumer admission and transport. Compare durations within one monotonic clock domain. This document supplies no measurements or numeric budgets. Freeze measured budgets before Hub #3; installed-client and integrated qualification retain their own gates.

## Runtime ends and archive admission

The shared owner retires the known record and its known descendants on a normalized `runtime.ended` from every supported path. It does not classify the reason and adds no turn-duration timer ([Hub #241](https://github.com/jimmie-potts/agent-device-hub/issues/241), extending [Hub #218](https://github.com/jimmie-potts/agent-device-hub/issues/218)). The table records each path's documented end and start evidence, read on 2026-09-25, and its installed evidence. Source normalization and synthetic host checks establish the mapping; neither proves delivery by an installed build. A path with missing or unqualified end evidence is a coverage gap. Its records keep the 24-hour expiry fallback, and the owner never invents an end.

| Path | Documented end | Documented start | Installed evidence |
| --- | --- | --- | --- |
| Codex Desktop (`codex`/`desktop`) | SessionEnd for archive/delete of an open main thread, normal close, or 30 minutes idle and unopened in any connected client; reason always `other`; not for subagents; switching away or `thread/unsubscribe` does not end the session | SessionStart with `source` `startup`, `resume`, `clear` or `compact`; a resumed conversation keeps its session ID | Archive-end retirement, dashboard removal and visible Nanoleaf Line release observed for #218; native idle/shutdown emission and reopen/live-resume remain in [Hub #253](https://github.com/jimmie-potts/agent-device-hub/issues/253) |
| Codex CLI (`codex`/`cli`) | Same SessionEnd reference, which does not distinguish the CLI from Desktop: normal exit is documented, while the idle and archive causes describe Desktop | Same SessionStart sources; `codex resume` reuses the session ID | [Observed live](#installed-cli-and-claude-observation) on 2026-09-25 with 0.156.0: `/quit` retired the session. `/clear` sent no end; the cleared session ended only at `/quit`. `codex resume` kept the session ID and re-created a retired session at its first prompt |
| Claude Code (`claude`/`code`) | SessionEnd with reason `clear`, `resume`, `logout`, `prompt_input_exit` or `other`; hooks share a 1.5-second budget raised to the configured timeout; not documented for subagents, which use SubagentStop | SessionStart with `source` `startup`, `resume`, `clear`, `compact` or `fork`; `compact` restarts hooks without an end; whether `/clear` keeps the session ID is not documented | [Observed live](#installed-cli-and-claude-observation) on 2026-09-25 with 2.1.280 and 2.1.283: `/exit` (`prompt_input_exit`) and `/clear` (`clear`) retired the session, and `/clear` started a new session ID. `claude --resume` kept the ID and re-created a retired session; in-session `/resume` (`resume`) retired the current session and re-created the target |

Retirement does not depend on the reason or source, and neither field enters the envelope. A `resume` or `clear` end retires the ended identity. The start that follows is an ordinary start for its identity; a same-identity start after retirement creates a fresh record, subject to the retained delayed-event guards. Claude Code's `compact` start refreshes an existing record without ending it, and keeps its running turn. The Mac Codex hook wrapper (`apps/runtime/bin/mac-codex-hook.mjs`) drops a SessionStart whose source is `compact`, so mid-turn compaction is never reported on that path and is not tested there (#1865 step 8); its other starts follow the same root-start rule. `Stop`/`turn.ended`, `SubagentStop`, `Interrupt`, waiting, read status and freshness uncertainty never become ends.

The optional `codexDesktop` home also supplies positive archive admission evidence. The host checks regular `archived_sessions/rollout-YYYY-MM-DDTHH-MM-SS-<session-id>.jsonl` filenames for a new identity and its known ancestors, including an absent parent. It reads no transcript content, scans at most 10,000 entries within the owner's 200 ms deadline, and does not poll or retain archive results. Missing, unreadable, differently shaped or timed-out evidence cannot block monitoring. An unarchived conversation can supply fresh eligible work. Ending an already tracked session does not consult archive evidence.

Archive filenames are an implementation-specific safeguard exercised with synthetic files. They apply to Codex Desktop conversations only; Claude and CLI identities are never probed. The owning [#218 acceptance](https://github.com/jimmie-potts/agent-device-hub/issues/218) recorded the throwaway archive end, dashboard removal and visible Nanoleaf Line release on the selected installation. The CLI and Claude paths were observed on the same installation for #312, below.

### Installed CLI and Claude observation

[Hub #312](https://github.com/jimmie-potts/agent-device-hub/issues/312) observed both paths on 2026-09-25 local time (00:09 to 00:19 UTC on 2026-09-26). The target was the installed standalone Hub 0.3.7 (source `68c9333`, Agent State 3.2.0, as recorded in the Hub #330 installation receipt) with the existing WSL hooks: the Claude Code producer from [Hub #367](https://github.com/jimmie-potts/agent-device-hub/issues/367) and the earlier Codex CLI producer. Each throwaway session ran in an empty directory with one trivial prompt. A read-only poller read the shared owner's `/api/monitor/v1/sessions` snapshot every 0.5 s and recorded when each row appeared, changed or disappeared, with the owner revision. Times below are UTC on 2026-09-26: Claude Code client times come from its debug log, the Codex `/clear` time is the new session's creation time, and owner times are the poll that first showed the change.

| Path | Client emission | Owner result |
| --- | --- | --- |
| Claude Code exit | SessionStart once folder trust was accepted, before the first prompt; `/exit` sent SessionEnd `prompt_input_exit` at 00:10:16.309 | Row appeared at 00:09:34.045; removed at 00:10:16.688 (revision 3225) |
| Claude Code `/clear` | SessionEnd `clear` at 00:11:08.769, then a start under a new session ID; `/exit` sent SessionEnd `prompt_input_exit` at 00:11:41.815 | Old row removed and new row created at 00:11:08.867 (revision 3237); the new row and its forked `prompt_suggestion` child removed together at 00:11:41.982 (revision 3247) |
| Claude Code resume | `claude --resume` of the retired exit session kept its ID; in-session `/resume` of the retired `/clear` session sent SessionEnd `resume` at 00:12:19.253; `/exit` sent SessionEnd `prompt_input_exit` at 00:13:27.483 | Retired exit ID returned as a fresh record at 00:11:55.532 (revision 3248). At 00:12:19.619 (revision 3258) the current row and its forked child were removed and the retired `/clear` ID returned as a fresh record. Removed at 00:13:27.858 (revision 3263) |
| Codex CLI exit | Nothing at launch; the first event arrived with the first prompt; `/quit` ended the session | Row appeared at 00:14:59.178 (revision 3268); removed at 00:15:49.384 (revision 3273) |
| Codex CLI `/clear` | No end at `/clear` (new session created at 00:17:00.417); the new session's events began at its first prompt; `/quit` ended both sessions | First row appeared at 00:16:37.058 and stayed idle after `/clear`; new row appeared at 00:17:37.283. Both removed at 00:17:55.352 (revision 3288; the previous poll showed 3286, so the two ends committed between polls) |
| Codex CLI resume | `codex resume` of the retired exit session kept its ID; `/quit` ended it | Retired ID returned as a fresh record at its first prompt, 00:18:36.514 (revision 3294); removed at 00:18:54.080 (revision 3298) |

Every observed end retired its session, the two Claude Code ends that followed a forked child also retired that child, and every same-ID start after retirement created a fresh record, matching the rule above. Claude's `/clear` issues a new session ID; both clients' resume keeps it. Codex CLI 0.156.0 held the cleared session's end until the CLI exited, and its row stayed idle for 55 s after `/clear` until then. A CLI killed without a normal exit would leave that row on the 24-hour expiry. This is client behavior, not a Hub defect; the repository owner accepted it without a follow-up on 2026-09-25.

Evidence limits: Claude Code's debug log named each SessionEnd reason but not its starts, which are inferred from rows appearing. Codex CLI records no hook runs in its logs or rollout, so its emission and the `/quit` times are inferred from the owner, where only an accepted `runtime.ended` removes a row before expiry. The poller did not record parent links; the forked children are attributed by their appearance within 0.15 s of a forked-agent entry in the client log and their removal in their parent's end revision. The owner holds its store exclusively, so retirement guards were not read directly. Each path ran once, and times are bounded by the 0.5 s poll. Unrelated sessions on the owner were excluded by session ID. Claude Code downloaded 2.1.283 during the exit run; that process stayed on 2.1.280, and the `/clear` and resume runs used 2.1.283. No device was commanded and no hook was changed. The only client-state writes were folder trust for the empty directory in both clients and one dismissed Codex update prompt. The private observation log stays outside Git.

## Claude denial interrupts

Claude Code [documents Interrupt](https://code.claude.com/docs/en/hooks#interrupt)
from 2.1.335. The hook runs when an interruption ends a main conversation turn.
The runtime maps only `reason: permission_denied`, including Escape at a permission
prompt. It accepts the documented sources `user`, `session` and `system`.
The source alone cannot identify who denied the request. Stopping work,
rewinding and automatic-mode `PermissionDenied` events do not
establish this outcome.

A new prompt can arrive before the hook finishes. The adapter requires valid
`session_id` and `prompt_id` fields. The core matches them to the pending
approval. The reference lists the prompt ID among common fields but omits it
in the example. If it is absent, the hook sends nothing. The adapter sends only
normal interruption metadata. It skips transcript and title lookup, makes no
permission decision and does not claim completion. A restart cannot supply a
missing denial.

A turn-ending denial closes the known root prompt. While the core remembers
it, a delayed start or approval without a request ID cannot reopen the wait.
A tool result or [Stop](https://code.claude.com/docs/en/hooks#stop-decision-control)
can precede another request on that same prompt. In particular, another hook
can block completion. The first Stop clears the unidentified wait it finds.
A new request stays visible even if another Stop arrives. The second Stop
could be a duplicate. A matching denial still clears the unidentified wait.

[Hub #824](https://github.com/jimmie-potts/agent-device-hub/issues/824)
checked the Mac executables on 2026-12-16. The CLI reported 2.1.292 and
Desktop's bundled Code reported 2.1.345. A [disposable SDK host](https://github.com/jimmie-potts/agent-device-hub/issues/824#issuecomment-7789076246)
confirmed matching prompt IDs on turn-ending denials with that executable.
The Desktop UI and installed delivery need separate verification. For
installed qualification, check the version of each client that shares the
settings file before enabling a single Interrupt entry. In an authorized
throwaway session have the owner deny a card that ends the turn. Verify that
the matching wait disappears within seconds without a second prompt and that
an unrelated wait remains. If a client lacks the hook, omits the prompt ID,
continues the turn or loses delivery, leave the wait visible until further
evidence. The owner can still submit another prompt or use
[manual recovery](https://github.com/jimmie-potts/agent-device-hub/issues/185).

## Claude Desktop host session ID

[Hub #784](https://github.com/jimmie-potts/agent-device-hub/issues/784) maps the Claude Desktop session ID into lifecycle 1.2. The evidence classes for that path differ:

| Claim | Class | Evidence and limit |
| --- | --- | --- |
| Desktop names each Code session `local_<uuid>`, separate from the hook `session_id`, and keeps it across `/clear` | Observed artifact | The [#740 qualification](chompi-controller-qualification.md) read Desktop's session store with Claude Desktop 2.19675 on Windows. The [hook reference](https://code.claude.com/docs/en/hooks) does not document it |
| A Desktop Code process environment carries `CLAUDE_CODE_HOST_SESSION_ID=local_<uuid>` and `CLAUDE_CODE_ENTRYPOINT=claude-desktop` | Observed artifact | #740 saw both variables in Desktop Code processes. Neither is documented as a hook input |
| Hook processes inherit those variables | Installed observation, 2026-10-04 | [#784 closeout](https://github.com/jimmie-potts/agent-device-hub/issues/784#issuecomment-5975964904) observed a Desktop root's matching `hostSessionId` in snapshot 1.3 and its absence on a new interactive CLI root. This qualifies that installed path/version, not all future Desktop releases |
| Mapping | Source | With lifecycle 1.2 selected, the Claude provider adds `hostSessionId` only for the exact `claude-desktop` entrypoint and a valid identifier. Synthetic environments prove the mapping, omission and privacy, not provider delivery |

The provider reads no other environment value and never infers Desktop from a missing variable. Missing evidence leaves the field absent. Desktop and CLI sessions keep the same `claude`/`code` identity and source. The field does not distinguish them as identities, and the owner never merges records by it.
