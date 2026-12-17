# Qualifying the local Mac Codex hook

The Mac hook reports supported local Codex Desktop and CLI activity to the
core on the same Mac. Both clients share user hook settings and their hook
payloads do not identify the client surface. Use the shared Codex client
`local`; label the feed Mac Codex. Do not label these events Desktop or CLI
based on process ancestry, environment guesses or transcript files.

Cloud-orchestrated work is outside this connector, including work whose tools
execute on the Mac. See the [Codex hooks guide](https://learn.chatgpt.com/docs/hooks)
and [environment modes](https://learn.chatgpt.com/docs/environments/modes).
The [runtime guide](../apps/runtime/README.md) owns lifecycle publication and
the [manual container guide](bunny-container.md) owns core operation.
GitHub [#1183](https://github.com/jimmie-potts/agent-device-hub/issues/1183) owns
delivery and installed acceptance.

## Observed Desktop approvals

To observe routed requests, append the Mac hook's **same absolute producer
path** to the [Desktop launcher](../apps/runtime/READ-RECEIPTS.md#codex-desktop).
Keep the separate read producer in its original position.

```sh
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs /Applications/ChatGPT.app /private/codex-read/producer.json /private/codex-local/producer.json
```

Use a coordinated cold start. A running singleton can keep its old connection.
The launcher never changes a permission policy. The read credential grants no
lifecycle coverage. The observer checks the private loopback lifecycle producer
before Desktop initialization finishes. If the client opts out of resolution
notifications or enrollment finishes late, hooks keep reporting. Only a
connection that passes both checks can yield its pre-routing hint. The hook checks
the selected path and verifies the live observer and direct child within its
existing deadline. A nested CLI, different producer, failed check or degraded
observer retains the hook fallback. All other hook events continue normally.

Check the public session record with two overlapping disposable requests.
Command, file, permission and marked MCP tool approvals each get a distinct
opaque ID. A blocking question or other MCP elicitation with a thread and
turn requests input. An explicitly nonblocking question can coexist with
ongoing work. A question without a blocking flag stays unclassified. An automatic
review produces no human wait. After escalation, expect a wait only when the
server routes a request. After answering one, check that only its matching
wait disappeared, even on denial. `serverRequest/resolved` establishes that
the request ended. It says nothing about the choice or tool success. Client
replies, silence and later tool activity never substitute for that signal.

The observer keeps up to 128 pending requests and 65,536 distinct server
request IDs per connection. Read timeouts do not expire requests. A large
snapshot can invalidate a read without losing a decision. An unreadable
envelope, oversized server request, reused ID or lost connection can leave a
wait visible. The observer queues up to 256 observations in memory and retries
transient SDK failures in order for up to 30 seconds from observation with
the same message and trace. While retrying, it remains the only producer for
routed waits. If delivery fails permanently, becomes uncertain or exhausts
the retry budget, new requests return to hooks until relaunch. The observer
can still forward matching resolutions for requests it already admitted on
an intact stream. It never delays native shutdown for delivery.

If coverage degrades, check the selected producer and runtime before a
coordinated relaunch. A fresh connection cannot reconstruct missed decisions.
Verify a fresh request and resolution before claiming recovery. Preserve
earlier waits without matching evidence. To return to hook-only approvals,
quit normally, verify the old observer has ended and relaunch with the two
original arguments. Keep the previous release until its processes have exited.

## Automatic goal continuations

The [Desktop launcher](../apps/runtime/READ-RECEIPTS.md#codex-desktop)
uses both existing enrollments. The synced session copy identifies the
completed root. Only the matching local lifecycle producer can report
new work. Observing a continuation never marks a reply as read.

The [app-server](https://learn.chatgpt.com/docs/app-server) can start a
goal turn without UserPromptSubmit. The observer looks for a Stop hook,
an active goal update and a successful completion for the same root turn.
The next server start must identify a different in-progress root turn
without a client turn ID. It must arrive within 30 seconds on the same
connection. A client request to start work, a lost frame or a sync gap
discards the candidate. This limit applies only to matching adjacent
notifications. Silence never stops work or dismisses an approval.

A sync gap drops starts still waiting in the observer queue. A turn already
sent can still report its exact terminal on the same native connection.
Steering work or replaying the previous completion does not erase this
binding. An Interrupt that reaches the owner before a queued start prevents
it from reviving that turn. The owner keeps at most 256 interrupted turn
IDs privately on the selected finish. At that limit it refuses further
automatic starts on that finish. A new prompt can still select work. The
guard never hides a later permission request. A closure or gap also cancels
future attempts to send a refused start for the affected connection or thread.

The core accepts the handoff only on the same generation and completed
predecessor with no pending attention. Stop and Interrupt remain the usual
terminal signals. A failed or interrupted continuation without its terminal
hook can report its matching end from the server. An end alone establishes
neither success nor a permission decision.

To verify with disposable data, compare a prompted turn, an automatic
continuation and a failed continuation. Expect one start per turn, the same
session generation, a return to idle after the end and no change to read
evidence from observation alone. A missing enrollment, stale copy, incompatible
notification or unobserved launch can leave a start unreported. A permission
hint cannot repair it.

## Explicit goal resume

A paused or blocked goal can resume without a new prompt. The enrolled
observer checks the loaded root, the status-only activation request and
matching successful replies on the same connection. It requires an active
goal update, active thread status and a distinct in-progress root start
with no client turn ID. The turn can start before the reply. Activation
alone also succeeds for an unloaded thread and establishes no work.

The observer binds the synced finish when available. For an absent or
unselected idle root, the [fresh resume](../packages/event-contracts/MAPPING.md#lifecycle-observation)
identifies the start separately. A delayed SessionStart keeps current work.
Outstanding prompt requests and turn IDs from prompt replies or loaded
history exclude competing starts. The observer forwards a routed wait
immediately. A matching start preserves the wait, even if the activation
reply arrived later.
A conflicting selection or wait, unsupported thread, incomplete
sequence or lost copy prevents admission. The ordinary Stop and Interrupt
hooks still own the terminal. Only a matching failed or interrupted native
completion without its terminal hook supplies a fallback.

To check this path, use a private server with a synthetic profile and
loopback model. Hold the first turn while setting a goal and blocking it.
Finish that turn, then activate the goal on the same connection and in a
separate run after closing the server and resuming the stored thread.
Expect the same working status on the dashboard and both display readers
during the second turn, including with SessionStart absent. Verify the
matching terminal and repeat with an ordinary prompted turn. Keep account
access, real conversations and physical displays outside the exercise.

## Observe one terminal launch

Use Node 24, the absolute path to the official Mac CLI and the **same absolute
producer path** as the local Codex hook. Keep the command local to the selected
launch. It needs no shell alias, profile edit, separate service or new token.
Select the native executable or a symlink to it, such as the Homebrew path
below. The launcher checks for a single-architecture arm64 or x86-64 Mach-O
executable before probing its version. An npm script can report the same
version while starting the server in a grandchild, so scripts keep native
hooks and receive the original arguments.

```sh
node /reviewed/release/apps/runtime/bin/codex-with-cli.mjs /opt/homebrew/bin/codex /private/codex-local/producer.json
```

| Launch | Coverage |
| --- | --- |
| Terminal on both stdin and stdout, Codex 0.163.0, no arguments or only `--no-alt-screen` | The launcher starts a private server from the same executable and connects the official terminal through its [Unix transport](https://developers.openai.com/codex/app-server). The observer checks the terminal's initialization, the matching successful server reply and support for resolution notifications. |
| `exec`, `exec --ephemeral`, a prompt argument, other options, redirected input or output, an executable script, a universal Mac binary or a different version | The launcher passes the original arguments and streams to Codex. Ordinary hooks remain available. |
| Direct `codex`, including a nested CLI | Native behavior and existing hooks. The observer attaches to no running client. |

Native fallback inherits stdin, stdout and stderr. It passes each argument
literally and preserves blocking pipes, termination signals and exit status.
Choose a readable executable. A script needs an explicit interpreter line.
If the command cannot start, the launcher exits 127 with a fixed message
that contains no path or arguments.

The selected terminal uses the same request matching, publication and hook
handoff as [Desktop](#observed-desktop-approvals). Only the selected server
inherits the handoff. The terminal retains its own input, output and permission
controls. This launcher produces no read receipts.

If the server cannot start within three seconds or its socket is unsafe, the
launcher falls back before starting the UI. Cancellation during cleanup
prevents that fallback. The launcher never retries a session once the UI starts.
An incompatible handshake, late enrollment, invalid frame, message over 8 MiB
or lost connection returns new approvals to hooks.
A reconnected terminal cannot clear a wait from the earlier connection.
Quit and use the command again for fresh coverage, or run `codex` directly to
keep hook-only reporting. Normal exit stops the private server and removes
the relay directory. After native exit, both observers give pending file or
DNS work 250 ms to settle. If it stays blocked, the observer ends itself with
`SIGKILL` after forwarding the native output.
Codex owns its physical socket. A forced stop can leave
stale files in its shared socket directory. Preserve other sessions' files.

In the [disposable CLI exercise](https://github.com/jimmie-potts/agent-device-hub/issues/2296#issuecomment-7789144806),
the SDK receiver saw two simultaneous identified approvals, two matching
resolutions after cancellation and no anonymous duplicate. Disconnecting
the relay with both approvals pending produced no resolution. A fresh launch
reported two new approvals and their matching resolutions. The terminal
exited with status 0 and restored the test shell’s terminal settings. Both
execution modes emitted start, turn and end hooks. Neither emitted an approval
in that exercise. This leaves the [historical MCP case](https://github.com/jimmie-potts/agent-device-hub/issues/1261)
and installed-client acceptance separate.

## Input and publication

Run the source wrapper with Node 24 and one private producer file:

```sh
node /absolute/release/apps/runtime/bin/mac-codex-hook.mjs /absolute/private/producer.json
```

Resolve Node and both paths explicitly in the installed hook command. Keep the
producer bearer out of the command, shell history, diagnostics and evidence.

| Hook input | Existing lifecycle event | Additional condition |
| --- | --- | --- |
| SessionStart | session.started | source is startup, resume, clear or fork |
| UserPromptSubmit | turn.started | valid turn_id |
| PermissionRequest | attention.approval | valid turn_id |
| Stop | turn.ended | valid turn_id |
| Interrupt | turn.interrupted | valid turn_id |
| SessionEnd | runtime.ended | session identity is sufficient |
| SubagentStart | session.started for the child | valid agent_id other than session_id |
| SubagentStop | turn.ended for the child | valid agent_id other than session_id |

Every selected event needs a valid session_id. If turn_id is present on a root
event it must also be valid. A root event containing agent_id is dropped whole,
including null or empty values. A subagent event's session_id is the parent's
and its agent_id names the child, which becomes its own session under that
parent with an unknown turn. Any other input containing agent_id, including a
child's PermissionRequest, is dropped whole. Compaction and tool events are
excluded. SessionEnd reflects the client's emitted evidence; switching away
from a Desktop chat does not establish that the client emitted it.

A hook-only Codex approval carries no request ID. The core clears it when it accepts
Stop or Interrupt for that same known turn, when a newer turn retires it,
or when the session ends. Interrupt leaves approvals with request IDs and
requests on other turns alone. An unordered Interrupt can leave the work
unknown even after the approval clears. It creates no finished notice.
The hook makes no permission decision. Codex shows its normal approval
prompt once the hook exits. The
[provider qualification record](provider-qualification.md#mac-codex-approvals-and-subagents)
lists what is documented, implemented and observed for these events.

The sanitizer forwards only hook_event_name, session_id and optional turn_id
for a root event, and only hook_event_name, session_id and agent_id for a
subagent event, to the existing runtime hook. The normalizer adds the configured source and
observation time, then the SDK publishes one existing lifecycle message.
Prompt/reply text, tool input, agent types and paths arrive transiently on
client stdin but are never forwarded, logged or saved. No supplied path or transcript is opened.

A producer without `lifecycleVersion` publishes activity without title lookup.
To show available session titles, explicitly select `lifecycleVersion: "1.1"`
or `"1.2"` in the private producer and its matching installed receipt. The hook
then uses the existing bounded Codex reader over `session_index.jsonl` in its
process's `CODEX_HOME`, or `~/.codex` when unset. It takes the latest matching
`thread_name`, validates it before truncating to 160 Unicode scalars, and omits
the title on a missing, unreadable or rejected entry. The reader retains its
1 MiB tail, line bounds and 100 ms budget within the hook's 2.9-second deadline.
The sanitizer still strips `cwd` and `transcript_path`, so this adds no project,
transcript, prompt or response collection. Explicit labels keep precedence.
Only later hook events refresh a title; renaming an idle session alone sends
nothing. A subagent gets no title. Desktop read/archive evidence remains separate and Desktop-only.

The runtime verifies the private producer and any required receipt before
consuming input. Keep the existing source identity:

```json
{"provider":"codex","client":"local","hostId":"mac-mini","sourceId":"codex-local-hooks"}
```

Derive the credential identity with the existing producer helper. Do not reuse
a credential derived from a different client value. The core admits exactly
the configured ingest source with its one ingest-only credential; it grants no
read, command or administrative access. The bearer stays in the private
producer; the core stores its digest.

Input is capped at the runtime's 8 MiB limit and requires valid UTF-8 and JSON.
There is one publication attempt within the existing 2.9-second process budget.
Missing configuration, invalid input and unavailable receivers are silent and
fail open. No hook output changes permissions. Nothing queues or retries a lost
observation, and missing events do not establish completion.

## Installed qualification

Read-only inspection on 2026-10-22 found matching embedded event schemas and
enabled hooks in Codex Desktop 26.1016.51333 (bundled CLI 0.163.0-alpha.11) and
standalone CLI 0.163.0. This establishes available mechanisms, not successful
invocation. Recheck versions and supported hook settings when qualifying an
installation. PermissionRequest, SubagentStart and SubagentStop were added in
source by [#1867](https://github.com/jimmie-potts/agent-device-hub/issues/1867);
installing them and observing an actual client emit them belong to
[#1869](https://github.com/jimmie-potts/agent-device-hub/issues/1869).

After the integrated source passes its checks and review:

1. Follow the owning runtime procedure for the selected manual container
   installation. Preserve its state/config/secrets volumes, localhost binding,
   empty modules, disabled MCP and device control, and browser admission.
   Review the source update and stopped-backup plan before changing the core.
2. Derive the source with `producerSource` from the reviewed release's runtime
   hook package, using the source configuration above. In a separate copy of
   the selected Compose file, pin the reviewed image and add
   `BUNNY_INGEST_SOURCE: <derived-source>` under `services.core.environment`.
   The derived value is `bunny/parts/<producerCredentialId(configuration)>`.
   Use that exact value for both the environment setting and the credential's
   `source`; its `id` is the helper-derived credential ID and its only scope
   is `ingest`. No bearer belongs in Compose. Omitting the environment setting
   deliberately retains the zero-credential browser-only profile.
3. Stop the selected existing container and verify PID zero, then complete a
   fresh stopped backup. Update only its private credential file after checking
   the expected prior state. Recreate that selected stopped service from the
   new image/Compose while retaining exactly its existing state, config and
   secrets volumes and dedicated network. Never run the fresh-provisioning
   helper on these volumes. Verify the effective source setting, matching sole
   ingest credential, preserved mounts and localhost binding before startup.
   Use the existing private producer format and owner-only regular files.
   For an activity-only producer omit lifecycleVersion. For title lookup select
   lifecycleVersion 1.1 or 1.2 and match that choice in any installed receipt;
   preserve the existing qualified endpoint and transport. Confirm that the
   hook process resolves the intended Mac Codex home. Keep the bearer and
   actual session titles out of evidence published to GitHub.
4. Preserve existing Codex config.toml and its computer-use notify command.
   Merge only the hook definitions for the events selected above into user
   hooks.json after checking for concurrent edits. Set each command handler's timeout to three
   seconds and use absolute Node, release and producer paths. Use supported hook
   settings and normal trust review. Do not modify trust databases or suppress
   trust checks.
5. Run ordinary local Desktop work and ordinary CLI work. Observe both in the
   local dashboard under the shared identity. Record client versions, event
   kinds, elapsed failure behavior and source revision; keep personal session
   identifiers and runtime state private.
6. Verify that the existing Computer Use configuration and notify command are
   preserved and that supported browser Computer Use operation and the dashboard flow
   still work. The configured `turn-ended` helper has no supported internal
   delivery acknowledgment established by this qualification. Record that limit;
   do not claim internal delivery or invoke the helper with invented inputs.
   Verify that an unavailable local receiver does not interrupt agent work.
   Keep installed-client results separate from synthetic subprocess tests.

For a manual pause, remove only this connector's hook definitions through the
supported settings flow. Preserve other hooks and notify. Revoking its
ingest credential stops admission; it does not erase core state. Do not restore
an old database as a connector rollback.

## Source checks

The sanitizer and process checks run with:

```sh
node --test apps/runtime/tests/mac-codex-hook.test.mjs
```

Run the owning runtime hook tests after building the integrated source. The
shared contract tests cover the new client value and existing identities.
Receiver tests use disposable loopback services and synthetic credentials;
they do not qualify installed Desktop or CLI invocation. Build, JavaScript
lint and applicable CI remain part of delivery.
