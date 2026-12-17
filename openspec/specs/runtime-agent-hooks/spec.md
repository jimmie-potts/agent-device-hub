# runtime-agent-hooks Specification

## Purpose
Define the 2.0 agent hook under ADR 0012 (Hub #926): the script that Claude Code's and Codex's hook commands run, which reads an unchanged lifecycle 1.x producer file and publishes one lifecycle observation to the runtime's SDK edge as the producer's converted credential, within the old hook's bounds and fail-open behavior, with its grant, trace, allowlist and measured latency. It is source; the cutover (#840) installs it.

## Requirements

### Requirement: The 2.0 agent hook script

`apps/runtime/bin/monitor-hook.mjs` SHALL be the 2.0 agent hook. Run as a client's hook command, `node monitor-hook.mjs <producer file>` with the hook's JSON on stdin, it SHALL read the producer file (see "The producer file, unchanged"), build a `lifecycle` observation directly with the runtime's own adapter in `apps/runtime/src/hook/`, with no lifecycle 1.x envelope in between, and publish it as `org.bunny.lifecycle.observed` on `bunny.event.lifecycle.<session ID>`, whose subject is the session's entity ID, in one call to the runtime's SDK edge through `publishOnce`, with no stream. The hook SHALL use `lifecycle/2.5` for the two Claude question card events below and `lifecycle/2.0` for its other lifecycle events. The adapter SHALL check the producer's source against the contracts package's supported-source definition. Without a selected lifecycle version the adapter SHALL normalize the hook alone. With version 1.1 or 1.2 it SHALL add that version's title, project and host-session enrichment unless a runtime extension below explicitly excludes it. For unchanged 1.x mappings, its output SHALL be byte-identical to the observation the retained normalizers and the earlier mapping produced for the same hook and producer file. This preserves kebab-case event kinds, the native event ID as `nativeEventId`, known ordering with the identity's source as its authority and every other field. A consumer's acknowledgment SHALL produce nothing. The script SHALL import only by package name, `@jimmie-potts/runtime/hook`, which SHALL load the adapter, the SDK and the contracts and none of the rest of the runtime, so the installer can place it behind the hook link.

#### Scenario: Each accepted observation commits the session
- **WHEN** the hook runs a Claude Code session's `SessionStart`, `UserPromptSubmit` with a `prompt_id`, a Bash `PermissionRequest`, a Bash `PostToolUse` with a `tool_use_id` and `Stop` with an unchanged producer file that selects no lifecycle version, 1.1 or 1.2, against the runtime's gateway
- **THEN** each run exits 0 and writes nothing, the core accepts each observation from the producer's converted source, and each session appears quiet, with its project from 1.1 on, then holds the turn, raises the approval prompt, keeps it after the Bash completion and clears it at Stop with a finished notice

#### Scenario: A subagent
- **WHEN** the hook runs `SubagentStart` and `SubagentStop` for a subagent of a session the core holds, of a session it has not seen, and of a session its producer said is top-level, and a `SubagentStart` whose agent ID is its own session's
- **THEN** each subagent's record has the known parent in its own source and no project or host session ID, each parent counts it as working until its stop, a top-level parent stays top-level, and the hook drops the one that names its own session; an observation whose known parent is in another source or on another host, or is the child's own session, is refused at the edge with `invalid-message` and never reaches the core

#### Scenario: Each lifecycle version
- **WHEN** producers that select no version, 1.1 and 1.2 run the hook, with and without a receipt, in a Claude Desktop hook environment
- **THEN** each session reaches the core. For events eligible for enrichment, 1.1 and 1.2 carry the project and only 1.2 carries the host session ID

#### Scenario: Every 1.x event kind
- **WHEN** every retained 1.x fixture, producer lifecycle version and title source runs through the runtime's adapter and through the retained normalizers with the earlier mapping
- **THEN** the two observations are byte-identical, titles included, and an acknowledgment produces nothing in both

#### Scenario: A failed call and an uncorrelated batch
- **WHEN** a different tool reports `PostToolUseFailure` and a `PostToolBatch` arrives on the prompt of an unidentified permission
- **THEN** the permission remains pending. The hook reports only the tool failure as a completion and silently ignores the batch.

### Requirement: Claude denial interrupts identify the turn

The runtime hook SHALL admit a Claude Code `Interrupt` only for a root session
with valid `session_id` and `prompt_id`, a source of `user`, `session` or
`system` and reason `permission_denied`. This runtime-only input SHALL emit
`turn-interrupted` without title, project or host session enrichment, paths,
prompt content, reason or tool data. The interruption SHALL clear the
matching turn's approval without a request ID and preserve all other approvals.

The core SHALL privately remember up to 256 distinct known root Claude
prompts per session for accepted unordered denials and Stops received
during another prompt's work or wait. Refusal at the notice limit SHALL
leave the guard unchanged. Remembered prompts SHALL resist delayed starts
and repeated Stops across restart. Only a denial SHALL bar a later
unidentified approval on that prompt. Session retirement SHALL preserve
the remembered IDs within the existing retirement limit, giving the
current and ending prompts priority.

#### Scenario: Denial ends the prompt

- **WHEN** a prompt has an unidentified approval and Claude reports a qualifying denial interrupt for it
- **THEN** that approval clears without another prompt, a finished notice or a permission decision by the hook

#### Scenario: A delayed interrupt follows a new prompt

- **WHEN** the old prompt's denial arrives after another prompt has an approval
- **THEN** the new approval, requests with IDs and other sessions stay intact

#### Scenario: Missing denial evidence

- **WHEN** the hook receives no prompt ID, an invalid ID, a child event, an unknown source, a different reason or only an automatic denial event
- **THEN** the hook sends no interruption and cannot dismiss the pending approval

#### Scenario: A delayed request follows a denial

- **WHEN** a denial interrupt arrives before a distinct approval request on the same prompt
- **THEN** the unidentified request cannot reopen the approval, including after restart, and an identified request is still admitted

#### Scenario: A blocked Stop allows another request

- **WHEN** Claude emits Stop, another permission request on the same prompt and a second Stop
- **THEN** the request stays visible, no second finish is published and a subsequent matching denial clears the unidentified request

#### Scenario: Another turn is active

- **WHEN** a different Claude prompt stops during the selected prompt's work or wait and its delayed start and repeated Stop arrive later
- **THEN** the delayed events leave the selected turn, work, notice and approval intact and no private marker appears in a public record

#### Scenario: The session identity is reused

- **WHEN** an unselected prompt stops or ends in denial and the session later ends and resumes on a new prompt
- **THEN** SessionEnd retires the root and its children, and a delayed start for the remembered prompt cannot displace the resumed prompt's wait

### Requirement: The producer file, unchanged

The hook SHALL read the client's existing lifecycle 1.x producer file with the old hook's checks: opened without following a link, an owner-only regular file with one link of at most 8 KiB, holding exactly `enabled`, `endpoint`, `qualified`, `source` and `token` and an optional `lifecycleVersion` of `1.1` or `1.2`, enabled and qualified, with a token of 43 base64url characters and an endpoint `http://127.0.0.1:<port>/api/monitor/v1/events` without credentials, query or fragment. A `receipt.json` beside it, when there is one, SHALL be private, `installed` and match the producer's token, directory, endpoint, qualification, version and source. The hook SHALL use only the endpoint's host and port and the token, and SHALL publish as `bunny/parts/<ID>`, where the ID is `hub-` and the first 32 hex digits of the SHA-256 of the producer's source configuration without its hook name, as canonical JSON: the ID the Hub's setup gave the producer's credential, and the source `convertHubEdge` gives it. The hook SHALL never write the producer file or its receipt.

#### Scenario: A producer file the hook may not use
- **WHEN** the hook runs with no argument or two, or with a producer file that is missing, a link, a second hard link, readable by others, a directory, over 8 KiB, not JSON, with an unknown member, disabled, unqualified, with a token not in the Hub's form, an unknown lifecycle version, or an endpoint on another host, over https, on another path, with a query or with credentials, or beside a receipt that is still applying, holds another token, is readable by others, or names another source, endpoint, directory, lifecycle version, qualification or receipt version
- **THEN** each run exits 0 and writes nothing, nothing reaches the core, and the valid producer file beside them still works, as does a receipt that lists the source's members in another order

#### Scenario: The converted credential's source
- **WHEN** the source is derived for a producer configuration, and the Hub's credential of that ID is converted with `convertHubEdge`
- **THEN** the ID equals the Hub's `producerPrincipal` for that configuration whatever its hook name, and the converted credential acts as the derived source with no device widened

### Requirement: Claude question cards

The current hook SHALL report a Claude `PermissionRequest` with the exact own data string `tool_name` of `AskUserQuestion` as a question without a request ID. It SHALL mark only the same tool's valid root `PostToolUse` or `PostToolUseFailure` with a known turn and tool-use ID as completion of a question dialog. The hook SHALL read no question, answer, tool input or tool result, make no decision and retain its silent deadline.

#### Scenario: Question or permission
- **WHEN** Claude asks a question, requests Bash or ExitPlanMode, or omits or malforms the tool name
- **THEN** only the exact question maps to a question card. All other requests remain approvals. Codex classification stays unchanged.

### Requirement: Bounded, quiet and fail-open hooks

Every path of the hook SHALL write nothing to stdout or stderr and exit 0, except unfinished native filesystem or DNS work at the deadline, which `process.exit` would wait for: the hook SHALL then end itself by `SIGKILL`. The hook SHALL make no permission decision, retry, device call or child process. A deadline 2.9 s from the process's start SHALL be armed before anything loads and SHALL end the process, inside the clients' 3 s hook timeout, whatever the runtime does; the publication SHALL get what is left of it. A hook whose work is done SHALL exit once no native filesystem or DNS worker remains. A check that cannot tell whether one remains SHALL count as none, so the hook still exits 0. Input over 8 MiB, input that is not UTF-8 JSON, and a hook the normalizers do not map SHALL end the hook with nothing sent. A refused, revoked or unknown credential, a stopped runtime and a lost answer SHALL end it quietly too: the observation is lost, and nothing sends it again.

#### Scenario: A stopped runtime or a refused credential
- **WHEN** the hook runs against a port nothing listens on, or with a token the runtime does not hold
- **THEN** it exits 0 at once and writes nothing

#### Scenario: A runtime that never answers
- **WHEN** the hook runs against a listener that takes the call and never answers, or its client never closes stdin
- **THEN** it exits 0 on its own once its 2.9 s budget passes, within 3 s of its start, and writes nothing

#### Scenario: A file read stuck at the deadline
- **WHEN** a file read in the hook's process is stuck in an `open` that never returns, as a title read on a stalled mount is
- **THEN** the hook publishes its observation and ends by `SIGKILL` at its 2.9 s budget, within 3 s of its start, writing nothing; a FIFO as the transcript, which the title read opens without blocking, ends the hook at once with exit 0, and so does a process whose check for a pending read throws

#### Scenario: Input the normalizers do not map
- **WHEN** the hook gets no input, input that is not JSON or not an object, no hook name, a hook the normalizers do not map, no or a malformed session ID, input over 8 MiB or input that is not UTF-8
- **THEN** it exits 0, writes nothing and nothing reaches the core

#### Scenario: Native DNS remains blocked
- **WHEN** either hook entrypoint starts a native hostname lookup that cannot finish within the hook budget
- **THEN** its own hard deadline ends it silently by signal within the existing client timeout without waiting for the resolver; no HTTP observation has been sent, and an independent controller does not enforce the deadline

### Requirement: The producer's grant

A producer's converted credential, with `ingest` alone, SHALL publish lifecycle observations and nothing else: a command, a subscription, a sync, a read on `/api/v2`, a publication on another key and another family's message on a lifecycle key SHALL each be refused with `forbidden` before anything reaches the bus. `GET /api/v2/authority?scope=ingest` SHALL answer 200 with the token, and every other scope `forbidden`, as an operator checks a producer added by hand until grant operations exist (owner decision, 2026-10-07).

#### Scenario: Outside the grant
- **WHEN** a producer's token requests `approval-recover`, subscribes, syncs, reads the sessions, publishes a lifecycle observation on a `turn-ended` key and publishes a `turn-ended` occurrence on a lifecycle key
- **THEN** each is refused with `forbidden`, the core receives nothing, and the same token's lifecycle observation on its own key is published

### Requirement: Trace and allowlist

Each observation SHALL start a new sampled trace, carried in the message and in the call's `traceparent` header, and the core's record of its intake SHALL carry that trace and the message's ID. Only what the normalizers' allowlist keeps SHALL leave the hook: no prompt, tool input, tool response or transcript, and the token only in the `authorization` header.

#### Scenario: The intake record carries the hook's trace
- **WHEN** a hook's observation is published
- **THEN** the core's `message.received` record with outcome `accepted` carries the observation's trace ID and message ID

#### Scenario: Dropped content
- **WHEN** a prompt, a tool's input and a tool's response carry a private canary
- **THEN** no log record, session record or message holds it, and none holds a token

### Requirement: Hook latency measured end to end

`apps/runtime/scripts/measure-hook.mjs` SHALL measure the hook from its start to its exit against a disposable runtime's edge: the shipped entry point with the core, its gateway and one converted producer credential, each hook a new Node process with an unchanged producer file and a synthetic payload. It SHALL report the median and the worst of at least 20 runs, check that the core accepted each, and measure a stopped runtime and one that never answers.

#### Scenario: The measurement
- **WHEN** the script runs 25 hooks through a session, 5 against a stopped runtime and 3 against one that never answers
- **THEN** it prints each run and a summary with the median and worst of each case and the count the core accepted, and removes its runtime and state

### Requirement: Local Codex hook with version-selected titles
Except for PermissionRequest on an explicitly enrolled server with active routed request coverage, the local Mac Codex wrapper SHALL reuse the existing bounded SDK hook for root SessionStart except compact, UserPromptSubmit, PermissionRequest, Stop, Interrupt and SessionEnd, and for SubagentStart and SubagentStop. For a root event it SHALL discard any input with an own agent_id property and forward only hook_event_name, session_id and optional turn_id; UserPromptSubmit, PermissionRequest, Stop and Interrupt SHALL require a valid turn_id. For SubagentStart and SubagentStop it SHALL require a valid own agent_id that differs from session_id, and SHALL forward only hook_event_name, session_id as the parent selector and agent_id, never turn_id. It SHALL discard whole any other input with an own agent_id property, including a child's PermissionRequest. It SHALL never open supplied paths, retain or publish raw private fields, change notify, decide permissions or command devices. A producer without lifecycleVersion SHALL publish without title lookup. A producer explicitly selecting lifecycleVersion 1.1 or 1.2 SHALL reuse the existing bounded title reader over session_index.jsonl in the hook process's Codex home for root events, preserving title validation, truncation and lookup limits. No supplied cwd, transcript, prompt, response, tool input or agent type SHALL reach enrichment. Producer and receipt validation SHALL precede input consumption. Delivery SHALL remain silent and fail open under the existing deadline without retries.

#### Scenario: Private or child input
- **WHEN** a hook includes prompt, reply, tool name or input, cwd, transcript path, agent type, agent transcript path or agent_id
- **THEN** private fields are discarded without path reads, and a child input other than SubagentStart or SubagentStop produces no observation, never one attributed to the parent

#### Scenario: A Codex approval
- **WHEN** a root PermissionRequest with a valid turn_id on an unobserved launch is followed by that turn's Stop or Interrupt, a newer turn's prompt or a SessionEnd
- **THEN** the core removes the approval without a request ID on that turn. A PermissionRequest without a valid turn_id sends nothing

#### Scenario: Interrupt clears only the matching approval
- **WHEN** the core accepts an Interrupt for a known turn with an approval without a request ID
- **THEN** it clears that marker once, preserves approvals with request IDs and requests on other turns, and creates no finished notice or permission decision even when work remains unknown

#### Scenario: A Codex subagent
- **WHEN** SubagentStart and SubagentStop carry a valid agent_id under a parent session_id, including a parent the core has not seen, or carry no usable agent_id or session_id
- **THEN** the child is its own session with the known parent selector, an unknown turn and no title, the parent stops counting it as working at its stop, the parent keeps its own turn, and an unusable payload sends nothing

#### Scenario: Version-selected title and rename
- **WHEN** a qualified producer selects lifecycleVersion 1.1 or 1.2 and its local title index contains the session's title
- **THEN** a selected hook publishes the bounded validated title with its existing local identity and lifecycle observation; a later hook carries a changed index title without project or transcript fields

#### Scenario: Title unavailable or not selected
- **WHEN** the producer omits lifecycleVersion, or a selected lookup has no usable matching title
- **THEN** activity still publishes without a title, allowing the display's existing neutral fallback; no missing title invents activity or read evidence

#### Scenario: Installed local coverage
- **WHEN** the approved local Desktop and native CLI each run a controlled ordinary session
- **THEN** observed events reach the dashboard under the shared local identity, with supported gaps stated explicitly and existing notify preserved

#### Scenario: Cloud orchestration or unavailable hub
- **WHEN** orchestration cannot emit local hooks or the hub is unavailable
- **THEN** no coverage is claimed for that path and the hook returns silently without blocking agent work

### Requirement: A subagent stop settles child work without creating an unread reply

The runtime core SHALL recognize an unordered Claude or Codex child stop with a consistent known parent and no turn as evidence of idle child work. It SHALL leave the child and parent identities, pending attention, earlier outcomes and reader acknowledgments intact. It SHALL NOT infer completion of a user turn or create a notice for the stop.

#### Scenario: Parent still needs attention

- **WHEN** a running subagent stops while the parent has a pending request
- **THEN** the child contributes neither working nor unconfirmed work, the parent keeps the request and the child creates no new unread card or turn completion occurrence

#### Scenario: Duplicate stop and restart

- **WHEN** a child stop repeats, or an earlier start arrives after that stop and the owner restarts
- **THEN** the child remains idle with no new notice, and the shared parent counts stay clear

#### Scenario: Resumed child

- **WHEN** a later start reports resumed work and a stop observed before that start arrives late
- **THEN** the resumed child remains active until a current stop and the earlier stop cannot remove any pending attention

#### Scenario: Independent evidence

- **WHEN** child activity arrives for a missing parent session or a conflicting parent selector
- **THEN** the core creates no parent session from the child and counts a conflicted child under neither parent

### Requirement: Explicit qualified private HTTPS producer

The runtime hook SHALL accept the existing producer format with an additional
`transport: "private-https"` only for an HTTPS endpoint whose path is
`/api/monitor/v1/events`, without URL credentials, query or fragment. It SHALL
use that endpoint's origin with the existing SDK publication path. A remote
producer SHALL require a private installed version-1 receipt whose token,
directory, endpoint, qualification, lifecycle version, source configuration and
`input.transport` match. An absent transport SHALL retain the existing local
loopback rule and optional-receipt compatibility. A URL change alone SHALL NOT
inherit local qualification. All existing file, size, permission, normalizer,
wrapper sanitization, trace, no-retry and 2.9-second fail-open rules SHALL remain.

#### Scenario: Explicit remote qualification
- **WHEN** a private enabled qualified HTTPS producer selects `private-https` with its matching installed receipt
- **THEN** its one observation is published through verified HTTPS as its granted source

#### Scenario: Missing or changed remote receipt
- **WHEN** the remote receipt is absent, applying, unsafe, or names a different transport, token, directory, endpoint, lifecycle version or source
- **THEN** the hook sends nothing and remains silent and fail open

#### Scenario: Old local qualification
- **WHEN** an existing local producer has no transport member, with or without its matching receipt, or its URL alone is changed to HTTPS
- **THEN** the local producer still works and the URL-only change emits nothing

#### Scenario: Host loss or half-open route
- **WHEN** credentials are missing or revoked, DNS/TLS is unavailable, a host sleeps, or an HTTPS peer takes a publication without answering
- **THEN** the hook ends within its existing budget, queues and retries nothing, and missing observations establish neither connectivity nor completion

### Requirement: Native producer setup and endpoint switching

The setup procedure SHALL identify the actual execution host and supported
Codex or Claude client path, reuse stable provider/client/host/source identity
and grant each selected producer only its own ingest source. It SHALL document
native startup/sign-in, private credential provisioning, receipt qualification,
manual pause/revocation and explicit endpoint switching separately from the core
container lifecycle. It SHALL preserve notify and unrelated settings and hooks.
Actual client qualification SHALL remain separate from source and disposable
TLS tests. An iPhone-driven session SHALL use its actual supported execution
host; a phone UI SHALL NOT establish local hook coverage for cloud-only work.

#### Scenario: Four selected feeds
- **WHEN** normalizer-produced Codex and Claude observations on two hosts use the same session identifier
- **THEN** four independent records retain their own activity, attention and notices, while duplicates or rejected observations add no owner or mixed state

#### Scenario: Endpoint switch
- **WHEN** the operator selects a new qualified core endpoint
- **THEN** the producer stays disabled until its endpoint, private grant and matching installed receipt are verified, with no queue, fallback credential or automatic replay

### Requirement: Claude terminal offers an explicit bound read action

The qualified Claude terminal extension SHALL offer an explicit action for a successful completed root result. It SHALL correlate the native extension turn with the classic lifecycle prompt ID, preserve the native session identity, and discard an incomplete or inconsistent mapping. It SHALL freeze the selected target when the pane opens and retain it if another result completes. Opening, rendering, completion and headless execution SHALL emit no positive receipt.

The extension SHALL use a bounded host helper with the selected private producer file. The helper SHALL use existing SDK sync and publication, with no state polling, automatic retry or device wait. It SHALL bind only the matching finished lifecycle turn and publish only allowlisted lifecycle/2.1 metadata. It SHALL distinguish confirmed state from a sent but unconfirmed observation. Unsupported native versions or UI kinds SHALL remain unavailable.

#### Scenario: Native prompt and turn IDs differ
- **WHEN** the extension observes a root prompt, its native turn start, its matching classic Stop and successful turn completion
- **THEN** its action identifies the lifecycle prompt that the existing hook sent, even when the extension turn ID differs

#### Scenario: Old pane after a new result
- **WHEN** result B completes while the pane for A remains open and the user clicks A
- **THEN** the action retains A's mapped identity and frozen owner target

#### Scenario: No action or incomplete mapping
- **WHEN** a pane renders without a click, the client is headless, the turn is a child, interrupted or failed, the prompt mapping is missing, or the session is cleared
- **THEN** no positive read observation is published

#### Scenario: Unavailable helper
- **WHEN** configuration is unsafe, the endpoint refuses access, the owner has no matching finished record, or the helper reaches its deadline
- **THEN** agent behavior and permission decisions are preserved, no retry starts, and no successful read is claimed

#### Scenario: Private fields
- **WHEN** native hook inputs contain prompt, response, transcript path, tool content or credentials
- **THEN** none of those fields enters the helper input, lifecycle message, session provenance or diagnostic output

### Requirement: Correlate routed Codex Desktop requests on the originating connection

The Mac observer SHALL support explicit enrollment with the local Codex lifecycle producer independently of read receipts. Only a qualified Desktop initialization on the selected stdio connection may admit routed requests. It SHALL bind each supported request to the server lifetime, typed request ID, thread and turn. Only a matching server resolution may remove that identified wait. The observer SHALL use the existing lifecycle messages and keep native traffic unchanged. No prompt, answer, tool input, tool output or credential may enter an observation or diagnostic.

#### Scenario: Overlapping decisions and questions

- **WHEN** a command approval and a file approval overlap a blocking question, and the file approval resolves first
- **THEN** the core retains the other approval, the question and any unidentified wait, including after duplicate resolutions and long silence

#### Scenario: Nonblocking questions and MCP tools

- **WHEN** an observed connection receives an explicitly nonblocking question, a blocking question and a form marked as an MCP tool approval
- **THEN** work can continue during the first question, the second requires input and the approval stays separate from both

#### Scenario: Incomplete initialization

- **WHEN** the client excludes resolution notifications or enrollment finishes after the handshake
- **THEN** the connection retains hook coverage and never takes ownership of later requests

#### Scenario: Review and escalation

- **WHEN** an automatic review completes and later escalates to a human request on an observed launch
- **THEN** only the routed request raises human attention and its matching resolution ends it without asserting permission or execution success

#### Scenario: Wrong identity or lost evidence

- **WHEN** an ID has the wrong type, thread or connection, or coverage is incomplete after a gap or restart
- **THEN** missing evidence never retires a pending wait and the observer never answers a native request

#### Scenario: One approval producer

- **WHEN** the explicitly enrolled active observer owns the server invoking the matching Mac permission hook
- **THEN** that pre-review hook yields to native request reporting on that launch only. Other hooks, ordinary launches, unsupported clients and unrelated processes retain their existing behavior

#### Scenario: Publication failure

- **WHEN** a publication cannot be confirmed
- **THEN** native traffic proceeds unchanged and bounded retries preserve the original event identity and sole producer. A permanent, uncertain or exhausted delivery degrades coverage and returns future requests to hooks until relaunch

### Requirement: Qualified Codex Desktop read actions preserve the native target

An explicitly enrolled Codex Desktop observer using the qualified native protocol SHALL correlate the actual client's native read request and successful response on the same controlled connection. It SHALL require an observed unread revision and the matching latest completed native turn before the request. It SHALL bind the existing lifecycle session's full identity, generation, known turn and finished notice at that request, and SHALL never bind a delayed response to a later owner target. It SHALL preserve `codex/local` identity and emit only the existing provider-client lifecycle/2.1 receipt for a read action.

The observer SHALL NOT issue native read updates, infer a read from shared notifications or absent markers, capture prompt/reply/transcript content, or publish title/archive evidence. It SHALL require a distinct qualified source credential and use the existing SDK sync/event stream. It SHALL leave native protocol bytes and permission decisions unchanged. Bounds, expired correlation, malformed traffic, lost owner freshness, unsupported protocol shapes and observation errors SHALL suppress affected receipts while native traffic continues. Reconnection SHALL discard pending actions and require fresh evidence; no offline read action SHALL replay automatically.

#### Scenario: Open one completed thread
- **WHEN** the qualified Desktop opens completed thread A and its native read request succeeds while thread B remains unopened
- **THEN** only A's frozen completed owner target receives a receipt
- **AND** B's read state remains unchanged

#### Scenario: Oversized native traffic interrupts read observation

- **WHEN** an oversized frame interrupts a candidate read
- **THEN** the observer discards affected evidence, forwards native bytes unchanged and bounds memory while draining the frame
- **AND** only a fresh qualified sequence after a trustworthy boundary can produce a receipt, with client request IDs still checked for ambiguity

#### Scenario: Native action is not established
- **WHEN** a snapshot or notification arrives without the matching Desktop request, the request fails, the latest completed turn is unknown, or an explicit unread action occurs
- **THEN** no positive receipt is produced from that evidence

#### Scenario: A newer turn or connection replaces the observed target
- **WHEN** a newer turn begins, pending correlation expires, or the native/owner connection loses freshness before publication
- **THEN** the pending action is discarded and cannot be rebound after recovery

#### Scenario: Observer is unavailable
- **WHEN** enrollment is absent or unsafe, the native protocol is unsupported, parsing exceeds its bounds, or the receipt endpoint fails
- **THEN** native input and output continue unchanged without waiting for B.U.N.N.Y. or a device
- **AND** the observer makes no successful-read claim

#### Scenario: Native exit while collection is stalled
- **WHEN** the native app-server exits while a collector filesystem or DNS operation remains blocked
- **THEN** the observer forwards the completed native output and ends within its bounded shutdown period without waiting for that operation
- **AND** it uses `SIGKILL` if native work does not settle; an ordinary exit retains the native exit code

#### Scenario: Explicit installation
- **WHEN** the operator selects the qualified Desktop launcher and dedicated producer configuration
- **THEN** observation belongs only to that controlled native connection and provider feed
- **AND** personal hooks, agent permissions and unrelated running clients are unchanged

#### Scenario: Compatible application updates
- **WHEN** the selected Codex application or its bundled native executable changes version or build but its native read protocol retains the required evidence
- **THEN** the observer continues to admit matching read actions with the same enrolled producer identity and credential
- **AND** version labels alone neither qualify nor reject an action

#### Scenario: An update changes essential evidence
- **WHEN** updated native traffic omits or changes the required client identity, turn selection, unread revision, read operation or successful changed-revision response
- **THEN** that traffic produces no positive receipt and native traffic continues unchanged
- **AND** a shared notification or an apparently newer version cannot substitute for the missing evidence

#### Scenario: Launch inspection
- **WHEN** the operator checks the launcher against the selected Codex bundle
- **THEN** the check reports observed versions and whether the observer can be selected for that bundle without opening the application
- **AND** it does not claim protocol compatibility, a human action or installed acceptance merely from those versions

### Requirement: A single Mac launch reports current Codex observation

The Mac launcher SHALL offer a single action to open the selected Codex app with its reviewed observer or activate the running app. It SHALL preserve ordinary starts, preflight and read enrollment. It SHALL NOT quit a running app, start a service, decide permissions or inject protocol requests. A bounded local check SHALL report current observation separately from SDK acceptance. An ambiguous or missing observation SHALL report degraded coverage. This indication SHALL have no authority over the core, hooks or client behavior.

#### Scenario: Cold and warm launch

- **WHEN** the owner starts the selected app and activates it again while it runs
- **THEN** the requests select one application without a competing server
- **AND** a check distinguishes a qualified initialized observer from one that also reports SDK acceptance

#### Scenario: Existing unobserved app or failed collection

- **WHEN** the active application bypasses the observer, enrollment is missing, initialization fails, or publication fails
- **THEN** a completed launch check reports degraded coverage without altering the active application
- **AND** a launch failure is distinguishable from accepted activation with degraded coverage

#### Scenario: Concurrent launch and replacement

- **WHEN** startup races a second click or an observed application exits and another replaces it
- **THEN** coverage belongs only to the current selected instance and its observer
- **AND** an ambiguous snapshot, truncated title or stale process cannot establish observation

#### Scenario: Inspection without launching

- **WHEN** the owner checks observation without asking to launch
- **THEN** the result reflects the current process evidence and does not open or activate an application
- **AND** no local path, process identifier, credential or native content appears in the result

### Requirement: Observe a selected Codex terminal UI on its originating connection

An explicit Mac launch SHALL keep the official terminal UI and its native app server in charge of the session and every permission decision. It SHALL confine the connection to that launch, preserve native traffic and terminal input and output, and use only the selected local lifecycle producer for routed evidence. It SHALL keep personal settings, credentials, native traffic and device controls out of diagnostics.

#### Scenario: Overlapping requests and cancellation

- **WHEN** the qualified terminal asks for two approvals in the same turn and the server reports one resolved after cancellation
- **THEN** only that wait ends. The other approval, questions, child sessions, work, notices and any unidentified wait retain their own evidence
- **AND** the terminal receives the same native bytes regardless of observation or publication failure

#### Scenario: Lost or incompatible evidence

- **WHEN** initialization fails, the client declines resolution notifications, a frame becomes unreadable, a reply is missed or the connection breaks
- **THEN** the observer derives no resolution from the gap, a client answer, automatic review or tool completion. Unqualified launches retain ordinary hooks and no later connection can clear an earlier pending request

#### Scenario: Native fallback and exit

- **WHEN** a caller uses ordinary or ephemeral execution, a script that wraps the native executable, a nested or unselected CLI, or an unsupported launch option
- **THEN** native arguments, streams, exit behavior and anonymous hook coverage remain available without a second decision producer
- **WHEN** startup fails before the terminal launches or the selected terminal exits
- **THEN** the launcher removes its temporary listeners and stops its own server. A cancelled startup cannot launch another CLI, including during cleanup. The launcher never replays a session

#### Scenario: Redirected streams and failed launches

- **WHEN** the caller supplies delayed input or pauses while reading redirected output
- **THEN** the selected CLI retains its blocking streams, literal arguments and native exit behavior
- **WHEN** the selected command cannot start
- **THEN** the launcher exits 127 with a fixed error, without disclosing paths or arguments or running plain text as a shell script

#### Scenario: A blocked read outlives the terminal

- **WHEN** the terminal exits while the observer is still waiting on the producer or its receipt
- **THEN** native output reaches the caller, the private server stops and the observer exits within a bounded time even if the read never completes

### Requirement: Observe automatic Codex goal turns

The qualified Desktop observer SHALL report a distinct automatic root turn on the same connection after a completed active-goal turn when the synced session and selected lifecycle feed agree. It SHALL keep prompted turns and normal terminal hooks with their existing producer. It SHALL discard ambiguous candidates and SHALL NOT use tool traffic, elapsed time or a permission request as a start.

#### Scenario: A goal continues without a prompt

- **WHEN** the server starts a new in-progress root turn after a completed active-goal turn without a client start and the owner copy binds the predecessor
- **THEN** the observer queues one continuation start through the lifecycle SDK and preserves native traffic

#### Scenario: A competing start or gap

- **WHEN** the client requests a turn, the session copy loses sync or the native sequence is incomplete
- **THEN** the observer discards the candidate without creating a wait, clearing one or reporting a duplicate start

#### Scenario: A terminal hook is absent

- **WHEN** the observed continuation fails or is interrupted without a matching terminal hook
- **THEN** its matching server completion can report the end or interruption without a permission decision or success claim

### Requirement: Observe explicit Codex goal resumption

The enrolled Desktop observer SHALL match an explicit activation to a loaded root, a successful native request and a new in-progress root turn on the same connection. It SHALL preserve ordinary hooks, reads, questions and permission authority.

#### Scenario: Resume a held goal

- **WHEN** the owner activates a paused or blocked goal without a new prompt and the native root starts before the matching reply
- **THEN** the observer reports the bound start once after confirming the request
- **AND** a matching failed or interrupted terminal without a terminal hook can finish only that turn

#### Scenario: Activation without work

- **WHEN** activation alone succeeds, another prompt starts, the thread is a child or the connection loses evidence
- **THEN** the observer assigns no new work from that activation

#### Scenario: A prompt or prior turn could explain the notification

- **WHEN** a prompt still awaits its response, its response identified the turn, or the root load already contains that turn
- **THEN** the observer emits neither a resume nor its terminal fallback for that turn
