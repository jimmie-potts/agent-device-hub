## ADDED Requirements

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

## MODIFIED Requirements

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
