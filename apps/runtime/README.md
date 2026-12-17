# B.U.N.N.Y. runtime

BB-8 is hibernated indefinitely. Normal source builds omit its module and page;
its Windows helper stays stopped. Retained configuration/state and protocol
details belong to the [dormant module guide](../../modules/bb8/README.md).

See [Development and verification](DEVELOPMENT.md) for the canonical detailed procedures.

Private workspace package `@jimmie-potts/runtime`. It is the one runtime process
that [ADR 0012](../../docs/decisions/0012-bunny-event-platform.md) describes. It
hosts a fixed list of modules on the SDK's in-process bus and serves health,
and with `--edge` its [gateway](#gateway) for remote parts, browsers and MCP
clients, on a loopback port. The
shipped list in `src/modules.ts` holds the [agent-session core](#agent-session-core)
and, after it, every device module that [registers itself](#adding-a-module)
from its folder under `modules/` (#999): the
[playback module](../../modules/playback/README.md) (#929), the
[LIFX module](../../modules/lifx/README.md) (#928), the
[Tidbyt module](../../modules/tidbyt/README.md) (#930), the
[Pixoo module](../../modules/pixoo/README.md) (#843), the
[Nanoleaf module](../../modules/nanoleaf/README.md) (#844) and the
[Codex Desktop module](../../modules/codex-desktop/README.md) (#926) so far.
A module story adds its module in its own folder, and the runtime also runs with
no module at all. The [agent hooks](#agent-hooks) reach the core through the
gateway, with `bin/monitor-hook.mjs`.
Without a [configuration file](#configuration), the runtime refuses each module
that takes one, with `not-found`, shows it in health and runs on, so the shipped
runtime then runs the core alone, with the device modules `refused`. Installation and representative acceptance are recorded in the
[accepted fresh cutover](https://github.com/jimmie-potts/agent-device-hub/issues/840#issuecomment-6086298585),
with its scoped Wispr/CHOMPI deferrals. Source tests alone do not establish that evidence.

Modules are written against the [module API](../../packages/sdk/README.md#modules)
in `@jimmie-potts/sdk`. There is no dynamic loading, middleware or durable
subscription: adding or removing a module is a code change in its own folder,
which the build collects (see [Adding a module](#adding-a-module)). Each entry in
the shipped list is the module's factory, which creates it with its real device
transport, or with its simulated one under `--simulate`. Each module's settings
and secrets come from one private [configuration file](#configuration).

A factory whose module takes a configuration also gives a `simulatedSection`:
`{config, secrets?}`, the module's section for simulated runs without its
`secrets` member, and the names of the secrets that section needs. A module that
reads no secret, such as the playback, LIFX, Pixoo and Codex Desktop modules, omits `secrets`; the Tidbyt module
names `token`, its API key's file, and the Nanoleaf module names `token`. The
companions module's simulated section is empty: it names `anthropic-api-key`
only when a private section selects the Anthropic provider. One helper,
`tests/fixtures/simulated.ts`, builds each section as `{...config, secrets: {<name>:
<file>}}`, with one private file holding the synthetic token for each declared
name, and writes the configuration file. The `shipped` disposable run, the
runtime's process tests and the memory script's `simulated` variant configure
the shipped modules with it.

Wispr is the read-only file-handoff module. Its selected aggregate and diagnostics
files are entered manually in the private configuration; no collector or database
is moved. The module starts lazily and owns no analytics store or broadcast family.
Its [guide](../../modules/wispr/README.md) documents the separate browser exposure
and text-sharing choices. All authenticated read-scoped clients may read its
analytics routes; browser exposure remains off until explicitly enabled.

The [Volcano module](../../modules/volcano/README.md) keeps private usage facts for
one VOLCANO HYBRID from a host-local collector, derives sessions when they are read
and reaches no device.

The [art module](../../modules/art/README.md) generates art through OpenAI's Image
API and Claude under separate spending limits per provider, and keeps a private
catalog.

The [Wemo module](../../modules/wemo/README.md) controls up to two explicitly
qualified local F7C063 plugs. It supplies power/observations only; schedules and
maximum-on enforcement stay in the core.

The [weather module](../../modules/weather/README.md) reads one privately
configured location from the National Weather Service and publishes synced
`weather-state` for art. It names no place and takes no command.

The [Presence Pro module](../../modules/presence-pro/README.md) subscribes to one
or two explicitly configured stock ESPHome sensors and publishes reported
occupancy/zones and approximate anonymous positions. Its
[private signal history](../../modules/presence-pro/README.md#independent-signal-history)
preserves separate readings, including equal repeats, as SDK occurrences.
Cached/held reports and
receipt times retain their limitations; no device setting is written.

## Hosting profiles

The [hosting decision](../../docs/decisions/0008-runtime-hosting.md) selects the Mac
Mini as primary, using the Linux ARM64 container on Docker Desktop. The PC is an
optional producer/client or host for PC-attached hardware; it must not own the
Mac's normal startup, private stores or serving route. Host-local sources use the
existing authenticated SDK edge rather than shared databases.

Use the [container operator guide](../../docs/bunny-container.md) for its manual
lifecycle. The limited Mac-local browser profile runs the core and only the modules
that reach no device, publishes loopback only and does not qualify remote clients
or selected production devices. Shipped module availability is not installed
acceptance. The explicit [production profile](../../docs/bunny-container.md#production-device-profile)
admits configured shipped modules after control is explicitly enabled, using the
same private ingress and loopback gateway. It preserves both restricted browser
profiles. Dependency qualification and physical handoff remain separate.
[SETUP.md](SETUP.md) and
[UPGRADE.md](UPGRADE.md) retain the established WSL installation's procedures;
they do not install the Mac container or qualify cross-host state transfer.

## Adding a module

The [ONN module](../../modules/onn/README.md) is hibernated after device retirement. Its source and private historical state remain retained; the shipped runtime and dashboard do not register it.

A module registers itself from its own folder (#999), so adding runtime and
harness registration needs no shared module list:

1. Put the module in `modules/<name>/`, a workspace package that imports only
   the SDK and the contracts packages, with the module's name as its manifest
   name.
2. Export `registration`, a `ModuleRegistration` from `@jimmie-potts/sdk`, from
   the package's entry. It holds the module's factory (`name`, `create`,
   `simulate`, `schemas` and `simulatedSection`), `shipped`, and where the
   module starts: `order`, a number, lower first, and `after`, the modules that
   must start before it, such as one whose records it follows from its start.
   `registerFamilies` registers its families on a validator when they need
   checks beyond their schemas. `simulation` says how the scenario harnesses
   simulate its devices: the `actions` a scenario may ask for, which other
   fields each takes (`admits`), the in-memory harness's half (`memory`) and a
   disposable run's (`run`), whose module in the runtime's process reaches the
   supervisor's simulated device over a link.
3. Put its scenarios in `apps/runtime/tests/scenarios/modules/<name>.ts`,
   exporting `scenarios` and, for a disposable run of its own, `runs`.
4. Add its workspace and build, typecheck and test commands to the existing
   root scripts and CI. Registration collection does not yet collect those
   commands; follow [development checks](../../docs/development.md).

The build writes `dist/src/registry.js`, one static import of each folder's
`registration`, after it compiles the runtime; `src/registry.d.ts` types it.
Nothing loads at run time: the shipped set is fixed when the runtime is built.
The shipped list holds the core first, by construction, then each shipped
registration, after the modules its `after` names, and otherwise by `order`,
then by name. The list does not assemble when a registration is named `core`,
two share a name, an `after` names a module that does not ship, or modules wait
on each other. The current modules use the orders 100 to 700 in steps of 100;
a new module takes a free number.

The in-memory harness, the disposable run's supervisor and child, and the run's
seeds and plug-in collect the registrations and the scenario files, so they name
only the core and the fixture modules. `npm run test:workflow` fails when one of
those shared files names a device module (`scripts/check-module-names.cjs`).

## Home arrangement metadata

The core also owns `home-layout`: a versioned record with separate desktop and
phone widget IDs, sizes and hidden flags. Its `home_layout` table is additive in
`modules/core.sqlite`. Explicit operator saves use `home-layout-set`, expected
revision and expiry checks, and the existing transactional tracker/outbox. They
send no device commands. Existing lighting composition changes reconcile their
saved Home placements in the same transaction. Read the [dashboard guide](dashboard/README.md#customizable-home)
for editing, defaults, alert visibility and uncertain-save recovery. Older-reader
recovery remains a separate installed-upgrade assessment.

## Agent-session core

`src/core` is the one owner of agent sessions
([Hub #831](https://github.com/jimmie-potts/agent-device-hub/issues/831)). It is
the module named `core`, and the runtime hosts it with the source `bunny/core`;
every other module is `bunny/modules/<name>`. It comes first in the shipped list.
It reaches no device, so its real and simulated builds are the same.

Its start registers its sync owner, its lifecycle subscription and its
responder before its first await. A device module that syncs from it or
republishes to it in its own start therefore finds it listening. If the core
fails, the runtime ends: the process writes `runtime.failed` with `core-failed`
and exits 1, and the service manager restarts it whole.

- **Session logic and store** (#1865). Its own session logic
  (`src/core/session/`) reduces each observation and command in one pure
  transition, and the core store (`src/core/store.ts`) commits the result in its
  own SQLite file, `modules/core.sqlite`: one row per session in `core_sessions`
  and one per retirement guard in `core_session_guards`.
  Before any admitted module starts, the standalone host takes an exclusive
  lease on `modules/core.sqlite-owner`. The empty lock database uses no
  rollback journal. The host waits up to three seconds for a competing
  runtime or offline tool, then refuses startup. It keeps the lease through
  failed commits and releases it after all modules stop. The container
  acquires the same lease earlier and retains it for the process lifetime.
  Under that lease the core opens its database, checks the history indexes,
  creates its tables, runs the [one-time session reset](UPGRADE.md#one-time-session-reset)
  if the old `state` table remains, and loads its caches before serving a sync
  or republishing.
- **Intake.** It subscribes to `bunny.event.lifecycle.*`, checks each message
  against profile 2.0, drops a duplicate by `(source, id)` and refuses the same
  `(source, id)` with other content as `duplicate-conflict`, then reduces the
  observation with its session logic, as
  [MAPPING.md](../../packages/event-contracts/MAPPING.md) describes. It keeps
  each observation's `(source, id)` in the same store for 24 hours past the
  later of the commit and the observation's own `observedAtMs`, as long as
  the session logic still admits it, so a duplicate after a restart, or from a hook
  whose clock runs ahead, is still dropped. A duplicate is logged at DEBUG.
- **Claude permissions.** The core keeps an unidentified approval visible when
  another tool succeeds or fails. A tool-use ID alone cannot identify which
  permission was answered. The first matching Stop, a turn-ending denial or
  retirement of the turn can clear the wait. See the
  [batch hook assessment](../../docs/provider-qualification.md#claude-permission-requests-and-tool-batches).
- **Claude prompt replay.** The private session row remembers up to 256
  distinct prompts that ended in denial or emitted Stop during another
  prompt's work or wait. Older rows start empty. A delayed start or repeated
  Stop cannot displace live work or add a finish. A blocked Stop can lead to
  another permission request on the same prompt. Keep that request visible
  on a repeated Stop. Only a turn-ending denial prevents a delayed unidentified
  approval from reopening the wait. If work finished and the next start was
  lost, a first Stop for that other prompt still leaves both notices.
  SessionEnd still retires the session. Its bounded retirement guard includes
  remembered prompt IDs and gives the current and ending turns priority.
- **Root starts and capacity.** A root start (a `session-started` observation
  without a known parent, such as a hook's SessionStart) claims no work (#397):
  a new root starts idle with no work turn, whatever turn the start carries,
  and a known root keeps its work and turn, so launch, `/clear`, `/resume` and
  mid-turn compaction never read as working. A child start, under a known
  parent, stays evidenced child work. The rule is the core's, so it applies to
  observations from older hook releases too. The core holds at most 128
  sessions, roots and children from any source together. At the limit a new
  child is refused, and a new root displaces one finished child subtree with no
  attention, or is refused; roots are never displaced. A refusal changes
  nothing, is logged as `message.received` `rejected` with `capacity`, and
  returns nothing to the hook. A session holds at most 128 notices and 256
  ordering watermarks (#2021), so it can keep taking turns. A turn end past
  128 notices retires superseded notices, whose turn the session's later known
  turn replaced, oldest first. A notice that still counts is never retired: the
  current turn's, one without a known turn, or any while the session's own turn
  is unknown. When those alone pass the limit, the turn end is refused with
  `capacity`. So a session at 128 notices refuses a turn end that would make its
  own turn ambiguous, such as a hook Stop for a prompt whose start the core never
  saw; the refusal changes nothing, and the session's next known start and end
  apply as usual. Past 256 watermarks, a session drops
  the watermarks of attention it no longer holds and keeps one floor per epoch,
  under the reserved dimension `floor`. Ordered evidence at or below the floor,
  in a dimension without its own watermark, is stale.
- **Publication.** Each change derives its `session` state, removal and
  occurrence messages. One SQLite transaction commits the change with those
  messages (through the SDK's outbox), the published records, a history row for
  each occurrence and removal, and the intake's `(source, id)`. The messages go
  out after the commit, in order: a session's end, then its removals, then
  states, then the other occurrences. Once they have gone out, the outbox
  forgets them in one more commit, also synced (Hub #972). A crash between the
  sends and that commit sends them again at the next start, with the same
  `id`s. A record carries the core's revision of its last change; the core
  keeps one revision counter for every family it serves.
- **Failures.** A full disk refuses the change before anything reports it
  accepted: nothing commits, nothing is published, and the intake is logged
  `rejected` with `capacity` (an acknowledgment is refused with `capacity`).
  The store uses the SDK's `fullDisk(error)` classifier, which also recognizes
  a filesystem `ENOSPC` wrapped as a cause.
  The store stays open on what committed, keeping its lease. The core never
  fails on a full disk:
  - if its store cannot open, as at a first start or when the one-time reset
    falls on a full disk, the core refuses durable work with `capacity` or
    `unavailable` and tries again on demand after a backoff that doubles from
    1 s to 60 s, and a due expiry it cannot commit is tried again on the same
    backoff;
  - at the start, a full disk leaves the core running in that state, and a
    failed start transaction (see Aging and restart) makes syncs answer `unavailable`
    until a later attempt, on the same backoff, succeeds. This holds on a real
    full disk at a first start, where the store cannot create its tables, and
    at a restart after a clean stop, since opening a module's database needs no
    new space (see [State](#state)).

  The core uses one [storage lifecycle](src/core/storage-lifecycle.ts).
  Opening prepares the tables under the lease. Recovery commits the
  restart marking, attempts outbox publication, retires stale capture and
  lighting state, and publishes any pending display targets. A refused
  publication leaves the committed outbox intact. A failed startup write
  keeps the store unavailable until recovery resumes at the failed step.
  The core arms action deadlines once it is ready, without resending work.
  Stopping closes admission before waiting for the active operation and
  releasing ownership. A late open cannot make the core ready again.

  A part can await `CoreHandle.initialAttempt` to wait out the first attempt.
  Check `available` for access now. Transactions enforce the same check.
  A session tool read returns `unavailable` during recovery even if there is
  room again. It cannot commit a pending restart. The existing timer can
  finish that work. An unopened store still waits for an eligible request
  after backoff, such as session sync or a valid lifecycle observation.
  Inbox-only syncs and notice acknowledgments cannot start recovery.
  Ordinary write failures leave committed data readable.

  The core store tracks [write health](src/core/write-health.ts) across
  session, tracker and part transactions. The first storage failure stops
  live music capture and records `operation.failed` for `storage`. A full disk
  logs `capacity` (WARN) even when the caller receives `unavailable`. Other
  write failures log `internal` (ERROR). Each attempt is visible at DEBUG.
  The core summarizes further refusals at most once a minute with their
  count in `bunny.attempt_count`. The next successful commit on any path
  records one `operation.completed`. A caller rolling back a rejected change
  leaves write health unchanged.

  A publication refused after a commit is recorded as `outbox.deferred`:
  the change stands, and its messages go out at the next commit or start, with
  their stored `id`, `time` and trace context. A crash between a commit and its
  publication sends them at the next start, once.
- **Save cost.** The store times every save that commits session rows (Hub
  #976): one session change, from computing it and serializing its rows to the
  `COMMIT` of its one transaction with records, history, intake and outbox rows.
  Publication comes after and is not counted. Parts' transactions and refreshes
  that write no session row are not timed. The store logs
  `storage.cost.high` at WARN once a save takes longer than 100 ms
  (`bunny.save.duration_ms`, whole milliseconds rounded up), and
  `storage.cost.normal` at INFO with the time of the first save back within the
  limit. The condition is recorded once per run, and a restart starts a new run.
  Both records carry `bunny.operation` `storage` and never a session's content,
  and a logger that throws never changes a save. The size condition and its
  `bunny.state.bytes` record retired with the old state block (#1865): with one
  row per session and at most 128 sessions, no save comes near its limit.
- **Publication and status.** The core publishes `session/3.0` (#1865 step 9),
  and a native assistant conversation's record as `session/3.1` with 2.1 occurrences
  (#505), whose notice may name the task's result: each record carries the
  hub's status, computed by the contracts package's `buildSession` from its work, attention, outcome and relationship claims
  (see [the shared view](../../packages/event-contracts/README.md#shared-session-view-and-read-function-hub-1865)).
  A record publishes only when its public meaning changes. Its evidence time
  counts as meaning at a one-minute resolution (`SESSION_LIMITS.evidenceResolutionMs`,
  Hub #1947): a work observation that changes no other public member, such as a
  burst of tool results on a running turn, writes the session row and publishes
  nothing until its `lastEvidenceAtMs` is a minute past the published record's,
  which then publishes at a new revision that history keeps. A busy session
  therefore publishes for its evidence at most once a minute, a silent one
  never, and a record's `lastEvidenceAtMs` lags the hub's last evidence by less
  than a minute; the dashboard shows each session's evidence age from it. At
  the first start of this release, every session a
  release before it published as `session/2.x` is published again as
  `session/3.0`, and history keeps that change against its last `session/2.x`
  row.
- **Aging and restart.** The core owns every time-driven change of meaning, on
  its scheduler and clock. Silence changes no claim (Hub #1947 removed the
  five-minute work deadline): a session keeps the work state its evidence gave
  it until new evidence, a core restart, its end or its expiry. The core's
  timer expires a session after a day without lifecycle evidence; a sync
  commits what is due first, so one revision always carries one payload. At
  each start, one transaction marks the work of every session whose work runs
  unconfirmed (reason `restart`) and publishes those records, with no
  occurrence, before any other session change. Questions, outcomes and read
  evidence stay as stored, and the marking is stored with each session. Only fresh evidence of `turn-started`,
  `activity-observed` or `attention-resolved` on the session's current turn,
  produced at or after the start, confirms the work again; the producer's
  instant is the earlier of the observation's `observedAtMs` and
  `occurredAtMs`, and the start instant is held in memory only. A delayed event
  from before the start therefore never confirms work, except from a host whose
  clock runs ahead of the hub's, a limit the design accepts.
- **Approval recovery.** It answers `approval-recover` (#835), the old Hub's
  operator recovery, through its session logic. The command's
  subject is the session's `id`, and its `expectedRevision` is the session
  record's `revision` that the operator read. The core retires the one approval
  marker without an attention ID that the session holds on `turnId`, only while
  a core restart left the session's running work unconfirmed (Hub #1947: silence alone never allows it). It commits before the reply and publishes `attention-cleared` with
  cause `recovered` and the session at its new revision, in the command's
  trace; no outcome follows. It refuses an unknown session with `not-found`, a
  record that changed since it was read with `revision-conflict`, a session
  with no such marker or whose work a restart did not leave unconfirmed with `invalid-state`, and a full
  or failing store as acknowledgments are refused. The gateway sends it for an
  operator ([Gateway](#gateway)), and a remote part with the `control` scope may
  request it through the SDK edge.
- **Notice override** (#1009). Connections offers one confirmed **Clear this notice on every
  device** operator tool. The authenticated action route accepts `notice-clear` with `{noticeId,
  expectedRevision}` and the qualified session ID. The dedicated operator capability and tracker
  admit it; ordinary dispatch and raw SDK callers cannot. The core and owner guard the selected
  latest retained notice, and the core rechecks the record revision at save time. One owner save
  acknowledges every configured consumer atomically with matching completion, history, outcome and
  operation projection. Null selects a session with no notice; no-notice and already-acknowledged
  actions change no session state. Unknown sessions are `not-found`, changed selections are
  `revision-conflict`, and non-operators are `forbidden`. The synced record is the result; metadata
  acknowledgment proves neither provider readership nor physical-device success. Consumer
  self-acknowledgment stays unchanged. The session row clears from evidence and has no acknowledge
  button. Nothing automatically retries or replays an action after a lost answer, reconnect or
  restart.
- **Sessions tool.** Its manifest (module API 1.2) contributes the MCP read tool
  `core_sessions`: the `session/3.0` records it holds at its revision, and
  `session/3.1` for native assistant conversations (#505), each with
  the hub's shared status, optionally only one provider's and those whose label,
  title, project or session ID contains `q`, ignoring case. Its description names
  the status classes and the claims, so a client reads the status rather than
  inferring one.
- **Sync and acknowledgment.** It serves `session` through sync, and answers
  `notice-acknowledge` through its session logic with `accepted`,
  `not-found` for an unknown session or notice, `invalid-request` for an unknown
  consumer, and `forbidden` when the sender's source does not end in that
  consumer ID: a consumer acknowledges for itself only. The acknowledgment
  commits before the reply, and the session's state at its new revision, in the
  command's trace, is its evidence; no outcome follows. The consumers are
  `DEFAULT_CONSUMERS` (`dashboard`, `nanoleaf` and `pixoo`), a constant of the
  code that the store does not keep.
- **Session labels** (#1006). The authenticated control action route and
  `core_send_command` accept `session-label-set`, targeting the qualified
  session ID with `{label, expectedRevision}`; null clears the label. The
  gateway uses a dedicated core capability; ordinary module dispatch and raw
  SDK grants cannot admit this family. The core checks the session revision
  at its owner save boundary and commits the user label, tracked completion,
  history and outcome together. A same user label or already-clear request
  completes without changing the session revision. A successful reply follows
  the commit; sync supplies record evidence. Pending outbox publication survives
  restart with the same message IDs, and the command is never sent again.
- **Action dispatcher and tracker** (#782, `src/core/tracker.ts`). Every device
  command, moment and mode change goes through one dispatcher: the gateway's
  [action routes](#routes) and MCP's `core_send_command`, and core automation,
  moments and the Hub mode, through `CoreHandle.dispatch`. It records the action
  as `sent` in the core store before it sends anything, so a full disk refuses
  it with `unavailable` and detail `storage-full` before any reply could say
  accepted. It sends the command once, as `bunny/core`, with its kind's reply
  deadline as its expiry, records the reply, and waits for the outcome until
  the kind's outcome deadline:

  | Kind | Families | Reply | Outcome |
  | --- | --- | --- | --- |
  | device | every command to one device, such as `power-set` or `playback-control` | 5 s | 30 s |
  | moment | `moment-play`, `art-show`, `nanoleaf-show-generate` | 5 s | 150 s |
  | mode | `mode-set`, `mode-override-set` | 5 s | 60 s |

  The state machine is `src/core/operations.ts`: `sent`, then `accepted`, then
  `completed` with the outcome's result; or `rejected` (failed, with evidence
  `none`: a refusal proves no effect), `expired` (failed: still queued at its
  reply deadline) or `uncertain` (the handler had it at its reply deadline, or
  no outcome by the outcome deadline). A late outcome completes the record: a
  definitive one replaces `uncertain`, and history keeps both. A `succeeded`
  and a `failed` outcome for one action, in either order, keep both and leave
  it in `conflict` for a person. A request ID names one action, ever: the same
  caller asking for the same action again gets what it got, and anything else
  under that ID is `duplicate-conflict`. Nothing is ever sent again: not a
  timed-out command, not after a restart, which lets each pending action end
  `uncertain` at its deadline. A clean stop settles the dispatcher's own
  requests first: an action whose owner's handler has it with no reply ends
  `uncertain` at once ("the requester closed before the reply"), and one still
  queued ends failed with `cancelled`. Every step is logged once, in the action's trace:
  `command.queued`, `command.admitted`, `command.rejected` and
  `command.completed`. The tracker's rows, with every failed, expired, uncertain
  and conflicting result, are what #923 turns into inbox items.
- **Operation records** (Hub #922, `src/core/operation-records.ts`). The core's
  `operation` family is each tracked action's latest state, so a display such as
  the dashboard shows it requested, accepted and completed by syncing one
  family. It is the core's own first part (`CorePart`): each record is saved and
  published from the tracker's change, in that change's transaction, at the
  core's revision, and the core serves the family through its sync. A record is
  the tracker row's copy without the command's payload; the row stays the
  authority. `kind` is the tracker's existing category and deadline class, not
  proof of a physical target; `family` and `target` identify the action, including
  tracked core-local metadata changes. Evidence describes the action's transmitted
  or observed effect. After each tracked change, the family removes the oldest settled
  projections with reason `retired` until at most `MAX_OPERATION_RECORDS` (256)
  remain, or all remaining actions are pending. Pending records survive even
  above the limit; settlement and late outcomes restore the bound as they permit.
  The tracker and history are never pruned by this projection. Records outlive
  a restart, and a pending one turns uncertain at its deadline as the tracker's
  row does. State and removal messages retain the causal outcome trace, or the
  stored action trace when no outcome caused the change. The inbox (#923) points at
  an operation by its request ID.
- **Hub mode.** The core owns the durable `mode/2.1` record `hub`, initially
  Free with no overrides. Existing valid `mode/2.0` records keep their choice,
  revision and selection time; absent overrides mean an empty list. Invalid
  saved data fails startup without resetting the owner's choice.
  Authorized `mode-set` saves the global choice and clears all overrides,
  including an explicit same-mode reapply. `mode-override-set` targets one
  qualified Nanoleaf or Pixoo device; selecting the global mode removes just
  that exception. Both commands guard the shared revision and complete the
  saved choice in one transaction before dispatching independent native commands.
  A global selection with no participants still saves; an unknown individual
  target refuses. A configured offline target keeps its saved choice and reports
  its failed or uncertain native result separately. New selections refuse while
  this process has a selection or its native commands pending, bounded by the
  existing operation deadlines. Nothing queues for later application.
  Startup, restart, reads, duplicate submission and native changes never apply
  or replay choices. Dormant overrides for absent devices remain saved and send
  nothing. The dashboard and MCP's `core_set_mode` / `core_set_device_mode` use
  ordinary control scope, as `core_art_show` does for an owner art show. `effectiveMode(record, target, live)` in the shared
  contract package gives future consumers an explicit exception or global
  fallback, and no answer for missing or stale state.
- **Outcome intake and acknowledgment.** The core takes every state, removal,
  occurrence and outcome another participant publishes. It drops a duplicate
  by `(source, id)` durably, since history keeps each whole message once, and
  refuses the same `(source, id)` with other content as `duplicate-conflict`,
  keeping it apart for diagnosis (the latest 1,000) with no change and no
  acknowledgment. An outcome advances the action whose request ID, target and
  command it matches. Once the outcome commits, the core acknowledges it with
  an `outcome-recorded` occurrence to its module, and acknowledges an exact
  duplicate again, so a lost acknowledgment recovers at the module's next start;
  a refused commit sends none, so the module keeps the outcome. Each intake's
  `message.received` record carries the incoming message's trace and span: INFO
  for an outcome, occurrence or removal taken, and for a duplicate outcome,
  which recovers an acknowledgment; a refusal at its code's level, so a full
  disk's `unavailable` is WARN. The intake commits in groups, at most 100
  messages or about 50 ms of its own work each, with a turn of the event loop
  between groups, so a burst never holds the runtime for a commit per message.
  Each message keeps its own verdict in its group, and a full disk refuses the
  group. A full intake queue loses what the bus drops, logged as
  `operation.failed` with `capacity`: an outcome comes again from its module's
  outbox, but an occurrence or removal is gone.
- **History** (`src/core/history.ts`). Private rows in the core store, with no
  time limit, written in the transaction that commits what they record: every
  removal, occurrence and outcome whole; each state change, the core's own and
  every module's, as a compact change event (what changed since the record
  history held, never a snapshot); and each step of a tracked action. A hook's
  raw observation and the acknowledgments are not kept: the session changes
  they cause are. The read API with filters and the timeline are #923's.
  Conversation and the authenticated `core_device_power_history` MCP tool
  also share a versioned bounded projection for Wemo and LIFX. It reports
  observed on, off and unknown time and request-linked evidence for a half-open
  interval. The bounded projection preserves the existing history route.
- **Changes and spans** (#1772). A row is a change. A state is compared with
  the record of its entity's last row by `sameState` from the contracts
  package's `v2/bookkeeping`, with the family's bookkeeping members. When only
  their values differ, the reading is a confirmation: no row is written, and
  the entity's open span in `core_history_span` records its last confirmation
  and count. That table sits outside the rows and holds one row per entity:
  when the stretch started, when it was last confirmed, how many readings
  history took in it, the last revision, message ID and type a reading
  carried, and the revision of the last row. An agent session's evidence
  instants (its `observedAtMs` and `lastEvidenceAtMs` and its claims'
  `evidenceAtMs`) count the same way by history's own rule
  (`SESSION_EVIDENCE_INSTANTS`, Hub #1947; the family still declares no
  bookkeeping member): a busy session's once-a-minute evidence publication
  confirms its span and writes no row, so the Timeline shows it as one entry
  whose span gives its last reading. At such a confirmation the record rebuilt
  from the rows equals the published one but for its revision and those
  instants. A state that differs writes a change row against the last row's
  record with every member that differs, bookkeeping values included, and,
  when the stretch held more than its own row's reading, the span it closes
  (`span`: `sinceAtMs`, `lastConfirmedAtMs`, `confirmations`). A family that a
  module's registration declares in `polling` gets one gap row (`gapMs`) when a
  confirmation comes more than four polling intervals, and more than two
  minutes, after the last one; any other family has no gap rule. Each confirmation keeps its own instant, and a reading stamped
  before the last confirmation, after the clock stepped back, is no gap; a
  closed span's last confirmation can then be earlier than its start. So an
  outage after a backward step still shows. The rule is wrong for a clock that
  steps back and then forward by more than the gap: that writes one gap row
  for a silence that did not happen. It was chosen over keeping the later
  instant, which hid every outage while the clock stayed behind its earlier
  high point, the usual case after a correction. A removal of an
  entity whose span holds more than its row's reading first writes a closing
  row: `closedBy: 'removal'`, no changed member, the last row's revision as both
  `revision` and `previous`, no message ID, and the last confirmation's time
  and count in `span`, so it claims nothing newer than the values it holds. A
  span row keeps the revision of the last row it was written against
  (`row_revision`); when `core_history_latest` holds another revision, a release
  without spans took a reading of that entity at a revision other than the
  span's row, and the span restarts from an unknown start (`sinceAtMs` null);
  a span of an entity that release took no reading of is kept. It is not
  detected when that release wrote a row at the revision of the entity's last
  row and no higher revision reached it, which needs a publisher that
  republishes one revision with another value; then the next row's `span`
  start and count are wrong when that row carries a `span`, and everything
  rebuilt from rows is right. A state reusing the last confirmation's
  message ID with another state is a change, not a resend. A count is of
  readings history took, not of readings a device answered, and history no
  longer keeps each repeated reading's time. `core_history_latest` keeps its
  five columns and holds the record of each entity's last row. Spans are never
  in the fact log, and rows are never updated. The shipped list's core
  factory, `coreFactory`, gives history every registration's bookkeeping
  members and polled families, and every entry point builds its core with it:
  the installed runtime and each profile of the container (#1795). Only a core
  created directly with `createCoreModule()` and no `history` option, as some
  tests do, uses the contracts package's members and no polled family. See
  [Core history spans](UPGRADE.md#core-history-spans) for the store change.
- **Fact log** (#1740). Each history row also names its origin and its place
  in that origin's order, `origin_seq`, counting from 1 with no gaps. The
  origin identifies the installation: a random UUID the core store creates
  once, at its first open, and keeps in the one-row table `core_origin`. It
  needs no configuration and is not a host name; nothing derives it from a host,
  user, address or path. Inside the core, `History.after(origin, afterSeq,
  limit)` returns that origin's rows after `afterSeq`, oldest first, at most
  500 a call. The reader keeps its own cursor, the last `originSeq` it read,
  and asks again from there; the core stores no reader position. A read after
  the last row returns nothing, and so does an origin the store does not hold.
  Reading writes nothing and publishes nothing. The duplicate check by
  `(source, id)` looks only at this origin's rows. The origin is in the history
  row only: the message envelope is unchanged, and the filtered history read,
  its gateway route and its MCP tool return the same rows as before. A store
  written before #1740 is migrated at its first open; see
  [Core history fact log](UPGRADE.md#core-history-fact-log).
- **Extension point.** A `CorePart` (#923's inbox) creates its own tables in the
  core store, serves its families through the core's sync at the core's
  revision, derives rows from each committed core change and from each tracked
  action's change (`tracked`) in that change's transaction, and runs its own
  intake through the core's transactions and outbox. History keeps what a part
  publishes too.

## Virtual Reachy text cards

The optional [companions module](../../modules/companions/README.md) adds a
Reachy page to the existing dashboard. It defaults to disabled, uses fixed text
and consumes only the first live publication of eligible core coding occurrences.
Session attention remains authoritative with the companion off or unavailable.
Labelled synthetic arrival/visit scenarios keep unknown identity/location and
separate admission records; they create no household fact or physical/audio output.
The page's enablement, mute and social snooze controls are tracked commands.
Saved cards return as history, and neither sync, recovery, restart nor returning
to Free creates a reaction. See the module guide for timing, private storage and
source checks. Optional [spoken alerts](../../modules/companions/README.md#browser-speech)
require separate per-tab enablement and a qualified local voice. Stop and mute do
not change coding tasks; lost availability never replays missed alerts.
Source acceptance and separately selected installation remain distinct.

The same module contributes a default-off **Conversation** page: the B.U.N.N.Y.
conversation with the provider its private section selects (the labelled
synthetic script by default, or the Anthropic Messages API with a section
secret), a read tool over the core's sessions and a proposed `mode-set` that
waits for the owner's approval before the core's tracked dispatcher sends it
as one operation the module requested. It reuses the gateway, tracked
dispatcher, SDK SQLite owner and outbox. Task mechanics are separate from
Reachy cards and core session lifecycle. See
[Conversation and assistant tasks](../../modules/companions/README.md#conversation-and-assistant-tasks)
for the section, tools, approval, restart, cancellation, privacy and limits.
React contributions retain their last loaded content during reconnect while
the host disables commands.

The **Preferences** page keeps explicit titled preferences in the same private
store, independently of both switches. It supports edit/history, Stop using,
Reactivate, manual copy of current active text and private JSON import/export.
Imports preserve existing records and add missing entries inactive. See the
[preference guide](../../modules/companions/README.md#explicit-preferences) for
the read contract and bounds. No automatic learning or model-context insertion
is included.

The **Companion knowledge** page adds explicit household notes, curated persona
inspection, attributed conversation, current context copy and additive private
recovery in the same owner. Its [guide](../../modules/companions/README.md#companion-knowledge-and-context)
describes current reads, unknown legacy evidence, removal behavior and bounds.
No live model, automatic learning, audio or device output is enabled by it.

## Core automation

The core owns event automation ([#925](https://github.com/jimmie-potts/agent-device-hub/issues/925)) in fresh private tables. It reuses the legacy Hub's event-rule definitions, interrupt set, quiet hours and budgets without transferring old rules or settings. `CoreModule.automation` exposes rule controls, settings, the interrupt set and the log for the authenticated gateway. A rule created without owner enabling stays disabled. The core runs independently of the page.

Triggers use source `core` and kind `attention-raised`, `attention-cleared`, `turn-ended` or `session-ended`. Intake accepts only an occurrence marked by its new committed reduction in this run. Sync, outbox republication, a duplicate and a restart acquire no such mark and start no moment. Deduplication is stored before evaluation; queued evaluations are not recovered or retried.

Arbitration retains no-flourishes, quiet hours, task and hourly budgets, device spacing, Quiet mode, the Work interrupt set and alert precedence. Each permitted target goes through the tracked dispatcher once, with a shared runtime-clock `startAtMs`. The private log's `receipt` means accepted, and `requestId` links to the current `operation`; an absent outcome is never completion or physical proof. Target IDs come from the host's admitted Nanoleaf/Pixoo participants, and current device records select their capabilities and mode. Unavailable or held devices are blocked.

Saved-art callers use the internal `CoreModule.automation.art` control.
`targets()` lists the configured Pixoo and Tidbyt IDs and kinds. `present(plan,
permit)` takes one artwork, exact compositions, a common start and preparation
cutoff, each display's duration, and an optional browser composition. Each
display independently waits for its tracked preparation to succeed, then rechecks
the fresh owner record, generation, configuration and `moments.art` capability.
A late or failed preparation cannot move the start or produce a mood fallback.
The browser's tracked selection commits at the common start; decoded visible
pixels remain separate frontend evidence.

The required synchronous `permit` callback runs immediately before each display
or browser handoff. The calling automation policy owns opportunity selection,
quiet hours, budgets, attention and durable occurrence claims. Device modules
retain final pause, pin and writer precedence. The control returns separate
preparation, moment and browser attempts; `tracked` supplies an operation ID,
while `not-requested` carries the refusal. It makes no aggregate success claim.
Stable plan IDs deduplicate unchanged commands, changed content is refused, and
restart recovers no plan timers. Art-bearing moments are dispatched only by the
core and cannot be resent from the inbox.
The additive private `automation_art_plans` table binds each ID to a digest of
the complete stable plan before any phase. It retains these non-executable
receipts without eviction, like `core_operations`, so changing old timing cannot
reuse a late successful preparation. A failed identity commit sends nothing.

The owner can also show saved art now
([#1581](https://github.com/jimmie-potts/agent-device-hub/issues/1581)).
`art-show/2.0` on `bunny.cmd.art-show.hub` comes from the gallery's Show now or
the MCP tool `core_art_show` through the tracked dispatcher, which admits it as
it admits the Hub mode; a direct bus command is `forbidden`, and the gateway refuses a target other than `hub` with `not-found`. The core looks the
artwork up in the art owner's current published record, its 24 most recent
artworks. For older art
([#1584](https://github.com/jimmie-potts/agent-device-hub/issues/1584)) it then
reads the art owner's private `catalog` content newest first. The runtime host
binds that reader, which calls the art module's content contribution as the
gateway does for an authenticated reader. It runs once per show and stops
at the artwork or the last page. It ends a second before the command's
5-second reply deadline, so a slow catalog is refused rather than left
uncertain. Art the owner no longer
retains is `not-found`, and a catalog that cannot be read is `unavailable`. The
core then checks each target against the configured art displays (`not-found`)
and the artwork's usable compositions (`unsupported-capability`). A refused target is skipped while the others
proceed; with none left the command is refused and nothing is sent. One show
prepares at a time (`capacity`). The accepted show runs `present` with a start
20 seconds ahead, the schedule's 5-second tolerance and 1-second preparation
cutoff, `priorityClass` `event`, the request's `coversStatus` (default true),
10 seconds on Pixoo and 30 on Tidbyt. Its permit refuses only while attention
is raised: quiet hours, budgets, spacing, `noFlourishes` and the schedule's
policy do not apply, while holds, pins and each display's admission still do.
It starts no generation and changes no mode. Each surface becomes an `art-show`
row in the private automation log with event source `owner` and
`priorityClass` `event`, so Recent attempts lists it and no flourish budget or
spacing counts it; the schedule's claims, count, spacing watermark and
next appearance are untouched. The show's operation uses the `moment`
deadline class and completes `succeeded`/`observed` once every surface was
handed off or skipped and one was sent, or `failed` when none was. A restart
before completion leaves its operations to their deadlines; nothing replays.
`GET /api/v2/automation/art/targets` lists the configured art display IDs and
kinds for read scope. The core's art input reads the art record for a show even
while scheduling is disabled.

Daily art uses that same control and the core's scheduler. Its separate
revisioned policy defaults to disabled and is edited in the Automation page.
`/api/v2/automation/art` reads or saves the policy with the existing authenticated
read/control scopes; writes require the current `expectedSettingsRevision`.
The `art-schedule/2.0` state family publishes policy, the next opportunity,
suppression reasons and separate operation IDs through the existing sync/live
connection. A tracked selection or transmission does not prove visible pixels.

The policy selects six, seven or eight appearances within host-local waking
hours. Quiet hours, attention and shared moment budgets still apply. Each
appearance is at least 45 minutes after the preceding claim's latest permitted
start, including its tolerance. The private `automation_art_schedule` and
`automation_art_claims` tables retain the waking-day count and attempt identities
across edits, disable/re-enable and restart. Expired slots stay spent. Pending
art and ordinary flourishes share `automation_moment_reservations`; a request
excludes only its own reservation during final admission. No attempt is replayed
after a crash or uncertain result.

Saved art needs no provider call. Optional generation uses Art's existing
appearance job, spending ledger and fixed preparation deadline; a late result
stays in the gallery. Weather is separately enabled and supplies only fresh
condition words to generation. A rain notice uses typed forecast evidence and
fixed native text, with independent 10-second Pixoo and 30-second Tidbyt requests.
The browser label requires the matching succeeded selection and decoded
composition, and expires within 30 seconds. No calendar source is read.

Optional hourly or live-weather ambient selection uses saved Tidbyt and browser
compositions. Its one-use grant controls the initial handoff. A pending or refused
replacement cannot become the renewable intent. Accepted or uncertain issued
intent retains its exact composition and configured target through disable and
restart; disabling scheduling sends no clear. Explicit deletion and replacement
remain with the Art owner. Device modes and final writer precedence remain with
their display owners.

The core also owns weekly routines for configured devices
([#1297](https://github.com/jimmie-potts/agent-device-hub/issues/1297), which
generalizes the one on/off power window of #483). A routine selects weekdays
and one time on the Hub host's local clock and holds an ordered list of typed
actions, each naming a configured target and one of the tracked command
families its module declares: `power-set`, `brightness-set`,
`scene-activate`, `media-start`, `media-control`, `device-mode-set`,
`pixoo-media-show` or `lifx-color-set`, with that family's own payload. Any
action may name `runsOnlyIn`, the Hub mode (`work`, `free` or `quiet`) its
device must report as its desired mode for the action to run
([ADR 0014](../../docs/decisions/0014-pixoo-follows-the-hub-mode.md)). No action
is forced into a mode: what a mode admits is the owning module's decision, such
as the Pixoo's refusal of playback starts in Work. A content action
(`scene-activate`, `media-start`, `media-control`, `pixoo-media-show`) is
accepted only for a Pixoo or a Nanoleaf. A routine stored before ADR 0014 may
carry the retired `requireMode`; it reads as `runsOnlyIn` for the Hub mode it
stood for (`media` as `free`, `monitor` as `work`), so the core still opens. New
routines default to disabled; edits preserve the enabled state. This registry is separate from Nanoleaf/Pixoo mode
participation.

At its minute, or on an explicit Run now, the core runs the actions in order:
each reads the current device record, checks the same configuration and
generation after the read, the capability, availability, hold and external
control, then the `runsOnlyIn` precondition against the record's desired mode
and pending mode changes, and submits one tracked, guarded command through the
dispatcher with fresh request identity. No command carries `requireMode`; the
owning module's own admission stays decisive. A refused, failed, uncertain or
skipped action does not stop the next; an action skipped for its mode is logged
`blocked` with reason `mode`, one the available device does not offer (such as a
stored Pixoo `device-mode-set monitor`) with reason `unsupported-capability`, and a scheduled action whose
turn comes more than 60 seconds after the minute is logged `blocked` with
reason `expired`. Nothing waits for an earlier action's outcome: a
`device-mode-set` followed by a content action usually skips that content
action, because the mode change is still pending when its turn comes; put the
content action in a later routine or run it separately. One occurrence per
routine runs at a time; an overlapping occurrence or Run now is logged
`blocked` with reason `busy` and dropped. Nothing is retried, rolled back or
caught up, and the core never calls a transport.

A preview ([#1586](https://github.com/jimmie-potts/agent-device-hub/issues/1586))
reads what a run of a saved routine would do now. It reads each action's
evidence the way a run does and applies the same guard function. Each action
then answers `would-send`, or `blocked` with the reason a run would log
(`unavailable`, `unsupported-capability`, `mode` or `busy`) and the guard that
failed: `not-configured`,
`no-evidence`, `stale`, `not-available`, `held`, `unsupported`, `external`,
`pending-mode`, `mode-unknown`, `wrong-mode` or `in-flight`. A failed read is
that action's `no-evidence`. Every action is read against the current records,
so an earlier action's effect is not simulated: a `device-mode-set` that a run
would leave pending is not seen by the content action after it. The preview is
a reply from current records, not a command. It sends, logs, claims and schedules nothing, and it leaves the
in-flight mark alone. The owning module's admission remains the authority at
send time, and evidence can change before a real run. Previewing an unsaved
draft is deferred; save it disabled and preview the saved routine.

The core stores definitions as `rules.kind = routine` rows with
`trigger.schema = routine/1.0` and a bounded per-rule occurrence watermark under
its existing lease. At its first open after the upgrade it migrates each
retained `power-window/1.0` row once into an on routine (the row's id,
definition identity and watermark, with a `power-set on` action) and an off
routine (a new id, the watermark copied, `power-set off`). Every replacement
row is read back through the routine reader first, and all splits commit in
one transaction, so a row it cannot read, or a replacement the reader would
refuse, refuses the open and leaves every row unchanged. The added off rows
bypass the 64-rule limit; a store holding more than 32 windows then refuses new
rules and routines with `capacity` until rows are removed. Restart,
reconnect, editing and enabling select future occurrences only. Callbacks more
than 60 seconds late are discarded, and duplicate intent is never replayed. The
Hub must remain running with a reachable device; this is separate from any
device maximum-on feature and provides no offline protection. Source checks do
not establish installed or physical qualification. Saved routine rows need
actual release verification and focused storage-change assessment under
[UPGRADE.md](UPGRADE.md).

The core separately stores per-target maximum-on definitions and continuous-run
state in `automation_power_limits`. Its `power-limit/2.0` state family uses the
core's transaction/outbox and SDK sync. Duration and enable are independent of
weekly schedules; a new target has no enabled limit. A known run keeps its
original start through edits, repeated on and restart. Fresh off ends it; enabled
unknown-elapsed on requests off conservatively. Due work uses the tracked
`power-set` dispatcher once per run; blocked, admitted and uncertain attempts are
never replayed. Disabling sends nothing. Enforcement requires a running Hub and
reachable device, with no offline guarantee. New private rows and the Wemo owner
require actual release verification and focused storage-change assessment before installation.
Recovery eligibility is independent; unknown recovery does not block a forward
upgrade and cannot authorize an older reader.

The shared dashboard's Automation page manages these fresh rules and settings.
The gateway serves `/api/v2/automation/rules` (GET/POST), `rules/<id>`
(GET/PUT/DELETE), `rules/<id>/enable` and `disable` (POST with `{}`),
`routines` (GET/POST), `routines/<id>` (GET/PUT/DELETE),
`routines/<id>/enable`, `disable` and `run` (POST with `{}`; `run` submits one
occurrence now, enabled or not, and answers once each action's dispatch has),
`routines/<id>/preview` (GET; answers `{id, atMs, enabled, next?, actions}` with
one verdict per action, sending nothing, and refuses an unknown routine with
`not-found`),
`power-limits` (GET), `power-limits/<target>` (GET/PUT with enabled, durationMs
and optional expectedSettingsRevision), `interrupt-set` and `settings` (GET/PUT), and `log` (GET with optional `limit`
1–500 and `before` sequence). Success responses use schema `automation/2.0`.
Reads require read scope; all mutations require control and `bunny-request: 1`,
including client credentials. Rule, routine and interrupt-set bodies are bounded to
8 KiB, settings to 1 KiB, and enable/disable/run bodies to 16 bytes. The gateway
rechecks the original request's authority immediately before changing state;
expected refusal codes leave the core running. A lost reply is never retried
automatically. Inspect the current rules/settings before another edit.

## Local video endpoints

The [Companions observation owner](../../modules/companions/README.md#brief-visual-observations)
accepts two dedicated credentials with empty scopes. Pair
`visual-mac` only with `bunny/parts/visual-mac` and `visual-windows` only
with `bunny/parts/visual-windows`. Each grants one connection-bound
`visual-work` responder with a required `visual-interrupt` handler, an
endpoint registration request and a private result command to Companions.
Neither credential can subscribe, read state or operate a device.
Endpoint loss retires pending work and invalidates unexpired evidence.

The [host adapters](../../modules/companions/native/vision/README.md)
are separate from the Reachy motion owner and music inputs. No helper
starts with the runtime. No default device is selected.

## Mac Music playback

The [playback owner](../../modules/playback/README.md#optional-mac-music-source)
can include one explicitly configured `{"kind":"music"}` source alongside Sony
and Sonos. The [Mac playback producer](../music-producer/README.md) requires its
own role `music-playback-producer`, fixed source `bunny/parts/music-playback` and
empty scopes. Its connection-bound endpoint can register, publish observations
and results, and answer the owner's four playback actions. It cannot read general
state, issue operator/device commands or start audio capture. Operator requests
still use tracked `playback-control`; internal producer families are refused on
the action route.

The ordinary `playback/2.1` record and receiver selection rule stay compatible.
Music-configured owners also publish `playback-position/2.0`, with bounded read
intervals, local item identity and Music-declared selected outputs. Measured
Nanoleaf excerpts use this evidence to follow the scoped library item and its
playback position. Exact audio-version matching and speaker-clock timing remain
outside that evidence. Connection/process/clock changes retire authority; uncertain controls are
never resent. Startup, private source order and permission packaging need their
separate installed qualification. No source test provisions a credential or
controls the installed Music app.

## Music capture

The core owns explicitly started Music.app or configured microphone sessions through
`music-capture-control` and serves their current `music-capture-state` record.
Start and stop use tracked operator admission with the current revision. A
received start report proves activation; an accepted request alone does not.
Stop fences features immediately, and clean teardown has its own outcome.
The separate [Mac producer](../music-producer/README.md) opens the selected input.
The core emits one `music-capture-state/2.2` entity for sync and live updates.
It accepts unchanged 2.0 Music producers and commands alongside explicit 2.1
microphone commands. A configured alias is not evidence of device presence or
permission. Audio selection alone starts nothing; missing permission must be
resolved through the separate Mac setup operation.

Its credential uses role `music-producer`, source
`bunny/parts/music-producer` and an empty scopes list. The edge grants one
connection-bound work endpoint, capture progress/features and availability
registration. It grants no general state reads or device commands. A connection
or permission grant never starts capture.

Derived windows expire, and source/generation/sequence checks prevent delayed
frames from restoring a stopped session. Clock invalidation or a core storage
failure closes the Music connection before durable recovery. The producer then
attempts native teardown locally; connection closure alone does not prove a
clean stop. Restart retires pending responsibility and never sends the old start
again. Private history retains published derived measurements, so its storage
continues growing during capture. No PCM enters that history.

Microphone response controls use additive control 2.2 commands. Explicit quiet
measurement collects 50 consecutive, unclipped 100 ms windows after admission,
within a ten-second local deadline. Elapsed source, observed-wall and receipt
times must agree within the existing clock/freshness uncertainty bounds. This
rejects timestamp bursts while permitting bounded delivery delay. Evidence
records source duration, not an exact receiver duration. It retains the 95th percentile and maximum
linear RMS plus a suggested gate of twice that percentile, capped at 16. This is
a digital baseline heuristic; derived features cannot establish acoustic quiet,
calibrated loudness or the microphone's physical identity.

The core retains settings and the latest successful evidence privately in its
existing capture record. Apply checks both the capture revision and the draft's
settings revision, commits once and binds the settings to the current endpoint,
generation, public alias and format. Measurement completion creates a candidate;
it does not apply it. Cancel ends only that measurement, while Stop remains an
independent command. Source gaps, format changes, expiry, stop, clock failure,
loss and restart retire qualification without deleting preferences or evidence.
A new generation requires fresh measurement or an explicitly applied manual
threshold. Alias reuse never establishes the same physical microphone. Gate-off
settings can show an uncalibrated response without qualification. Neither
calibration nor Apply sends capture work, changes permissions or writes lights.

This source path supports Music.app and one configured microphone. The installed
pilot separately qualifies helper identity, permissions, real routes and timing.

## Music lighting sessions

The core owns one Music lighting session per qualified Nanoleaf light (#1272).
It serves each light's `music-lighting-state/2.0` record, idle until an explicit
`music-lighting-control` Start. Control is an operator action: the gateway and
MCP admit it through tracked operator dispatch, and Start and Stop each carry
the record's `expectedRevision`.

A Start names the core's current Music capture endpoint and generation and a
saved preset. It is refused while capture is not active (`unavailable`), when
the capture changed (`revision-conflict`), and for a microphone session
(`unsupported-capability`). It is also refused for a target that is not a
Nanoleaf participant (`unavailable`) and while a session is under way
(`invalid-state`). Saving `starting` with a new session generation completes the
operator command as observed. The core then dispatches one tracked
`music-lighting-work` command to the light's module, with a request ID derived
from the operator request and the light.

The module's synced `music-lighting-device` record settles the session. `playing`
for the current generation makes it `active`, and `ended` copies the module's
ending unchanged: `stopped`, `alert`, `manual`, `source-lost` or `device`, its
restoration (`restored`, `skipped`, `none` or `uncertain`) and any error `code`.
A refused work reply ends the session `refused`, or `expired`, with the reply's
`code`; a lost reply leaves it `uncertain`. A lost Start the module never
reported ends once its command can no longer be admitted. This needs a fresh
device copy showing no session of that generation and the Start's tracked
outcome deadline passed. It then ends `expired`, or `refused` with a known
refusal code, and restoration `none`.

Stop saves `stopping` and sends work stop. When the module no longer holds the
session, the Stop stands as `stopped` with no restoration. Another Stop is
accepted while stopping, because a module's stop can expire unseen. It is a new
explicit command with its own work, and only the latest Stop's answer counts. A
Stop whose accepted work fails or reaches its outcome deadline without a device
ending leaves the session `uncertain`. A core restart leaves every unfinished
session `uncertain`. The next fresh device snapshot resolves it. A session the
module once held but no longer holds ends `restart`; a Start it never held is
settled as above. The core keeps the work IDs and whether the module reported the
generation as private notes beside the published record.

Only the core dispatches lighting work, in direct answer to a tracked operator
command. No ending resumes a session, nothing is resent after restart or
reconnection, and no path selects the microphone or another light. No edge grant
requests lighting work or publishes a device record. Device admission, frames
and restoration belong to the [Nanoleaf module](../../modules/nanoleaf/README.md).
The dashboard's Audio page reads these records and sends explicit Start and Stop
from its [Music lighting](dashboard/README.md#music-lighting) card (#722).
This source path does not qualify installed or physical behavior.

### Saved show transport

On the Audio page, select a saved decorative version under a light and choose
**Start saved show**. This starts from position zero with no requested delay.
The same tracked operator dispatch supports other positions and delays. Select one
Lines or NL22 light already in Free. Send `start-show` with `showId`, the exact
`version`, `positionMs`, `startDelayMs` and the light's `expectedRevision`.
A delay of 0 requests immediate playback. The maximum delay is 30 seconds,
measured by the Nanoleaf worker from admission. Start the other light
explicitly to play there too.

When the device reports the show playing or paused, use the current record's
revision and session `generation` for `pause-show`, `resume-show`, `seek-show`,
or `stop`. Seek takes `positionMs` before the show duration. Stop can also cancel
a scheduled Start. A Stop that expires before its first write leaves the show in
its current transport state. Resume applies to the same paused session. After Stop, an alert, source loss,
manual takeover or completion, playback requires a new Start.

The device record reports the position at its last scheduling or transport
update and the cumulative count of distinct missed cues. A gap holds the last
frame. An intentional seek past cues does not count them as missed. A
`completed` ending stores the missed count and restoration result. The
[lighting message contract](../../packages/event-contracts/README.md) documents
the payload fields. The [Nanoleaf guide](../../modules/nanoleaf/README.md#saved-show-execution)
documents the worker's evidence and physical limits.


## Agent hooks

For the Mac CLI, [observe one terminal launch](../../docs/mac-codex-hook-qualification.md#observe-one-terminal-launch)
to match routed approvals with server resolutions. Other launches retain the
ordinary local hook.

For [automatic Codex goal turns](../../docs/mac-codex-hook-qualification.md#automatic-goal-continuations),
the enrolled Desktop observer can report a start that has no prompt hook.
The core checks the previous completed turn and session generation from
`lifecycle/2.6` before applying it. When the owner [resumes a held goal](../../docs/mac-codex-hook-qualification.md#explicit-goal-resume)
after the previous session has ended, `lifecycle/2.7` can identify the
fresh root turn without a new prompt.

Qualified explicit read actions use the separate
[Claude terminal plugin and Codex Desktop observer](READ-RECEIPTS.md). Ordinary
lifecycle hooks do not infer readership. The core publishes a committed
qualified receipt as read provenance in the session's `session/3.0` outcome
claim.

`bin/monitor-hook.mjs` is the 2.0 agent hook (#926): the hook command of Claude
Code and Codex, `node bin/monitor-hook.mjs <producer.json>`, with the hook's
JSON on stdin. For each hook it:

1. reads the client's existing lifecycle 1.x producer file, or an explicitly
   qualified private HTTPS producer;
2. builds the versioned `lifecycle` observation that
   [MAPPING.md](../../packages/event-contracts/MAPPING.md#lifecycle-observation)
   describes with the runtime's own adapter (`src/hook/adapter.ts`, #1865):
   `normalizeHook`, or `enrichHook` for a producer that selected lifecycle 1.1
   or 1.2, which adds the title (`src/hook/title.ts`), the project and, at 1.2,
   the host session. The adapter checks the producer's source against the
   supported-source definition (`@jimmie-potts/event-contracts/v2/sources`).
   For unchanged 1.x mappings, `tests/hook-golden.test.ts` checks byte identity
   with the retained normalizers and mapping. A
   [Claude denial interrupt](../../docs/provider-qualification.md#claude-denial-interrupts)
   is a runtime extension that skips title, project and host session lookup.
   [Claude question cards](../../docs/provider-qualification.md#claude-question-cards)
   use `lifecycle/2.5` for the request and its tool completion. Other hook
   events keep `lifecycle/2.0`. A question answer leaves permissions intact.
3. publishes it as `org.bunny.lifecycle.observed` on
   `bunny.event.lifecycle.<session ID>` in one call to the gateway's SDK edge,
   with no stream, through the SDK's
   [`publishOnce`](../../packages/sdk/README.md#one-publication-without-a-stream).

The core takes it as it takes any hook observation. The hook's code is
`src/hook/`, which the package exports as `@jimmie-potts/runtime/hook`; it loads
none of the rest of the runtime.

- **The producer file.** The old hook's checks hold
  (`apps/hub/bin/monitor-hook.mjs`): an owner-only regular file with one link,
  read without following a link, of at most 8 KiB, with exactly `enabled`,
  `endpoint`, `qualified`, `source` and `token` and an optional
  `lifecycleVersion` of `1.1` or `1.2`; enabled and qualified; a token of 43
  base64url characters; and an endpoint
  `http://127.0.0.1:<port>/api/monitor/v1/events`. A `receipt.json` beside it,
  when there is one, must be private, installed and match it. The hook uses only
  the endpoint's host and port: the runtime keeps the Hub's port, 8788 (#835).
  For a selected remote core, add `transport: "private-https"` and an HTTPS
  endpoint with the same path, without URL credentials, query or fragment.
  A remote producer requires a matching private installed receipt, including
  `input.transport`. An old local qualification or a URL-only edit cannot enable
  it. Follow [remote hook setup](../../docs/remote-agent-hooks.md).
- **The credential.** The token authenticates as the producer's explicitly
  granted credential (or one from the optional legacy conversion). The Hub's
  setup named it `hub-` and the first 32 hex digits of the
  SHA-256 of the producer's source configuration without its hook name
  (`producerPrincipal` in `apps/hub/src/setup.ts`), and
  the runtime grant uses `bunny/parts/<that ID>` as its source. The
  hook derives the same source from the producer file (`producerSource`), so
  the file needs no new member. Its `ingest` scope lets it publish lifecycle
  observations and nothing else ([Grants at the SDK edge](#grants-at-the-sdk-edge)).
  At the private HTTPS ingress, helper-derived `bunny/parts/hub-<digest>` sources
  are also checked so the observation's provider, client, hostId and sourceId derive
  that exact source. A mismatched payload is `forbidden` before bus publication.
  Released local producers retain their complete configuration-derived source,
  including ignored extension members. The existing server refusal record names
  code, source and route; it does not claim the rejected message's trace.
  The publisher's returned error retains its own prepared-message trace ID.
  Until grant operations exist (owner decision, 2026-10-07), a new producer is
  added by hand: `grantCredential` with that ID and source, its token's digest
  and `ingest`, then SIGHUP, then `GET /api/v2/authority?scope=ingest` with
  its token, which answers 200.
- **Bounded and fail-open.** Every path writes nothing, and ordinary paths
  exit 0 (see the next item): no output protocol, permission decision, retry,
  device or child process. A 2.9 s deadline, armed before anything loads, ends
  the process inside the clients' 3 s hook timeout whatever the runtime does,
  and the publication gets what is left of it. A stopped runtime, a refused or revoked credential, a lost answer,
  an unusable producer file or input the adapter does not map end the hook
  quietly. The observation is then lost, as hooks fail open, and the session's
  freshness shows the gap. Input over 8 MiB is dropped.
- **Stalled native work.** For lifecycle 1.1 and 1.2, `enrichHook` reads the
  session's title from its transcript or Codex's `session_index.jsonl` and stops
  waiting after 100 ms, but an open on a stalled mount never returns, and on
  Node 24 `process.exit` waits for it. Native DNS resolution can block exit too.
  Both hook entrypoints wait only within the existing budget while `FSReq` or
  `GetAddrInfoReqWrap` resources remain. At the hard deadline they end themselves
  by `SIGKILL`, which cannot wait for a stuck worker. A check that throws counts
  as no pending native work, preserving the existing fail-open fallback. These
  are nonblocking client errors. A stuck file read may follow publication;
  a stuck resolver has sent no HTTP observation.
- **Concurrency.** Each hook is a new Node process, and many at once share the
  CPU. In the failure-isolation review (2026-10-07), 5 sessions sending 20 hooks
  at once all landed, at 0.95 to 1.4 s at the median; 10 sessions sending 20 at
  once lost 21 of 200 at the deadline. The deadline leaves about 0.1 s before the
  clients' 3 s timeout.
- **Outcomes.** `publishOnce` says what may have happened: `published`;
  `rejected` with the edge's registry code, or `unavailable` when the edge was
  never reached, so nothing was published; or `uncertain-result` when the call
  reached the edge and its answer was lost, so it may have been. Nothing sends it
  again: the core drops a duplicate by `(source, id)` anyway, and the hook has
  nowhere to report either way.
- **Trace.** Each observation starts a new sampled trace, carried in the message
  and in the call's `traceparent` header. The core's `message.received` record
  of it carries that trace.
- **What leaves the hook.** Only what the adapter's allowlist keeps: no
  prompt, response, tool input or transcript (#425), and the token only in the
  `authorization` header.

`node apps/runtime/scripts/measure-hook.mjs [--runs 25] [--stopped 5] [--silent 3]`
measures it from its start to its exit against a disposable runtime's edge: the
shipped entry point with the core, its gateway and one converted producer
credential, each hook a new Node process. On the WSL host (Ryzen 9 7950X, Node
24.21.0, 2026-10-07), 25 hooks through one session took 151 ms at the median
and 158 ms at worst, and the core accepted all 25. Against a stopped runtime
they took 153 ms, and against one that never answers 2.91 s, the hook's budget.
Most of it is starting Node and loading the hook's modules: the old Hub's hook
took 138 ms at the median against a stopped endpoint.

The [fresh setup procedure](SETUP.md) switches only the qualified hook link
during the owner-present cutover. The documented directory link, invoked as
`<link>/bin/monitor-hook.mjs`, points to the retained release's `apps/runtime`
directory. A separately qualified direct file link instead points to
`apps/runtime/bin/monitor-hook.mjs`. Keep the release and its dependencies in
place so the client's unchanged complete script path and
`@jimmie-potts/runtime/hook` resolve there. Until then the installed Hub keeps
its hook unchanged.

## Codex Desktop collector

`bin/codex-desktop-collector.mjs` is a host-local collector for Codex Desktop's
metadata (#567): `node bin/codex-desktop-collector.mjs <collector.json>`. It runs
where Codex Desktop runs, on the PC (WSL, with the Codex home on `/mnt/c`) or on
the Mac, so the core never reads another host's files. The code is
`src/collector/`, which the package exports as
`@jimmie-potts/runtime/codex-desktop-collector`.

- **What it reads.** Every 2 s by default, the Codex Desktop module's own
  readers (`readMarker` and `readDesktopMetadata`) read the read marker
  `.codex-global-state.json`, the `archived_sessions/rollout-*.jsonl` file names
  and the `session_index.jsonl` tail in the configured Codex home. It opens no
  transcript and writes no file.
- **What it publishes.** One `org.bunny.desktop-metadata.observed` occurrence on
  `bunny.event.desktop-metadata.<feed ID>`, whose subject is the feed ID
  (`desktopFeedId`) and whose data is a `DesktopMetadataSnapshot`:
  `{feed, observedAtMs, stamp, unread, archived, titles}`. It sends the snapshot
  with `publishOnce` when its `stamp` changed, or at least 5 s after the last
  publication as a heartbeat, so the receiving module can judge freshness.
  `observedAtMs` is the collector's clock at the read. The module ignores a
  snapshot whose `observedAtMs` is not newer than the last one it took, so a
  delayed publication cannot reorder evidence.
  `stamp` is the first 32 hex digits of the SHA-256 of the canonical JSON of the
  bounded `{unread, archived, titles}`. Unread and archived IDs are distinct and
  sorted.
- **Bounds.** More than 4096 unread IDs or 2048 archived IDs makes that set
  `null` (unavailable), never truncated. Titles keep the newest 512 in index
  order. A serialized message over 224 KiB keeps the newest 256, then 128, then
  no titles, then drops the archive, and as a last resort the unread set, so it
  stays under the profile's 256 KiB cap.
- **`collector.json`.** A private file under the producer file's rules
  (owner-only regular file with one link, opened without following a link, at
  most 8 KiB) with exactly
  `{"producer": "<absolute path to producer.json>", "home": "<absolute Codex home>"}`
  and an optional integer `intervalMs` from 1000 to 5000. A longer interval is
  refused: every cycle must reach the 5 s heartbeat, because the module treats a
  feed older than 10 s as unavailable. Both paths are
  absolute, normalized, at most 1024 characters and contain no NUL. Both files
  are read once, at start.
- **The producer.** The [hook's producer file and receipt](#agent-hooks), read
  with `readProducer`, whose `source` is exactly
  `{"provider": "codex", "client": "desktop", "hostId": "<id>", "sourceId": "<id>", "feed": "desktop-metadata"}`
  (IDs `^[A-Za-z0-9_.-]{1,128}$`). Its credential is `producerCredentialId` and
  its source `producerSource` of that five-member object, so it is distinct from
  a hook credential for the same feed. The snapshot's `feed` is the same object
  without `feed`, and the gateway binds it to that derived source.
- **Reads and stalls.** The three reads run together with a 5 s deadline. A read
  past it publishes nothing, and no other read starts until it returns. An
  unchanged marker keeps the last unread set, and a marker that changed while it
  was read gives nothing that cycle. A missing or unusable marker publishes
  `unread: null`.
- **Records.** [Diagnostic contract](../../docs/observability-contract.md)
  records, written by the runtime's own `LogWriter` (minimum level INFO) as JSON
  lines on stderr; stdout stays empty. They use scope `bunny.module` with
  `bunny.module` `codex-desktop`, the module the collector feeds, because the
  contract registers the operation and device events in that scope only. Each
  publication is `operation.completed` at DEBUG with `bunny.operation`
  `lifecycle`, `bunny.outcome` `succeeded`, the message's ID and kind and its
  trace. The first rejected or uncertain publication is one `operation.failed`
  (`recordLog`, so the SDK's code table sets its level) with its outcome, its
  registry code and the message's trace, then a DEBUG summary at most once a
  minute while it lasts, and one INFO `operation.completed` when publishing works
  again. A stalled or failed read goes through the SDK's `DeviceAvailability` for
  device `marker`: WARN `device.unavailable` (`unavailable`, or `internal`), DEBUG
  summaries and INFO `device.available`. No path, token, thread ID, title, host
  name or exception text appears in a record. Nothing retries a publication; the
  next cycle publishes the next snapshot.
- **Exit.** SIGTERM or SIGINT ends it with 0 within 1 s. A read stuck in a file
  system call does not hold it: as the hook entrypoints do, it waits only while
  `FSReq` work remains and ends itself by `SIGKILL` at that budget. An unusable
  command line, collector file or producer file ends it with 2 and one fixed
  line naming which, with no value from either file. An unexpected fault ends it
  with 1.

Installation (the collector's service unit, its private files and its
credential grant on each host) is separate from this source.

## Volcano collector

`bin/volcano-collector.mjs` is the host-local collector for one enrolled VOLCANO
HYBRID (#615): `node bin/volcano-collector.mjs <collector.json>`. The runtime's
container has no radio, so the collector holds the Bluetooth connection on the
Mac Mini. The code is `src/collector/volcano.ts`, which the package exports as
`@jimmie-potts/runtime/volcano-collector`. The Bluetooth binding is the separate
[`apps/volcano-collector`](../volcano-collector/README.md) package, outside the
root lockfile and the container image. It keeps no history.

- **What it may do.** The transport has five operations, scan, connect, read,
  subscribe and disconnect, and no write. Reads and subscriptions are limited to
  status registers `1010000c` and `1010000d`, current and target temperature
  `10110001` and `10110003` and the counters `10110015` and `10110016`, each on
  the base `-5354-4f52-5a26-4249434b454c`. The serial `10100008` is read once per
  connection and never subscribed to. Subscribing is the only write the Bluetooth
  stack makes on its behalf.
- **What it publishes.** One `org.bunny.volcano-observation.observed` occurrence
  on `bunny.event.volcano-observation.<feed ID>`, with `publishOnce`: on a change
  at most once a second, and a heartbeat every 5 s. A connected reading's
  `observedAtMs` is when its evidence arrived, the start of a poll or a
  notification, so a heartbeat with no newer evidence publishes nothing and the
  module's freshness runs out honestly. A stamp is held just past the last only
  within 1 s of it; a larger regression is a stepped clock, passed on as it is, so
  the module's stale path runs and records a `clock-step`. A change to status register 2's bit 13
  alone, which flips by itself every 10 to 15 s, publishes nothing before the
  heartbeat. A failed publication is never retried: the next snapshot is a new one
  with the next `sequence`.
- **What it reads.** It stays connected on notifications plus a read of every
  register each 5 s, because one counter tick in the live trial arrived only
  through the poll. A notification during a poll wins over what the poll read. A
  failed read ends the connection, and a lost link ends any read under way.
- **The counter.** The device notifies hours and minutes separately, so an hour
  boundary can read 13:59 or 12:00 for a moment. A pair that does not move forward
  by what the time allows is held back, published as unread (null), until a poll at
  least 4 s later still says the same: then it is a real reset, which the module
  records as a discontinuity. A gap that ends while a pair is held has no credit.
- **Identity.** The serial's SHA-256 is compared with `serialSha256`. A different
  device publishes `identity-mismatch` and disconnects. A serial read longer than
  512 bytes, the longest characteristic value Bluetooth allows, is refused before
  it is decoded and ends the connection as a failed read does: `disconnected`,
  device `unavailable`, then the usual backoff. The serial is not published,
  logged or kept.
- **Reconnection.** Backoff starts at 2 s and doubles to 60 s, starting over after
  a connection that reached the device. A device that does not advertise is
  `unavailable`, which is unknown: its Bluetooth may simply be off.
- **`collector.json`.** A private file under the producer file's rules with
  exactly `{"producer": "<absolute path>", "advertisedName": "<exact name>",
  "serialSha256": "<64 hex digits>"}`.
- **The producer.** The [hook's producer file and receipt](#agent-hooks), whose
  `source` is exactly `{"provider": "storz-bickel", "client": "volcano",
  "hostId": "<id>", "sourceId": "<id>", "feed": "volcano-observation"}`. The
  gateway admits an observation only from that derived credential, and refuses
  anyone else with `forbidden` before the bus.
- **Records.** Diagnostic contract records on stderr as the `volcano` module:
  `device.unavailable` and `device.available` for the link, and the publication
  records as for the Codex Desktop collector, with registry codes only.
- **Exit.** SIGTERM or SIGINT ends it with 0 within 1 s. An unusable command line,
  file or binding ends it with 2 and one fixed line. An unexpected fault ends it
  with 1.

Installation, the macOS Bluetooth launch path and physical acceptance belong to
#617. See [the module guide](../../modules/volcano/README.md) for what happens to
a snapshot.

## Run

From the repository root, with Node 24, after `npm run build`:

```sh
node apps/runtime/dist/src/main.js --port 0 --state-dir ~/.local/state/agent-device-hub/runtime
```

| Argument | Meaning |
| --- | --- |
| `--port` | Required. The loopback port for health; 0 picks a free one. |
| `--state-dir` | The private state directory. Defaults to `~/.local/state/agent-device-hub/runtime`. |
| `--config` | The private [configuration file](#configuration), with each module's own section. Without it, a module that takes a configuration is refused. |
| `--lag-limit-ms` | How long the event loop may stay stuck before the process is killed. Defaults to 10000. |
| `--log-level` | `debug`, `info`, `warn` or `error`. Defaults to `info`. The configuration file's `diagnostics.level` takes precedence when present; see [Configuration](#configuration). |
| `--environment` | `development`, `test` or `production`: every log record's `deployment.environment.name`. Defaults to `development`; disposable verification runs use `test`, and the installed runtime `production`. |
| `--simulate` | Build every module with its simulated transport, so the runtime reaches no device. Disposable verification runs use it. |
| `--edge` | Serve the [gateway](#gateway) on the health listener, for the client credentials that the configuration file's `edge` section names. It needs `--config`. |
| `--record-spans` | Write each finished span to a [bounded, private span file](#the-span-file) in the state directory. Disposable verification runs use it; the installed runtime does not, and keeps its spans in memory. |

Malformed arguments exit with status 2 and a usage line. Once the modules have
started, the process writes one line to stdout, `{"event":"runtime.ready","url":...}`.
SIGTERM or SIGINT stops every module and exits 0. SIGHUP reads the edge's
credentials file again ([Credentials](#credentials)). The entry point imports only
a small launcher that catches both signals before the rest of the runtime
loads. A signal that arrives while it loads exits 0 before anything is created.
One that arrives while the modules start is remembered: once their starts
settle, the runtime stops them all and exits 0, without a ready line. Only a
signal in Node's own startup, before the entry point runs (about the first
20 ms), takes Node's default action.

## Health

`GET /api/runtime/v1/health` answers 200 with a `runtime-health/1.0` document
while the process serves. Its `status` is `ok` when every module runs and the
lag check, if any, is active, and `degraded` otherwise. Each module has a
`state` (`refused`, `starting`, `running`, `stopping`, `stopped` or `failed`),
`healthy`, `syncRestarts` (how often an overflow restarted one of its sync
copies, so a restart loop shows), `serves` (the families it serves through sync
now, when it serves any) and, when refused or failed, a `reason` with a code
from the 2.0 error registry. A module's `name` gives its source on the bus,
`bunny/modules/<name>`, or `bunny/core` for the core. A consumer of a family
that several modules serve, such as `device`, syncs it from each module whose
`serves` lists it, by that source (#967). `lagCheck` is `off`, or `active` or
`stopped` with its `limitMs`. `memory` reports the whole process from
`process.memoryUsage()`.

Every request must name the listener as its host (`127.0.0.1:<port>` or
`localhost:<port>`, in any letter case, with the exact port), so a page on a
rebinding name reaches nothing. A health request also carries no `Origin` and
no `Sec-Fetch-Site` other than `none`, as the Hub and local controllers require.
Any other request answers 403 with the shared error body and `forbidden`.
Without an edge, every other route answers 404 with `not-found`; with one, the
[gateway](#gateway) serves every other route and checks each caller's own
context.

## Gateway

With `--edge`, the runtime's gateway (#835) serves every route of the health
listener but health, through `src/gateway/`. It follows
[ADR 0012](../../docs/decisions/0012-bunny-event-platform.md): every refusal is
the shared error body with a code from the 2.0 registry, at the HTTP status that
fits its code, and every route carries only its major version. It serves once
every module has started; until then, and from the start of a stop until the
listener closes, its routes answer 503 with `unavailable`, so a remote part that
reconnects never syncs from a module still starting. `runtime.started` says
whether the edge is configured (`bunny.edge`); `runtime.edge.serving` follows
once it serves, with the number of credentials (`bunny.grant_count`).

The gateway listens on the runtime's port. At the cutover (#840) that is the old
Hub's port, 8788, so the bookmark, hook endpoints and producer files keep their
address.

For temporary phone access on home Wi-Fi, use the optional [HTTPS forwarder](WIFI.md).
It preserves the loopback listener and existing dashboard. `edge.wifiProxy` names
one canonical HTTPS origin and the SHA-256 digest of its private proxy secret;
only the authenticated forwarder can open sessions on that entry. Its browser
cookie adds `Secure`. Machine credentials, health and launcher exchange remain
local, and MCP remains unavailable to browser sessions.

### Callers

The Mac's optional [private Tailscale entry](PRIVATE-ACCESS.md) uses
`edge.privateProxy` with the same canonical HTTPS origin and proxy-token digest
shape. It admits password-authenticated browsers and ordinary source-scoped
read/control/ingest clients. Browser cookies are Secure; machine credentials
cannot open browser sessions. Health, launcher, MCP, administrative and device-role
credentials stay outside that entry. Local access and the separate Wi-Fi profile
keep their existing behavior.

Two kinds of caller reach the gateway, and each acts as one source with the old
Hub's scope names. No caller is limited to some devices. Fresh setup grants
only the owner's explicitly selected scopes, whose runtime meaning covers all
devices. The optional legacy conversion reports widened grants
(see [Credentials](#credentials)); fresh setup does not use it.

- **A client credential**, from the edge's [credentials file](#credentials),
  presents its bearer token from outside any browser page: a request with a
  token must carry no `Origin` and no `Sec-Fetch-Site` other than `none`, so a
  page can never use a credential. A made-up or revoked token answers 401 with
  `unauthenticated`; a page that presents one answers 403 with `forbidden`.
- **A browser session** acts as `bunny/parts/dashboard`, the dashboard's grant
  (#922), with `read` and `control`; no credential may act as that source. The `bunny-session` cookie carries it
  (`HttpOnly`, `SameSite=Strict`, eight hours, at most 16 sessions, the oldest
  ending first). A session that ends without a logout, evicted by the
  seventeenth or at its expiry, ends its streams at once, as a logout does.
  Only this origin's own pages, and the browser itself for a navigation or
  bookmark, may present it: another site's `Origin` or `Sec-Fetch-Site`
  answers 403 with `forbidden`, and a change (any method but GET or HEAD) must
  name this origin and carry `bunny-request: 1`.

For local access, "this origin" is the one the request names: `http://` and its `Host`, either
`127.0.0.1:<port>` or `localhost:<port>`, so a bookmark on
`http://localhost:8788/` signs in and changes things as one on `127.0.0.1` does
(Hub #276), and a page on the other loopback name is another origin. A cookie
does not separate ports: the browser sends `bunny-session` to every port of
that loopback name, so another local app on another port receives it. It is
good only here, and a program on the machine could reach the runtime anyway.
When a request carries several cookies of the name, the gateway takes the one
that is a live session.

A browser signs in two ways, with the same checks: the request comes from this
origin's own page, names it in `Origin` and carries `bunny-request: 1`.

| Route | Behavior |
| --- | --- |
| `POST /api/v2/browser/launch` `{"code"}` | With a launch code from the launcher. The runtime serves the launcher's socket, `bunny-launch.sock` in its state directory, owner-only, which hands each connection the runtime's origin and a code that is good once for 30 seconds (at most eight wait). `requestBrowserLaunch(stateDir)` asks for one; the dashboard's launcher (#922) opens the browser with it. A configuration whose edge section sets `"launcher": false` serves none, as a disposable run does, whose state directory is too deep for a socket; a socket path over 107 bytes refuses the start with `launcher-path-too-long`. |
| `POST /api/v2/browser/session` `{}` | Without a code, when the edge section sets `"browserAccess": "trusted-loopback"` (Hub #276's opt-in), or through the explicitly configured authenticated home-Wi-Fi entry; otherwise 404. |
| `POST /api/v2/browser/check` `{}` | Reports only whether this browser has a live session: HTTP 200 with `{"schema":"browser-session/2.0","active":true}` or `active:false`. Uses the same Origin/request-header guards, creates no session and leaves its expiry unchanged. The dashboard uses this once at startup or re-entry; an absent session must not issue a 401 that discards the forwarder's accepted Basic password. Protected reads and SDK calls still refuse missing sessions. |
| `POST /api/v2/browser/logout` `{}` | Ends the cookie's session and its streams, and clears the cookie. |

The session's token travels only in `Set-Cookie`, never in a body or record.

### Grants at the SDK edge

Remote parts make the SDK calls over SSE and HTTP under `/api/sdk/v1/`, through
#883's `RemoteEdge` on the modules' bus. The gateway admits each call's caller
and hands the edge the permissions its scopes give (`edgePermissions`):

| Scope | Calls | Routing keys |
| --- | --- | --- |
| `read` | `subscribe`, `sync` | every state and event key, `bunny.state.*.*` and `bunny.event.*.*` |
| `ingest` | `publish` | lifecycle observations only: the `lifecycle` family on `bunny.event.lifecycle.*` |
| `control` | `request` | the core's operator commands only, `bunny.cmd.approval-recover.*` and `bunny.cmd.notice-acknowledge.*`; every other command goes through the [action routes](#routes) |
| `admin` | none | none: the old Hub's `quiesce` is dropped with the supervised migration |

So a hook's credential, with `ingest` only, can publish lifecycle observations
and nothing else: a command, a read, a subscription, or another family's message
on a lifecycle key is refused with `forbidden` before anything reaches the bus.

A device module keys its records and messages by the device's routing ID, which
the profile's routing-ID rule (ADR 0012's key shape) makes the last token of
each key. That rule binds a message to its key: a command's `subject` must be its
key's last token, which the SDK's bus checks on every transport and refuses with
`invalid-message` before any responder has it; so must a state or removal,
wherever it is published, and a message a remote part publishes, which the edge
checks. A grant for `bunny.cmd.*.lamp-1` can then never act on `lamp-2` through a
command whose subject names it, and a record never reaches a reader of another
entity's key.

Ordinary scopes grant no remote responder or sync owner. The explicit `bb8-link` transport role below grants its bounded internal ownership. The core's dispatcher decides what a
remote grant may request directly (#782, `DIRECT_COMMANDS`): the core's own
operator commands. A device's command, a moment, a mode change and a module's
own family, module-internal ones included, are `forbidden` at the edge, so no
action bypasses tracking. The edge also:

- refuses a token used under another declared source (the SDK client sends
  `bunny-source`) with `forbidden` at connect;
- remembers each command it hands its bus, by source and message ID, and
  refuses the same message again with `duplicate-conflict`, so a raw HTTP client
  cannot make a responder run it twice. It remembers a command while its bus
  has it, and once settled until its `expiresat`, at most 10 minutes; one the
  bus refused before any responder had it is forgotten at once, since sending
  it again is safe. Each credential and each browser session may have 1,024
  remembered at once, each source 4,096, so the browser sessions, which share a
  source, can never fill more than that however often they sign in, and all of
  them 135,168, which every source the runtime admits (32 credentials and the
  sessions) fits at its bound. Past any, that caller's next command is
  `capacity` while another source's still goes through. A runtime restart
  forgets them;
- writes a heartbeat comment on each stream every 15 s, and ends a stream whose
  socket stays full for 30 s, its reader having stopped: its subscriptions free
  their queued messages, and the reader reconnects and syncs again if it ever
  reads. The SDK client takes a stream that stays silent for 45 s as lost.
  `RuntimeOptions.edge.liveness` changes these limits for tests.

The edge checks every remote message against profile 2.0, the core families,
the device families that every device module answers (#918) and the modules'
own schemas (each factory's `schemas`), and logs
`runtime.edge.connected` and `runtime.edge.disconnected` (WARN with `capacity`
for a stream it ended because its reader stopped), `runtime.edge.refused` and
`runtime.edge.failed`.

### Routes

| Route | Scope | Answers |
| --- | --- | --- |
| `GET /api/v2/families/<family>` | `read` | `{"schema": "family-read/2.0", family, records}`: every record of a core, device or module state family. A family that several modules serve, as every device module serves `device` (#967), reads as one answer of each owner's records, in the order the owners started. Each comes from the gateway's copy of that owner's records, which it syncs on the first read and keeps following (at most 32 copies). An owner that is down, or whose copy cannot be read, never fails the others: `unavailable` names each such owner by its source, always present and empty when every owner answered, so a reader never takes its records for absent. A family whose every owner is down or unreadable is `unavailable`, and one whose only owner refused answers that owner's code. Never polled: the owner publishes each change. A malformed name is `invalid-request`, an unknown family `not-found`, a family no module in this runtime serves or served `not-found` too, which a retry does not change, one whose module has failed or stopped `unavailable`, and an owner's refusal its code with fixed text for that code, never the owner's detail. |
| `GET /api/v2/snapshot?families=<a>,<b>[&owner=<source>]` | `read` | The snapshot read API (ADR 0012, "Portability"): `{"schema": "snapshot-read/2.0", families, revision, records: {<family>: [...]}}`, one owner's families at its revision, from one sync, with no copy kept. `&owner=<source>`, such as `bunny/modules/lifx`, names the owner, as a family that several modules serve needs; a named owner that does not serve every named family is `not-found`, and one that is down `unavailable`. Families of more than one owner are `invalid-request`, which says to name families of one module. It is the gateway's one-off sync, the second implementation of the read API that the ADR asks for, for a caller of this one process. A record belongs to the family its schema names, at any version. |
| `GET /api/v2/modules` | `read` | `{"schema": "module-list/2.0", moduleApiVersion, modules}`: each module's state, `serves`, the families it serves through sync now, as health lists them (#922), since a browser cannot read health, and, once it is admitted, its pages, MCP tools and whether it shows settings. |
| `GET /api/v2/modules/<name>/settings` | `read` | `{"schema": "module-settings/2.0", module, settings, describedBy}`: what the module's `settings.show` picks from the configuration `configure` accepted, never a secret. |
| `POST /api/v2/modules/<name>/upload` | `control` | API 1.3 declared binary upload. Exact query fields are `family`, `target`, `requestId` and `name`; the body is nonempty `application/octet-stream`, bounded by the module's limit of at most 10 MiB. Prepares module-owned input, then dispatches its existing command through the core with the supplied request ID. Returns the ordinary `command-reply/2.0` or shared refusal. |
| `GET /api/v2/links` | `read` | `{"schema": "links/2.0", editors, places}`: the editor links of the devices and the place links, from the edge section. |
| `GET /api/v2/authority?scope=<scope>` | any | `{"schema": "authority/2.0", scope}` when the caller holds the scope, else `forbidden`, as an operator checks a producer's credential with its token (#926). |
| `POST /api/v2/commands/approval-recover` | `control` | Sends `approval-recover` to the core as the caller's source, with `{session, turnId, expectedRevision, requestId?}`, and answers `{"schema": "command-reply/2.0", status: "accepted", requestId}` or the core's refusal. A request whose fate the bus cannot know is `uncertain-result`. |
| `POST /api/v2/commands/<family>` | `control` | An action (#782): one device's command, a moment or a mode change, `{target, data, requestId?}`, sent through the core's dispatcher as `bunny.cmd.<family>.<target>` for the caller's source, so it is tracked. Its type, `org.bunny.<entity>.<verb>.requested`, and schema, `<family>/2.0`, follow from the family, and it is checked against the family's schema first, as the edge checks a remote message: invalid input is `invalid-request`, a family whose schema the runtime does not know `not-found`, the core's own operator commands `invalid-request`, and nothing is tracked or sent. It answers `{"schema": "command-reply/2.0", status: "accepted", requestId}`, the owner's or the bus's refusal, such as 503 `unavailable` for a known family that no running module answers, which is tracked and recorded failed, `uncertain-result`, which is never retried, or `unavailable` without the core. A request ID already used for the same action answers what that action got; for another, `duplicate-conflict`. |
| `GET /modules/<name>/<page>` | `read` | A declared page. Passive HTML keeps its restrictive policy. API 1.3 React pages redirect to their shared-shell route; trusted editors load their declared bundles under the policy below. |
| `GET /modules/<name>/content/<ref>` | `read` | The module's content by reference: an image, plain text or JSON of at most 16 MiB. API 1.3 supports bounded query fields and safe returned refusals; earlier modules refuse queries. |
| `GET /modules/<name>/assets/<asset>` | `read` | A finite declared API 1.3 build asset: JavaScript, CSS or a supported static image, at most 16 MiB. No caller-selected path or user upload becomes an executable asset. |
| `GET /`, `/dashboard.js`, `/dashboard.css` | none | The [dashboard](dashboard/README.md) (#922), the old Hub's paths, built into `dist/dashboard/`. It holds no secret and loads without a session, so the page can sign in: from this origin's own pages, a bookmark or the launcher, and `/` also from a link on another local app's page with the same host name, a same-site top-level navigation to a document (Hub #561). Another site's `Origin` or fetch metadata, a frame or fetch from another local app, and any of them for the assets are `forbidden`; another method `not-found`, a query `invalid-request`, and a runtime whose dashboard is not built answers `not-found`. Each answer refuses framing, sends `Cross-Origin-Opener-Policy: same-origin`, and a policy that runs only the page's own script and style and connects only to this origin. |
| `/mcp` | client credentials | [MCP](#mcp). |
| `/api/sdk/v1/*` | per call | The SDK edge, above. |

API 1.3 content queries allow at most 16 distinct keys, each 1–64 characters,
with values of at most 512 characters. The module validates its closed query
set. Its read signal ends on completion or the five-second deadline. Returned
refusals expose a registry code with fixed text, without failing the module or
returning private error details. Pixoo uses SQL catalog pages within 256 KiB
and separate PNG preview references; these reads leave cached compatibility
evidence unchanged.

Uploads use the same unsafe-request checks as commands. The gateway rechecks
the caller after reading the body and again after preparation, before dispatch.
The module receives a bounded preparation signal and finalizes its temporary
input from the dispatcher reply and owner outcome. Reusing an accepted request
ID does not send another command. Cleanup failures preserve the known reply;
uncertain work is never resent. Uploads do not increase the 16 KiB command JSON
limit and are never served as executable assets.

A module's pages, assets, content, settings and tools are every reader's. A module is
called only while it runs (otherwise `unavailable`), within 5 s (otherwise
`unavailable`). A contribution that throws
fails its module, as a handler that throws does, and answers `internal`. A page,
settings, content or asset of any type, image bytes included, or tool answer that holds
a secret a module read is never served: `internal`. A tool's refusal is checked too, its detail
included.

The authenticated module catalog gives every page its `id`, `title`, exact
same-origin `path` and `presentation`: `passive`, `react` or `trusted-editor`.
New feature UI source belongs to its module and is compiled into the shared
React shell, which owns navigation, common UI/style, connection handling and
authenticated API access. Its browser entry never imports the Node module
registration. A component URL redirects to `/#/module/<name>/<page>` only while
the module runs; the shell also requires a matching built component.
Module packages opt in with an explicit `./frontend` export whose named
`frontend` contribution follows `@jimmie-potts/sdk/frontend`. The existing
esbuild step collects these static imports through its build-only
`@bunny/module-frontends` module. Nothing discovers or imports a frontend URL
at runtime. The shared shell supplies authenticated reads, tracked command
attempts, common components and module-scoped sync on its existing connection.

Reviewed existing editors may use declared bundles. The gateway wraps their
markup with declared module scripts and styles. Their policy allows same-origin
scripts, styles, images and authenticated reads, plus inline styles for existing
renderers; it forbids external scripts, eval, inline script handlers, forms,
base URLs and nested frames. Only the shared origin may frame a module page.
Such a scripted frame is trusted application code, not an untrusted extension
sandbox. Passive pages still cannot run scripts. Assets require authentication,
have `no-store` and `nosniff`, and resolve only by declared identity. Uploaded
media stays on the separate non-executable content route. Reads run no commands;
every edit still needs the command boundary's control permission and tracking.

The `/api/v2` documents have no published JSON schemas yet. The dashboard
validates the catalog and shows a family read's `unavailable` owners, such as a
device module that is down, rather than treating their devices as absent.

A module counts as a family's owner only once it has served the family. This is
a known limit: a module that never served, refused at admission or failed in its
start before it first served, is not counted. A combined read such as
`/api/v2/families/device` then answers the other owners with `unavailable: []`,
and a family only that module would serve reads `not-found`. A reader such as the
dashboard therefore cross-checks module health: `/api/v2/modules` lists each
module's state, `refused` or `failed` included.

### MCP

`/mcp` serves MCP through `packages/mcp`, unchanged, only when the edge section
sets `"mcp": true`, as the old Hub served it only with its `mcp` set; otherwise
it answers 404 with `not-found`. It serves client credentials only: a browser
session is told so with `forbidden` first, and a page's `Origin` is refused
before MCP sees the request. Each module's read tools come from its manifest,
as `<module>_<tool>`, and the core contributes `core_sessions`; a credential with
`read` lists and calls those of every module, plus `core_device_lookup`.
Pass an optional `owner` source and `target` label or `id:<device-id>`. Omit the
target to list devices. A named result gives the owner ID, supported choices and
ranges, last reported availability, and observation currentness. The same
SDK lookup supplies Conversation, which applies its own sharing grants. With
`control` the MCP credential also gets
`core_recover_approval`, which sends `approval-recover` to the core as the
credential's source, and `core_send_command` (#782), `{family, target, data,
requestId?}`, which sends a device's command or tracked session label through the core's dispatcher, as
the action route does. For actions that take device guards, pass the lookup's
`configurationRevision` and `generation` as `expectedConfigurationRevision`
and `expectedGeneration`. New MCP device requests and approved Conversation
requests pass through the same tracker admission. For a relative brightness or
Kelvin change, pass the matching entry from `observationBases` as the optional
top-level `observationBasis`. A newer observation or device action requires a
fresh read before a new relative command. Repeating the same request and basis
follows the existing receipt rules. Pixoo's media lists are previews, and its
writer validates exact IDs against the complete catalog. A tool's result is `{kind: "extension", data: {result}}`, and a refusal
`{kind: "extension", data: {error}}` with the shared error body and
`isError: true`. The refusals the MCP package makes itself, before a tool runs,
such as arguments a tool does not take, keep its released 1.x `gateway-error`
result with the registry's code and no detail: an exception to the shared error
body, since the issue reuses the package unchanged. MCP's own protocol errors,
such as an unknown tool, keep the MCP specification.

### Retired routes

`src/gateway/retired.ts` maps every route of the old Hub, in
`apps/hub/src/server.ts` and its route modules, to its 2.0 replacement or the
reason it is dropped, and names the story that delivers each replacement. A
test parses the Hub's sources and fails on a route the map lacks. A request to
an old route answers 404 with `not-found`, whose detail names the replacement,
and is logged as `runtime.edge.refused` with its route template in `http.route`
and its method in `http.request.method`, never the path's values, for the
retirement story's check (#839).

### Records

A refusal's record holds `bunny.route` (one of the edge's calls, `stream`, or
`other` for a gateway route), `http.route` and `http.request.method` for a
gateway route, `bunny.participant` when the caller was admitted, `bunny.code`
from the error registry and `bunny.reason`, the diagnostic contract's
registered reason for that code. `internal` and `uncertain-result`, whose
effect may have happened, have none. A refusal takes its code's level from the
SDK's one table: a refusal a correct caller should never receive
(`unauthenticated`, `forbidden`, `too-large`, `duplicate-conflict`) or lost
capacity (`capacity`, `unavailable`) is a warning, `internal` is an error, and
a validation refusal is INFO. A refusal that repeats with the same route, code
and caller is logged once, then once a minute with `bunny.attempt_count`
counting the repeats, until a quiet minute. A refusal never holds its detail,
which may quote what the caller sent. The edge answers an exception it did not
expect with fixed text, never its message: `internal`, or `uncertain-result`
once it has handed a command to the bus; it logs one `runtime.edge.failed`
record at ERROR with only its route, its caller's source, that code and
`error.type`, and after dispatch the command's routing key, request and message
IDs and trace.

No token, launch code, session token or digest reaches a record, an answer,
health or a span. The gateway's tests and every disposable run scan for the
synthetic token prefix `tok_SYNTHETIC835`.

`runMain`'s `onEdge` option hands the caller the edge once it serves. A
verification run's child uses it to end a part's stream, as a lost connection
would; the shipped entry point does not pass it.

`runMain`'s `testClock` option (#1709) runs the runtime on a clock, scheduler
and monotonic clock that a verification run controls. It is code only: no
argument or environment variable selects one, and the installed entry points
pass none, which a test of their sources checks. With one, the process refuses
to start unless it has `--simulate`, `--environment test`, `--edge` and an IPC
channel, which the verification supervisor's fork gives its child and the
service manager and the container entry do not. Without any of them it exits 1 with
one `runtime.failed` record carrying `invalid-state`, before any module starts
or any port is bound. No run passes a test clock yet (#1705).

### Credentials

The configuration file's `edge` section names a private credentials file,
`edge-credentials/1.0`:

```json
{"schema": "edge-credentials/1.0", "credentials": [
  {"id": "hub-0123456789abcdef0123456789abcdef", "source": "bunny/parts/hook-claude", "digest": "<SHA-256 of the token, lowercase hex>", "scopes": ["ingest"]}
]}
```

It follows the configuration file's private-file rules, at most 64 KiB, and
holds at most 32 credentials, each with a distinct ID, digest and source, a
source that is not the core's (`bunny/core`), a module's
(`bunny/modules/<name>`), the runtime's own (`bunny/runtime/...`) or the browser
sessions' (`bunny/parts/dashboard`), and distinct scopes from `read`, `control`,
`ingest` and `admin`. A credential has no other member: one that names
`devices` is refused, never read wider than it was written. It holds no token: a
caller's token is compared with each digest in constant time. The
runtime refuses to start with `edge-config-missing` (no edge section),
`edge-credentials-missing`, `edge-credentials-not-private`,
`edge-credentials-invalid` or `edge-credential-source` in `runtime.failed`; no
refusal quotes the file.

Credentials are granted, revoked and rotated by changing the file, as today:
`grantCredential(file, credential)` and `revokeCredential(file, id)` rewrite it
whole and owner-only, as an operator adds a producer's credential by hand until grant operations exist ([Agent hooks](#agent-hooks)), and
`writeEdgeCredentials(file, credentials)` writes the selected credentials. Each
writer holds the file's lock, `<file>.lock`, which names its process: writers in
one process take turns, so a grant and a revocation made at once both take
effect, and a writer in another process is refused with
`edge-credentials-busy`. A writer creates the lock with its content in one step
and removes only a lock it created. A lock whose process has gone is taken over
in one step that moves it aside; if what it moved is not the lock it judged, a
fresh one another writer just took, it puts that back and refuses with
`edge-credentials-busy`. The temporary files a crashed writer left are removed. A writer reads the file, writes its new
one beside it under a name of its own and renames it over the file only if the
file still holds what it read; a change made meanwhile, such as an edit by hand,
refuses the write with `configuration-changed` and stands. A grant of a
credential the file holds as it is changes nothing; one whose ID the file holds
with another digest, source or scopes, or whose source another
credential has, belongs to another owner and is refused with
`edge-credential-conflict`, as the old setup authority refused. To rotate a
token, revoke the credential and grant it again.

SIGHUP, or `Runtime.reload()`, reads the file again: a new credential is taken,
and one revoked or changed has its streams ended and its next call refused with
`unauthenticated`. A SIGHUP while the runtime still starts is kept and runs once
the gateway serves. A file the runtime refuses keeps the credentials it had.
Each reload logs one `runtime.edge.reloaded` record: INFO with `bunny.outcome`
`succeeded` and the count, or ERROR with `failed` and the refusal's
`error.code`. Automatic rotation is not built.

The optional `convertHubEdge(hubConfig)` utility converts an old Hub
configuration offline. [Fresh setup](SETUP.md) does not run it or import the
old credential inventory. When separately selected, each converted credential
keeps its ID, digest and scopes,
and acts as `bunny/parts/<its ID in routing form>`, so the token its client
holds authenticates unchanged; one called `dashboard` acts as
`bunny/parts/dashboard-credential`, since the browser sessions' source is theirs
alone. Its device grant is dropped. The Hub limited `read` and `control` to the
devices a credential named, and the runtime limits neither, so the conversion
returns `widened`: the ID alone of each credential with `read` or `control`,
which now reads or commands every device, for the owner to review before using
the conversion. `browserAccess`, `mcp`, `editorLinks` and `placeLinks` become the edge
section's, checked as the runtime's reader checks them. It refuses, with
`convert-invalid`, IDs that would share a source, editor links that are not
routing IDs, and links or counts the runtime would refuse, which the owner fixes
first.

## Configuration

With `--config <file>`, the runtime reads one configuration file before it
serves (Hub #919). It holds each module's own section, by module name, and the
edge's section (#835):

```json
{
  "schema": "runtime-config/1.0",
  "modules": {
    "sign": {
      "greeting": "hello",
      "signs": [{"id": "sign-1", "address": "192.0.2.10"}],
      "secrets": {"token": "/home/owner/.config/agent-device-hub/secrets/sign-token"}
    }
  },
  "edge": {
    "credentials": "/home/owner/.config/agent-device-hub/secrets/edge-credentials.json",
    "browserAccess": "trusted-loopback",
    "mcp": true,
    "editorLinks": {"sign-1": "http://127.0.0.1:9100/editor"},
    "placeLinks": {"kitchen": "http://127.0.0.1:9200/"}
  },
  "diagnostics": {
    "level": "info",
    "modules": {"sign": "debug"},
    "export": {"collector": "http://host.docker.internal:4318"}
  }
}
```

The optional `diagnostics` section (Hub #811) sets the log's floor. `level`,
one of `debug`, `info`, `warn` or `error`, is the floor of the runtime's own
records and of every module without an entry of its own; without it the
process's `--log-level` applies, `info` by default. `modules` gives one module
its own floor by name, so `"sign": "debug"` writes the sign module's DEBUG
records and no other module's. The file may name only modules this runtime
hosts; another name, another member, a level outside those four (`fatal`
included) or more than 32 entries refuses the file with `config-invalid`: a
malformed section before any state effect, since the runtime reads the file
before it prepares its state directory, and an unhosted name at startup, before
any module starts. On the container profiles a hosted module is the core
or a module with a section of its own. The floors filter log records only: the
same floor feeds every log sink the runtime writes to, so the journal and an
export agree, while spans are recorded whatever the floor, and the runtime's own
records about a module (`runtime.module.starting` at DEBUG, the bus's
`runtime.sync.restarted`) follow `level`, not the module's entry. Lowering a
floor affects the records written after the runtime reads the file; nothing
recovers a record an earlier floor kept out, and a record below the floor is not
counted as dropped.

`export.collector` (Hub #813) names the OpenTelemetry Collector the runtime's
records and spans also go to, beside the stderr journal: an exact owned origin,
`http://127.0.0.1:<port>`, `http://[::1]:<port>` or
`http://host.docker.internal:<port>`, the name Docker Desktop gives a container
for the Mac's own loopback, which is how the container profiles reach the
[Mac-local diagnostics stack](../../docs/bunny-container.md#diagnostics-stack)
without joining another network. Any other host, a DNS name, a path, a query,
user information or a missing port refuses the file with `config-invalid`. Without the member
nothing leaves the process. See [Logs](#logs) for what the export carries and
how its loss shows.

The `edge` section names the [credentials file](#credentials) by its absolute
path and keeps the old Hub's `browserAccess` (only `trusted-loopback`),
`editorLinks` (at most 16, by device routing ID) and `placeLinks` (at most 8,
with a port, never `bunny`): loopback `http` links without credentials, query
or fragment. `"launcher": false` turns the launcher's socket off, and
`"mcp": true` turns [MCP](#mcp) on. `--edge` needs the section; anything else in
it refuses the file with `config-invalid`.

The file follows the [state](#state) rules: an absolute path off `/mnt`, no
link anywhere along it, outside every Git checkout, and a regular file with one
link and no permissions for group or others, owned and readable by the
runtime's user, of at most 1 MiB. The runtime opens the file's last part without
following a link, then refuses it unless the file it opened, as `/proc/self/fd`
shows, is the one at the path, so a directory swapped for a link after the
checks is refused too; on Linux a `/proc/self/fd` it cannot read refuses the
file. Off Linux, where there is no procfs (the Mac coding worker, Hub #1355),
it checks the path again once the file is open, by its directory chain and the
opened file's device and inode, so a swap that lasts is refused while one made
and undone between the open and that check is not seen. The operator chooses
the paths of this file and the secret files; the runtime does not check the
modes of their directories. It has only
`schema`, `modules` and `edge`. Otherwise the runtime
refuses to start, before it serves, with one of these codes in `runtime.failed`:
`config-relative`, `config-mount`, `config-missing`, `config-link`,
`config-checkout`, `config-not-file`, `config-not-private` (a file the runtime's
user may not read, or one under a directory it may not search, included),
`config-too-large` or `config-invalid`. No refusal quotes the file.
[Fresh setup](SETUP.md) writes a new file from the owner's explicit choices,
without copying or converting old configuration. There is no reload: a change
takes effect when the runtime restarts.

Before it starts the modules, the runtime admits each one in list order with
the SDK's `checkConfiguration`, against its own section only. A section for a
module the runtime does not host is ignored. A module is refused, never
started, and shown in health as `refused` with a registry code and a fixed
detail, while the others start, when:
- it declares `configure` and the file has no section for it (`not-found`), or
  there is no file;
- its section is not a JSON object, or its `secrets` member does not map at most
  16 names to absolute paths (`invalid-request`);
- its `configure` refuses the section, with the refusal's code and detail, or
  throws (`internal`);
- it names a device that is not a routing ID, or one that a module before it
  already named (`invalid-request`);
- a secret file its section names is missing (`not-found`), is not private by
  the rules above, not readable by the runtime's user or under a directory it
  may not search (`forbidden`), or is larger than 64 KiB or not UTF-8 text
  (`invalid-request`).

The core (#831) declares no `configure`, so it needs no section. A malformed
`core` section refuses the core, and the runtime then ends as it does when the
core fails.

Its `runtime.module.refused` record carries `bunny.code` and the `manifest`
phase, and, for a `configure` that threw, the error's type. A module then gets
its configuration as `config`, reads only the secret files its section names
with `secrets.read(name)`, which checks the file again on every read, and keeps
its own files in `files()`. A module never sees another module's section or
secrets through its context; a module's own code is not sandboxed, as the
[module API](../../packages/sdk/README.md#secrets) explains, which also says
what each read refuses.

No secret reaches a log record, health or an error body. The runtime logs no
part of the file and no secret, and refusals carry fixed text. One registry of
the secrets modules read serves every writer in the process: the runtime's
writer drops, and counts in `runtime.stopped`, any record whose attribute holds
one, as text or as a number's digits. The process's `runtime.failed` record and
the runtime's records of a module's refusal, failure or stop problem leave such
an error attribute out instead, so the record is still written without it, and a
module's span leaves it out too, keeping the span for its children. Its tests and every disposable run
scan records, health, error bodies and proof for the synthetic token
`tok_SYNTHETIC919`.

## State

The state directory is created owner-only (mode 700) when it is missing. The
runtime refuses a relative path, a path under `/mnt`, a path inside a Git
checkout, a path with a link anywhere along it (including a dangling one), a
file, and a directory that others can open. It checks the whole path before it
creates anything, so a refused path creates nothing, and it never creates
through a link. Each module's SQLite file is `modules/<name>.sqlite` in it, mode
600, created when the module first calls `database()`. The runtime opens it
with the SDK's `openModuleDatabaseFile` (Hub #972), as the module test kit
does:
- In WAL mode at `synchronous = FULL`, so each commit syncs its log once and is
  durable when it returns. SQLite keeps the log in `<name>.sqlite-wal`, beside
  the file and with the same mode. `synchronous = NORMAL` would skip the sync,
  and a power loss or a stopped WSL VM could then undo a committed outcome or
  an accepted command's record, which ADR 0012 rules out.
- With exclusive locking, so the module keeps the file to itself while it runs
  and SQLite keeps the log's index in memory, with no `<name>.sqlite-shm`.
  Opening the database therefore needs no new space, and a start on a full disk
  opens it. Another connection to the file, such as a second runtime's or the
  `sqlite3` shell's, is refused with `SQLITE_BUSY` until the module stops. The
  runtime never opens an existing module file outside SQLite: closing such a
  descriptor would drop every POSIX lock the process holds on the file, this
  one included. It checks the file with `lstat` and creates a missing one with
  `O_EXCL`.
- A database first created on a full disk cannot take WAL mode, whose header it
  cannot write, and keeps SQLite's rollback journal at the same level until the
  module opens it again with room.

A clean stop checkpoints the log into the file and removes it. After a crash
the file alone may lack commits that are still in the log, so copy a stopped
store with its `-wal` file, or use SQLite's backup API; a copy of the file
alone can lose them. For a copy of the whole installation, use the
[stopped-instance backup](../../docs/bunny-container.md#back-up-a-stopped-instance)
in the container operator guide, or on a systemd installation the upgrade
procedure's [stopped-writer backup](UPGRADE.md#stop-back-up-select-and-verify);
both include each module's private folder. Beside the file, the module's
private folder `modules/<name>/` is created with mode 700 when the module first
calls `files()`; a `modules` directory or folder that is a link, belongs to
another user or that others can open is refused with
`module-folder-not-private`.

## Offline tools

Tools that change a module's files require the runtime to be stopped.
The migration utilities below remain available for a separately selected
import; the [fresh setup procedure](SETUP.md) uses empty state and runs none
of them. Their examples and synthetic scenarios describe the utilities, not
a required cutover step.

### The runtime's lease

`holdRuntimeLease(stateDir)` (`src/lease.ts`) takes the
[core's lease](#agent-session-core), the exclusive transaction on
`modules/core.sqlite-owner`, without waiting, and holds it until `release()`.
It refuses with `runtime-running` while a runtime, or another tool, holds it,
and with `lease-unavailable` when the lock file is not a regular file private
to the user. It creates `modules/` and the lock file, owner-only, when they are
missing, as the core does, and writes nothing to the lock file. A tool holds
the lease for as long as it runs: a runtime that starts meanwhile waits for it
until its core's three-second deadline, fails with `core-failed` and is
restarted by its service manager. The Pixoo library migration and the Nanoleaf
migration ([#933](https://github.com/jimmie-potts/agent-device-hub/issues/933))
take it.

### A fresh module

`freshModule(stateDir, name)` (`src/state.ts`) says whether a module has
nothing in the state directory yet: no `modules/<name>.sqlite`, log or journal,
and no folder or an empty one. It creates nothing. Like `openModuleFolder`, it
refuses with `module-folder-not-private` a `modules/` or module folder that is
a link, belongs to another user or that others may open. Both migrations call
it before they create anything and again under the lease, so each refuses such
a folder with exit 3 and nothing written
([#1003](https://github.com/jimmie-potts/agent-device-hub/issues/1003)).

### Pixoo library migration

The Pixoo library migration ([#931](https://github.com/jimmie-potts/agent-device-hub/issues/931))
carries the Pixoo service's library into the [Pixoo module's](../../modules/pixoo/README.md#library-migration)
store. Run it with Node 24 from the repository root, after `npm run build`:

```bash
node apps/runtime/dist/src/migrate-pixoo.js migrate --library <PIXOO_DATA_DIR>/library --state-dir <state dir> [--min-free-bytes <bytes>]
node apps/runtime/dist/src/migrate-pixoo.js verify --library <PIXOO_DATA_DIR>/library --state-dir <state dir>
```

Both paths are absolute. `--library` is the directory that holds the service's
`catalog.sqlite`, which the tool only reads; `--state-dir` is the runtime's
state directory. `migrate` writes the Pixoo module's `modules/pixoo.sqlite`
and `modules/pixoo/` there, through `openModuleDatabase` and
`openModuleFolder`. It runs the database's last checkpoint itself and closes
the database before it reports, so no log is left beside the file. `verify`
compares them with the library, as `migrate` left them, before the runtime's
first start: the start writes the module's own tables. Each holds the
library's owner lock and the runtime's lease while it runs. Each writes one
JSON line to stdout, `{"schema": "pixoo-migration/1.0", "operation",
"result", ...}`, with counts, codes and SHA-256 digests only: never a path, a
name or a file's content.

The line is the tool's own record, and its codes are the tool's own, outside
the 2.0 error registry, as the health document `runtime-health/1.0` is the
runtime's: no message crosses the bus while the runtime is stopped. A caller
that separately selects this utility reads the line and exit code. The fresh
setup in #935 does not invoke it or use its result as a cutover gate.

A refusal creates nothing: the tool checks the library, the state directory,
the module's files and the free space before it makes anything. Only then does
`migrate` create the state directory and the runtime's lease file,
`modules/core.sqlite-owner`, when they are missing, as the runtime would, and
check the module's files again under the lease. `verify` creates nothing.

`migrate` needs each file it copies and each folder it makes in whole blocks of
the file system, the source catalog's size twice (an upper bound on the
carried rows in the database and in its log), and the space it keeps free:
`--min-free-bytes`, 256 MiB by default.

A first SIGINT or SIGTERM stops the tool. Before it writes, it refuses with
`interrupted`. While it writes, it stops every copy, removes what it wrote and
fails with `interrupted`. While it verifies, it refuses. A second signal stops
it at once. A signal that arrives after the tool has written its line changes
nothing: the process exits with the code the line reports.

| Exit | `result` | Meaning |
| --- | --- | --- |
| 0 | `migrated`, `verified` | Done; `verified` has zero mismatches |
| 1 | `mismatch` | `verify` found mismatches: `mismatches` counts them by kind |
| 2 | `refused`, code `usage` | Malformed arguments |
| 3 | `refused` | Refused before writing anything; `code` and `message` say why |
| 4 | `failed` | `migrate` stopped after it began to write, once every copy had finished; `destination` is `removed` (the module's database, log, journal and folder are gone again) or `left` |

| Code | Exit | Refusal or failure |
| --- | --- | --- |
| `usage` | 2 | Malformed arguments |
| `runtime-running` | 3 | A runtime, or another tool, holds the state directory's lease |
| `lease-unavailable` | 3 | The lease's lock file is not a regular file private to the user |
| `disk-short` | 3, 4 | Less free space than the space it needs (3), or the file system or the database filled up while it wrote (4) |
| `destination-not-empty` | 3 | The module already has files. Migrate into a fresh state directory, or remove every path the tool creates: `modules/pixoo.sqlite`, `modules/pixoo.sqlite-wal`, `modules/pixoo.sqlite-shm`, `modules/pixoo.sqlite-journal` and `modules/pixoo/` |
| `destination-missing` | 3 | `verify` found no module database |
| `module-folder-not-private` | 3, 4 | `modules/` or `modules/pixoo/` is a link, belongs to another user or others may open it, as the runtime's [State](#state) rules refuse (3); or, only if the module's folders change under the tool while it holds the lease, `openModuleFolder` refuses them as it writes (4) |
| `state-dir-*` | 3 | The runtime's [State](#state) rules refuse the state directory |
| `source-missing` | 3 | The library path is missing, is not a folder, or holds no `catalog.sqlite` |
| `source-in-use` | 3 | The Pixoo service holds the library: stop it first |
| `source-not-clean` | 3 | The catalog's log or journal holds commits the file lacks, or the library has no `owner.sqlite`: start and stop the Pixoo service once, so it folds its log in and creates the file |
| `source-schema` | 3 | Not the installed release's schema version 3, or its tables differ from it |
| `source-corrupt` | 3, 4 | The catalog fails SQLite's checks or names a missing, linked or oversized file (3), or a copy does not match the hash its catalog gives (4) |
| `destination-not-clean` | 4 | The module's database kept a log or journal with content after the tool closed it |
| `interrupted` | 3, 4 | SIGINT or SIGTERM: before it wrote (3), or while it wrote (4) |
| `module-db-not-private` | 4 | Only if the module's files change under the tool while it holds the lease: the runtime's [State](#state) rules refuse the database it creates |
| `internal` | 3, 4 | Anything else |

A refusal and a failure name no path or value. The tool never retries; a
failed `migrate` is run again only into a fresh destination. A `migrate`
killed with SIGKILL, or by a power loss, leaves an incomplete destination:
`verify` counts its mismatches and `migrate` refuses it, and the operator
removes the paths `destination-not-empty` lists.

### Nanoleaf migration

The Nanoleaf migration ([#933](https://github.com/jimmie-potts/agent-device-hub/issues/933))
carries the Nanoleaf bridge's preferences into the
[Nanoleaf module's](../../modules/nanoleaf/README.md#migration) store and
folder. It also turns the bridge's registry into the module's section of the
[configuration file](#configuration), with each device's token in a secret
file. Run it with Node 24 from the repository root, after `npm run build`:

```bash
node apps/runtime/dist/src/migrate-nanoleaf.js migrate --source <bridge state dir> --state-dir <state dir> --secrets-dir <secrets dir> --section <section file>
node apps/runtime/dist/src/migrate-nanoleaf.js verify --source <bridge state dir> --state-dir <state dir> --secrets-dir <secrets dir> --section <section or configuration file>
```

Every path is absolute.

- `--source` is the bridge's private state directory, with its
  `status.sqlite`, `config.json`, `layout.json` and scene files. The tool only
  reads it, and holds a read lock on `status.sqlite` and on the bridge's
  worker, registry and layout locks while it runs, so no bridge process
  changes it meanwhile.
- `--state-dir` is the runtime's state directory, which `migrate` creates when
  it is missing. `migrate` writes the module's `modules/nanoleaf.sqlite` and
  `modules/nanoleaf/` there, through `openModuleDatabase` and
  `openModuleFolder`, and closes the database before it reports, which folds
  its log into the file.
- `--secrets-dir` is a private directory (mode 700, created when missing) where
  `migrate` writes each device's token, alone and without a line break, as
  `nanoleaf-<device>-token`, mode 600.
- `--section` is the private file where `migrate` writes the module's section,
  which names those files. A caller using this utility puts it under `modules.nanoleaf` in
  the configuration file. Its directory must be private too. `verify` also
  takes the configuration file itself and reads the section there.

`verify` compares the store, the folder, the section and every secret file
with the source. It reads each secret through the runtime's own secret reader.
Both operations hold the runtime's lease and write one JSON line to stdout,
`{"schema": "nanoleaf-migration/1.0", "operation", "result", ...}`, with counts,
codes and SHA-256 digests only: never a token, an address, a path, a name or a
file's content. Its fields:

- `counts`: what the source holds for the registered devices. `devices`;
  `projects`; `palette` (the colors chosen); `elements` (each element's project
  and halves); `mapSettings`; `pendingEdits`; `favorites`; `deviceState` (the
  carried `meta` values: each device's mode, its two revisions and its native
  overrides); `layouts` and `scenes` (files' entries); `qualifiedSources`;
  `codexMetadata` (0 or 1); `secrets`.
- `leftInBackup`: what stays only in the backup. `sessions`; `taskRows` (task
  details, activity, waits, receipts and the shared-input task tables);
  `reservations`; `comets`; `locates`; `displayCaches`; `controllerLedger`
  (every device's); `integrationRequests`; `legacyBackup` (1 when the
  shared-input row holds the legacy task backup); `bindings`; `otherMeta`
  (the `meta` values that start fresh: epochs, receipts, caches, holds,
  failures); `unregistered` (the rows, `meta` values, layout entries and scene
  files of devices the registry no longer names).
- `mismatches` (`verify`): `database` (the file is missing, not private,
  unclean, not the module's schema or fails SQLite's check); one count per
  carried kind, `projects` to `deviceState`, for each row missing, extra or
  different by its key; `startFresh` (a row in any table that is not carried, a
  `meta` value that is neither carried nor the schema's, or a `shared_input`
  row other than the fresh one); `layout` and `scenes`; `unexpected` (anything
  else in the module's folder, or a folder that is not private);
  `configuration` (each section member, and each device, that differs, and
  each device listed twice); `secrets` (a file the runtime's reader refuses,
  or whose own bytes are not the token alone); and `total`.
- `digest`: SHA-256 over the carried rows (`store`), the written files
  (`files`) and the section (`configuration`), with each secret named by its
  file's name, so two migrations of one source into other folders give the
  same line.

| Exit | `result` | Meaning |
| --- | --- | --- |
| 0 | `migrated`, `verified` | Done; `verified` has zero mismatches |
| 1 | `mismatch` | `verify` found mismatches: `mismatches` counts them by kind |
| 2 | `refused`, code `usage` | Malformed arguments |
| 3 | `refused` | Refused before writing any of the module's data, secrets or section; a refusal before the lease creates nothing. `code` and `message` say why |
| 4 | `failed` | `migrate` stopped after it began to write, on a failure or a signal; `destination` is `removed` (the module's database and folder and the files it wrote are gone again) or `left` |

A signal that arrives before the tool installs its handler, in its first few
hundred milliseconds and before it creates anything, ends the process by that
signal, with no line. A signal that arrives after the tool has written its
line changes nothing: the process exits with the code the line reports. Any
exit but 0 is a no-go.

| Code | Exit | Refusal or failure |
| --- | --- | --- |
| `usage` | 2 | Malformed arguments |
| `runtime-running` | 3 | A runtime, or another tool, holds the state directory's lease |
| `lease-unavailable` | 3 | The lease's lock file is not a regular file private to the user |
| `destination-not-empty` | 3 | Something the tool writes is already there: `modules/nanoleaf.sqlite` or its `-wal`, `-shm` or `-journal` file, or a non-empty `modules/nanoleaf/`, in the state directory; a `nanoleaf-<device>-token` file in the secrets directory; or the section file. Remove them, or migrate into fresh ones |
| `destination-missing` | 3 | `verify` found no module database |
| `paths-overlap` | 3 | The state directory, the secrets directory or the section's folder lies inside the source directory, or the source inside one of them |
| `secrets-dir-refused`, `section-dir-refused` | 3 | The secrets directory, or the section file's directory, is not private, or is inside a Git checkout, on `/mnt` or reached through a link |
| `state-dir-*` | 3 | The runtime's [State](#state) rules refuse the state directory |
| `module-folder-not-private` | 3, 4 | `modules/` or `modules/nanoleaf/` is a link, belongs to another user or others may open it, as the runtime's [State](#state) rules refuse (3); or, only if the module's folders change under the tool while it holds the lease, `openModuleFolder` refuses them as it writes (4) |
| `module-db-not-private` | 4 | Only if the module's files change under the tool while it holds the lease: the runtime's [State](#state) rules refuse the database it creates |
| `source-missing` | 3 | The source directory, its `status.sqlite` or its `config.json` is missing |
| `source-in-use` | 3 | A bridge worker, enrollment or another writer holds the source: stop the bridge's services and workers first |
| `source-not-clean` | 3 | `status.sqlite` has a journal to roll back: start and stop the bridge once, so it rolls it back |
| `source-schema` | 3 | `status.sqlite` is not model version 4 in rollback journal mode, or a table the migration reads has another column |
| `source-corrupt` | 3 | `status.sqlite` fails SQLite's check, or `config.json`, `layout.json`, a scene file or a lock file is damaged, too large, a link or not a regular file |
| `source-config` | 3 | The registry is malformed, a device has no private IPv4 address or no token the runtime can read back, or the module refuses the converted section |
| `source-device-id` | 3 | A registered device ID is not a routing ID, which the configuration requires |
| `source-not-configured` | 3 | The bridge never configured shared input, so no qualified source names the sessions the wall shows. On the bridge, run `nanoleaf shared-configure --config <file>` with a shared-input configuration that names the qualified sources (codex-nanoleaf's `docs/shared-input.md`), then migrate again. This utility requires a separately qualified source; the `linux-state-v4` fixture as it is gets this refusal. Fresh setup does not invoke the utility |
| `disk-short` | 3, 4 | The disk filled while `migrate` wrote, its final checkpoint included |
| `destination-not-clean` | 4 | A log or journal with content was left beside the module's database after `migrate` closed it |
| `interrupted` | 3, 4 | A first SIGINT or SIGTERM stopped the tool: before it wrote (exit 3), or once it had written (exit 4: the database with its log and journal, the folder, the secret files and the section removed, and the one `failed` line written). A second signal stops it at once |
| `internal` | 3, 4 | Anything else |

`migrate` checks its arguments, the three output paths, the destination with
its `modules/` and `modules/nanoleaf/` folders, and the source before it
creates anything, so every refusal but the lease's creates nothing. Then it
takes the lease, which creates the state directory, `modules/` and the lease's
empty lock file as a runtime's start does, and checks the destination and its
folders again under it. A failure after that leaves those and the secrets and
section folders, empty.

`migrate` checkpoints the module's log into the file before it closes it,
because the close's own checkpoint keeps the log on a full disk without an
error. Its writes run one after another, so none is still running when a
failure removes what was written. A refusal and a failure name no path or
value. The tool never retries; a failed or killed `migrate` is run again only
into fresh destinations. Run
`verify` before the runtime's first start: the module writes its own rows when
it starts, which `verify` would count.

## Failure isolation

A device's errors and timeouts are not module failures. Under policy A in
[ADR 0012](../../docs/decisions/0012-bunny-event-platform.md), a module opens
only local resources in `start`, reaches its device lazily and turns those
errors into outcomes and an `unavailable` device state. The
[module test kit](../../packages/sdk/README.md#module-test-kit) fails a module
whose start waits on a device that never answers, and the fixture sign shows
the pattern. A failed worker call is the module's to handle, too: it never
fails the module. An error that escapes a module stops only that module, and health
shows it `failed` until the runtime restarts; nothing restarts it
automatically. That covers:
- a start that throws, rejects or outlasts the start deadline (10 s);
- a subscription handler or responder that throws;
- a `scheduler.after` callback that throws or rejects;
- an uncaught error in a module's worker thread;
- an error that escapes to the process from the module's own async flow.

To stop a module, the runtime aborts its `signal`, cancels its timers and
closes its participant. That settles the module's own pending requests, closes
its sync copies and owners, and waits only for its own running handlers, so it
never waits on another module's handler. Then it calls `stop()`, terminates its
workers and closes its database. The close and `stop()` each have a 5 s
deadline; after the first, `stop()` runs even if a hung handler is still
running. A failed module stays stopped until the runtime restarts.

The whole stop runs in the module's own async flow, wherever the failure was
noticed. An error that the module's abort listeners or cleanup throw or reject
therefore stays with that module; it never fails the module that published the
message, nor the runtime's stop.

An error that escapes to the process from code outside every module is the
runtime's own failure: it writes a `runtime.failed` record and exits 1. So does
a failed start. A refusal the runtime makes itself names its reason in
`error.code`, so the journal says why a restart keeps failing:

| `error.code` | Refusal |
| --- | --- |
| `state-dir-relative` | The state directory is not an absolute path. |
| `state-dir-mount` | It is `/mnt` or under it. |
| `state-dir-checkout` | It is inside a Git checkout. |
| `state-dir-link` | A link, even a dangling one, is anywhere along it. |
| `state-dir-not-directory` | It, or a part of it, is a file. |
| `state-dir-not-private` | Others can open it. |
| `posix-host-required` | The host has no POSIX user IDs. |
| `module-db-not-private` | A module's SQLite file is a link, or not a private file with one link that the runtime's user owns. |
| `config-relative`, `config-mount`, `config-missing`, `config-link`, `config-checkout`, `config-not-file`, `config-not-private`, `config-too-large`, `config-invalid` | The configuration file; see [Configuration](#configuration). |
| `port-invalid` | The port is not an integer from 0 to 65535. |
| `edge-config-missing`, `edge-credentials-missing`, `edge-credentials-not-private`, `edge-credentials-invalid`, `edge-credential-source` | The edge's section and credentials file; see [Credentials](#credentials). |
| `launcher-path-too-long` | The launcher's socket path in the state directory is over 107 bytes; see [Callers](#callers). |
| `core-failed` | The [agent-session core](#agent-session-core) failed, such as on a store it cannot read or a lease another runtime holds. |

A Node error keeps its own code, such as `EADDRINUSE` for a health port in use.

## Event-loop lag check

A blocked event loop or memory exhaustion affects every module, so the process
cannot contain it. The service manager restarts the whole runtime instead. The
main thread counts a beat on a timer, and a watchdog worker thread checks the
count. A worker keeps running while the main thread is stuck, which a timer on
the main thread cannot do. When the beats stop for the lag limit, the worker
writes a `runtime.stuck` record to stderr and kills the process with SIGKILL.
Exiting suits systemd better than refusing health, because systemd does not
poll HTTP. The unit needs `Restart=on-failure`, which restarts after a failure
exit and after an unclean signal such as SIGKILL.

Time in which the watchdog itself did not run, because its wait overran, is
not counted. That covers a pause of the whole process, such as SIGSTOP or a VM
paused while its host sleeps: the main thread could not beat either. A stuck
main thread is still caught once the watchdog has been awake for the limit. A
watchdog thread that ends without being asked logs `runtime.watchdog.stopped`,
and health shows `lagCheck.status` `stopped` and `degraded`.

The worker costs about 14 MiB of resident memory: the runtime's VmRSS with and
without it, from `scripts/measure-memory.mjs`, measured before the core shipped.

## Logs

Each record is one JSON line on stderr and a
[diagnostic-contract](../../docs/observability-contract.md#the-runtimes-records-profile-12)
record of profile 1.12, built by the contract's `createRecord`: `schema_version`,
`timestamp`, the severity pair, a registered `event_name` with its static
`body`, the resource, the scope and its version (`1.0.0`), and registered
`attributes` with `bunny.provenance` `source`, plus `trace_id`, `span_id` and
`trace_flags` when the record has a trace. The resource is service `runtime`
in namespace `bunny`, `service.version` (the package's version), a
`service.instance.id` that each process draws once and shares with its
watchdog thread, and `deployment.environment.name` from `--environment`.
Beside the stdout ready line, which keeps its own contract, the process writes a
`runtime.ready` record. `runtime.started` and `runtime.edge.serving` carry the
listener's port (`server.port`), never its URL, and `runtime.stopped` counts the
records the writer dropped (`bunny.telemetry.dropped_count`) and the sink lost
(`bunny.telemetry.failure_count`), with the spans lost and, with a Collector,
the records and spans the export lost.

With the configuration file's `diagnostics.export.collector`
([Configuration](#configuration), Hub #813), each record the writer lets through
goes to the journal first and then to the observability host adapter's bounded
OTLP log queue, the same adapter that records the spans, so each signal has one
ingestion path and the floors apply once; the journal is never scraped into the
same backend. The export is never acknowledged to the work that wrote the
record: a Collector that refuses, stalls or is absent changes no result, reply
or retry, and the queue drops what the Collector will not take within a second
and counts it. Once a minute, while that loss grows, the runtime writes one
`telemetry.dropped` record at WARN with the adapter's totals so far
(`bunny.telemetry.dropped_count`, `bunny.telemetry.failure_count`), and no more
than one a minute, so an outage cannot flood the journal; the summary itself
goes to the export, so while the Collector is down each minute's summary is
the next minute's growth and the journal keeps one WARN a minute for as long
as the outage lasts, and stops once the Collector takes records again. The
exported records are the journal's copy: the adapter attaches none of them to
a span, so a span keeps the attributes its owner gave it. `runtime.stopped`
carries the totals, written after the final flush so they are complete: it is
the journal's last word, and the export ends before it.

The log keeps INFO and above by default. The configuration file's
[`diagnostics` section](#configuration) moves that floor and gives one module
its own, so a module's DEBUG records can be read without widening the others
(Hub #811). The runtime's own records have scope `bunny.runtime`. A module's records have
the one scope `bunny.module` and the attribute `bunny.module`, which names the
module and which the module's own fields cannot replace. A module may log only
the events the catalog registers for modules, with registered attributes: the
runtime drops a record with another event or a value outside its registered
type, and leaves out fields the catalog does not register. The
[module test kit](../../packages/sdk/README.md#module-test-kit) fails a module
that logs either, and a new event goes through a catalog change. A dropped
record is counted, never truncated.

A failure record names the error's type (`error.type`) and, when it is an
identifier, its code (`error.code`). A record of a decision or a refusal carries
only these. A fault record (`runtime.module.failed`, `runtime.module.refused`
with an error, `runtime.handler.failed`, `runtime.module.stop-failed`,
`runtime.module.error-after-stop` and `runtime.failed`) also carries the
exception's filtered, bounded message and stack as the contract's
[profile 1.7](../../docs/observability-contract.md#private-exception-context-profile-17)
admits them (Hub #777): `exception.message`, `exception.stacktrace`,
`bunny.exception.redacted_count` and `bunny.exception.truncated`. The SDK's
`exceptionFields` reads only the error's own message and V8's own stack and
replaces registered module secrets, credential-like segments and payload-like
segments before the record is built; `faultFields` in `src/log.ts` adds the
error's type and code. The text stays on the private diagnostic path, the
journal and the export; an error body, health or history never carries it. A module's
refusal or failure carries its 2.0 registry code in `bunny.code` and where it
arose in `bunny.phase`: `manifest`, `start`, `handler`, `timer`, `worker` or
`async` (its own async flow). A problem in its stop carries `bunny.phase` and no
code: `handlers` (its participant's close) or `stop`, or, for an error after it
stopped, where that error arose. A refusal of a malformed name leaves the name
out.

A sink that fails never changes what the runtime does: a sink that throws loses
the record, and a closed stderr, which reports EPIPE, is ignored. The watchdog
thread writes its `runtime.stuck` record with the runtime's resource, and still
kills the process when stderr is closed.

A subscription whose full queue drops deliveries gets one
`runtime.delivery.dropped` warning at once. While drops go on, one more
warning a minute carries their count, so a storm cannot flood the journal. A
minute without drops ends that, and the next drop is logged at once again.

## Decision records and spans

The bus records each decision once, where it is made (ADR 0012's
"Observability", #949). The runtime connects the SDK's `onDiagnostic` on its
bus and its edge to its log, as records under `bunny.runtime` at the level the
SDK set:

| Record | Level | When |
| --- | --- | --- |
| `runtime.command.admitted` | INFO | The bus put a command in its owner's queue. |
| `runtime.command.refused` | WARN, its code's level | No responder, a full queue, an expiry in the queue or a closed responder. |
| `runtime.command.cancelled` | INFO | Its requester closed or stopped waiting before a handler started it. |
| `runtime.command.replied` | INFO; its code's level for a typed refusal, so ERROR for `internal` | The owner replied, `accepted` or with its typed refusal. |
| `runtime.command.uncertain` | WARN | A handler had it and the request ended `uncertain-result`. |
| `runtime.sync.served`, `runtime.sync.refused` | INFO; its code's level for a refusal | A sync request's answer. |
| `runtime.sync.restarted` | DEBUG | An overflow restarted a copy's sync. |

A command's records carry its requester (`bunny.participant`), its routing key
(`bunny.routing.key`), its request and message IDs, the outcome, any registry
code with its reason, and the command's own trace, from a module or a remote
part alike. A request ID that `bunny.request.id`'s 1.x pattern refuses is left
out of a record or span, which keeps the rest. A module's records come from its
own code and SDK helpers under `bunny.module`: its outbox's `outcome.published`
and `outbox.deferred`, and `device.unavailable` and `device.available` from
`DeviceAvailability`, which logs one degradation and one recovery for a polled
device that stays offline.

The runtime records spans through the observability package's
`createHostDiagnostics`, with tracing on, 100% head sampling that honors a
parent's sampled flag, the adapter's bounded local span sink and, only with a
configured Collector, its OTLP export; it installs no process context manager. The bus records each command's
`bunny.command.request`, `.queue` and `.execute` spans under `bunny.runtime`, and
`trace.start` records a module's own spans under `bunny.module` with its name.
Each finished span goes to `RuntimeOptions.spans` as one projected OTLP JSON
document; without that option the runtime keeps the latest 1,024 for
`runtime.spans()`, which returns them oldest first with the count of older
spans it evicted, so a span missing from memory was evicted only while that
count is above zero. With the configuration file's
`diagnostics.export.collector` the same adapter also sends each span to that
Collector after the local sink, through its bounded queue, beside the records
([Logs](#logs), Hub #813). `runtime.stopped` counts spans lost as invalid,
dropped, unfinished at shutdown or failed in the sink or the export, with the
records. If the adapter cannot start, the runtime runs without recorded spans
and logs one `runtime.tracing.failed` record at ERROR with `error.type`.

### The span file

With `--record-spans`, or `spans: 'state-file'` in `RuntimeOptions`, each finished
span goes to a file pair in the state directory instead of memory, so a process
outside the runtime can read the spans, and a crash keeps those it had finished
(#950; a disposable run's supervisor reads them for its
[follow query](verify/README.md#follow-one-request)).

- `spans.ndjson` is the segment being written and `spans.previous.ndjson` the one
  before it. Each segment holds at most 512 spans or 2 MiB, so the pair holds the
  latest spans, up to 1,024 (at least 512 unless spans are large, since each segment also rotates at 2 MiB),
  within the contract's 4 MiB queue bound. The next
  segment replaces the segment before it.
- A segment starts with one header line, `{"schema":"runtime-spans/1.0","evicted":N}`,
  that counts the spans let go before it. A reader can tell a span that was let go
  from one that never arrived, as `runtime.spans()` does for memory. A runtime
  that restarts on the same state directory continues the same files. If a kill
  came between starting a segment and writing its header, so that the current
  segment is missing or empty beside a previous one, the next header says
  `"evicted":null`: the count is unknown, never 0, and it stays unknown for the
  files' life.
- Both files are owner-only (mode 600), opened without following a link, and must
  be regular files with one link; any other file, the previous segment included, is
  refused with `span-file-not-private`, and the runtime does not start.
- A span that cannot start a segment, because the rename or the open fails, is lost
  and counted. The next span tries again, so recording resumes once the cause has
  gone.
- A span the file cannot take, because it is closed or the disk refuses it, is
  lost and counted in `runtime.stopped` like any other span the sink fails to
  take. A reader returns each complete line that is a span and counts a complete
  line that is not. A last line with no newline is a write in flight, or one that a
  kill cut short; it is never returned, a runtime that continues the file ends it
  first, and the reader then counts it as not a span.

## Memory

`node apps/runtime/scripts/measure-memory.mjs` measures the shipped runtime with
no configuration file, so the core alone, with each device module refused, for [#123](https://github.com/jimmie-potts/agent-device-hub/issues/123): three
runs, sampled at 5, 15, 30 and 60 s after the ready line. Add
`--variant no-lag-check` to measure it without the watchdog thread, or
`--variant simulated` to measure it with every shipped module running on its
simulated devices, configured with its factory's simulated section. It needs a
build and a TMPDIR outside every Git checkout.

`node apps/runtime/scripts/measure-edge-memory.mjs` measures the edge under a
stalled reader (#835): the shipped core and its gateway, a reader that
subscribes to large state messages and stops reading, and a module that
publishes 2,000 messages of 64 KiB with distinct content. It collects garbage
before each sample and reads the runtime's memory before the messages, while
the reader is stalled, and once the 30 s stall limit has ended the stream.
`--messages`, `--kib`, `--stall-s` and `--runs` change it.

## Commits

`node apps/runtime/scripts/measure-commits.mjs` measures the SQLite commits the
runtime makes on its event loop, for [#123](https://github.com/jimmie-potts/agent-device-hub/issues/123)
and [#972](https://github.com/jimmie-potts/agent-device-hub/issues/972): the
commits per observation or command, the time the loop spends in SQLite and the
event-loop delay. Its `intake` scenario runs the core alone and publishes hooks'
lifecycle observations at 20 a second for 30 s; `lifx` sends 20 power-set
commands to the LIFX module on simulated bulbs, each waiting for its outcome;
and `outbox` runs the SDK's outbox alone, as a module that stores a pending
state and then a state, an outcome and a pending count, with a stand-in core
acknowledging each outcome. `--scenario`, `--seconds`, `--rate`, `--commands`
and `--runs` change them; by default each scenario runs three times. The probe
wraps `node:sqlite` in its own process. It counts as a commit a `COMMIT`, or a
write outside a transaction that changed a row, on a module database, and as a
synced commit one that waits for the disk, a commit that ran a WAL checkpoint
included. It reports commit times for synced and unsynced commits apart, and
checkpoints with their own count and times. The blocked time is the time spent
in SQLite calls only: serializing or cloning a payload outside SQLite is not in
it. The event-loop delay window opens once the delay monitor's timer has run.
The delay's percentiles are meaningful for `intake`, whose load is paced by
timers; the other two run each command as one chain of promises, so a stall
shows only in their maximum. It needs a build and a TMPDIR outside every Git
checkout.

## Fixture modules

A module is created by a factory that takes its device transport,
`create<Name>Module({transport})`, so a test or a disposable run passes a
simulated device and no hardware is touched (#846). The fixture modules show
the convention. There is no manifest slot or registry for transports, because
ADR 0012 rules out a plug-in framework.

`tests/fixtures/lamp.ts` holds the lamp, the stand-in device module that later
stories build on. `createLampModule({transport})` takes a `LampTransport`.
`SimulatedLamps` is the simulated one: it keeps its state across runtime
restarts, as a real lamp would, and a test can hold its switches or make the
next one fail. The lamp passes the
[module test kit](../../packages/sdk/README.md#module-test-kit):
- it serves its lamps (family `lamp`) through sync, and their `device/2.0`
  records, which say only that each is a lamp, as every device module serves
  `device` for its own devices (#918, #967);
- it copies the core's `mode` and `session`, keeps the lamps off in quiet mode,
  and shows on its indicator whether a session waits for a person;
- it switches a lamp on `bunny.cmd.lamp-switch.<id>`, its family named as ADR
  0012 names commands, so the core's action route reaches it, refusing an
  unknown lamp with `not-found`;
- it accepts a command whose `requestId` it already handled from the same
  source, a duplicate, and changes nothing;
- it switches the device in a `bunny.device.call` span, the command's child,
  and gives the device no trace context;
- it reports each switch through its [outbox](../../packages/sdk/README.md#outbox),
  which records the outcome's publication and forgets the outcome once the core
  acknowledges it: the lamp's new state, the `org.bunny.lamp.switched`
  occurrence and the outcome. When the lamp cannot be reached, the outcome is
  `failed`, with evidence `none` and the `unavailable` error.

`lampSchemas` holds its payload schemas, and `lampSpec()` its kit description.
`tests/fixtures/chime.ts` holds a consume-only module,
`createChimeModule({transport})` with `SimulatedChime`. It follows the core's
sessions and rings once for each approval prompt. It records what it rang in
its own SQLite file, so a restart with the prompt still waiting does not ring
again. It passes the kit as a module that only copies.

`tests/fixtures/sign.ts` holds the sign, the configured stand-in for a device
module with settings, a secret and private files (#919).
`createSignModule({transport})` takes a `SignTransport`; `SimulatedSigns` starts
offline, never answering, and accepts only the synthetic token. Its
`configureSign` takes a greeting, the signs' IDs and addresses, and its token's
file as `secrets.token`. Its start reads the token, keeps its layout in its
private folder, serves its signs (family `sign`) and their `device/2.0` records,
and returns without reaching a sign. It then reaches each sign on the runtime's
scheduler with a 1 s deadline, to show the greeting it rendered with a worker
call: a sign that does not answer is `unavailable` and is tried again with
capped backoff, and one that shows the greeting is `available`. It publishes
each change of a sign's availability as the sign's state and its device record.
A render that fails, past its deadline included, is no evidence about the sign:
its availability stays as it was, the failure is logged against the sign with
the call's code, and the attempt is tried again. It logs each change and each
run of failed renders once, not each attempt. `signSpec()` runs it through the
kit, policy A's check included.
Under module API 1.2 (#835) it contributes the page `preview`, which shows its
signs and refers to its preview, `content/preview.png`, by reference; that
content, a 1-pixel PNG; the read tool `status`, each sign's availability; and its
settings, the greeting and the signs that `configureSign` accepted, never the
token.

`tests/fixtures/core.ts` hosts the real core with its mode owner, tracker, inbox,
history and outcome acknowledgment. It adds only the catalog's panel consumer
and the optional publication hook. Core changes commit in its store and go out
through its outbox. The lamp fixture accepts unanswered synthetic mode commands
at `fixture-hub`, separately from the real owner's `hub` target.

`tests/fixtures/gadget.ts` holds a scripted device module for the tracker's
tests: it answers `gadget-set` as each test scripts the command, holds it, or
reports more outcomes later, through its own outbox.

A process test kills the runtime between the lamp's commit and its publish,
then restarts it twice. At the first restart the lamp sends its state,
occurrence and outcome, the core takes the outcome once and acknowledges it,
and the lamp forgets it. The second restart sends nothing, and nothing ever
sends the command again.

## Scenario catalog

`tests/scenarios/catalog.ts` is the runtime's one scenario catalog (#846). Each
scenario says what a person or a device should see, as a seed and named steps.
The seed names the modules to start and the families the reader copies, one copy
per owner. A copy of a family that several modules serve, such as `device`,
names its owner, `{owner: 'bunny/modules/lamp', families: ['device']}`, and
`reader.states(family, owner)` reads that owner's copy alone (#967). A step acts
through the harness, expects an observation within a time bound, or expects one
to hold. A failed step names what it observed and stops the scenario. Each run
type has one execution adapter that runs the same definitions unchanged:
`tests/scenarios/memory.ts`, the in-memory harness (tier 1, in CI), and the
[disposable runs](verify/README.md) of #920 (tier 2), whose run adapter is
`verify/adapter.ts`. The catalog holds the core's and the fixture modules'
scenarios, and collects each registered module's from its own file under
`tests/scenarios/modules/`, after the core's, in file-name order (#999).
The dashboard's two core scenarios live in `tests/scenarios/dashboard.ts`,
with their own fixture identities and unread-policy assertions (#922).
The core operation-record scenario lives in `tests/scenarios/operations.ts`.

The in-memory harness hosts the seed's modules in the runtime's module host,
each built with its simulated transport, a registered module through its
registration's `simulation`, on a manual clock and scheduler. That clock stands
still while a module's worker call runs, for at most 10 real seconds, because
the worker runs in real time against a deadline on the clock (#1442). Each
virtual step also pauses for 1 ms of real time, but only while other real work
is in flight in the process, such as image encoding, a file write or a media
child process, which the harness sees through Node's async hooks (#1685). Each scenario runs twice. Its parts (a hook, an operator, a panel
and a reader) first join the host's bus, then reach it through the runtime's
[gateway](#gateway) on 127.0.0.1, each with a run-generated client credential
whose grant the catalog's `GRANTS` sets: the hook may only publish lifecycle
observations, the reader may only read, and the operator and the panel read,
request the core's operator commands and send device commands through the
core's dispatcher. Each harness also grants the agent hooks' converted
producer credential (`PRODUCER`, with `ingest`) and writes its unchanged 1.x
producer file, naming the gateway's port, for the [hook script](#agent-hooks),
which the harness's `hook` runs as a client's hook command does, if asked while
the runtime is stopped (#926). The gateway's HTTP routes serve both runs, through the
harness's `gateway` call, as a part, a browser signed in by a trusted loopback
page, a stranger with a made-up token or a caller with none, and its `dispatch`
call sends an action on the action route (#782). A crash between the lamp's commit
and its publish abandons the runtime and starts a new one on the same state
directory behind the same port, as the service manager would restart it.
Simulated devices keep their state across the crash. The harness can also lose
the core's next acknowledgment to the lamp on its way, so the lamp reports that
outcome again at its next start.

The catalog holds:
- an approval prompt reaching every module;
- a command with a tracked outcome, sent through the core's dispatcher, and a
  failed one in the inbox;
- a module failing while the others continue;
- a part reconnecting and syncing, with nothing replayed;
- the runtime starting with zero modules;
- the agent-session core alone: sessions from hook observations, an approval
  prompt raised and cleared, a finished turn kept on its session record with no
  inbox item, a notice acknowledged by a consumer for itself only, a runtime
  end, and a restart that leaves the sessions uncertain until fresh evidence;
- the early end-to-end path: a hook observation, the committed session, the
  simulated device's update, a tracked action, its outcome, history and inbox
  rows, then sync and read. It adds the same action sent again, which the core
  answers itself without sending it, a failed command whose inbox row the
  reader reads, the deadline answers with a late outcome that completes an
  uncertain record, a disconnect, a crash-restart and a lost acknowledgment,
  which the core takes as a duplicate and acknowledges again;
- a configured module, the sign, starting while its sign is offline, reporting
  it unavailable and showing its greeting once it is online;
- a module whose configuration is invalid refused while the core runs on;
- the [playback module](../../modules/playback/README.md) (#929) following the
  speaker the phone plays to: the HT-A9 alone, then the Move; a pause that
  reaches the presented speaker only; a Move that goes silent mid-song, so the
  record turns stale with its song kept and a command is refused `unavailable`,
  with one degradation and one recovery logged; and a command the Move never
  answers, `uncertain` in history and the inbox and never sent again. A part
  whose grant may only read may not command them, and neither may the
  operator directly: every command goes through the dispatcher. Time
  is real in a disposable run, so the step to `unavailable` at 30 s is left to
  the module's own tests;
- `speaker-artwork`: the playback owner shares a synthetic Sony PNG through its real decoder worker and SDK state, retains the generation through pause and staleness, and clears it on an identical-title Sonos handoff. Acquisition is fixture-only in every simulation factory; installed and visible-device acceptance remain separate;
- the LIFX module (#928) with a simulated pendant and Beam: the pendant follows the
  core's sessions in Work, painting once per change, a restart writes nothing to
  it, Free never paints it, a color command reaches it, and once it is switched
  off at the wall it shows unavailable and a command to it ends uncertain in the
  inbox; the Beam has no controls and gets no packet, and no address leaves the
  module. A part whose grant may only read may not command them, nor the
  operator directly, and every reader reads both bulbs;
- the [Tidbyt module](../../modules/tidbyt/README.md) (#930) on a simulated
  cloud: an idle start writes nothing; the status tile follows the core's
  sessions, and a burst of changes inside the 15-second gate makes one later
  push of the latest state; the now-playing tile follows the playback module's
  record through play and pause, behind its own gate, and leaves the rotation
  when the music stops; a restart while the song's card has stood past its gate,
  with the Move answering 400 ms late, neither removes nor pushes the card, and
  the waiting session's status row stays undimmed, since a restart makes only
  running work unconfirmed (#1865); the reader holds the Tidbyt's
  device record with no control; and neither the API key nor the cloud device
  appears anywhere. The simulated cloud shows each tile as text rows, and the
  scenario compares them with the frames the reader's own copies call for;
- the gateway (#835): a part reads sessions on `/api/v2`, through the snapshot
  read API and through the `core_sessions` MCP tool, and every refusal is a
  registry code: a malformed or unknown family, a made-up or missing token, a
  credential or browser session used from another site, a hook reading, and a
  route of the old Hub, logged with its route;
- a token outside its grant refused (a hook's command, a reader's, and the
  operator's lamp command, which goes through the dispatcher), a recovery whose
  subject names another session than its key refused as `invalid-message`, a
  hook's message of another family on a lifecycle key refused and heard by
  nobody, and a notice acknowledgment a raw HTTP client sends again refused as
  `duplicate-conflict`, with the core running it once;
- an operator recovering an approval that a restart left uncertain, through
  `POST /api/v2/commands/approval-recover`, after a stale revision is refused;
- a module's page, the preview it loads by reference, its settings and its MCP
  tool served from its manifest, with the page refused without a session and
  the settings refused to the hook, which may not read;
- the Pixoo (#843), with its simulated Pixoo and the playback module (#929),
  whose record Now Playing follows, so none of the Pixoo's syncs is refused:
  - Monitor following the core's sessions (`pixoo-monitor`);
  - declared React pages, passive bounded catalog/preview/settings reads, a
    tracked playlist edit and read-only refusal (`pixoo-pages`);
  - a media command accepted, then completed once the media reached the device
    (`pixoo-media`);
  - a Now Playing card from the playback module's presented speaker, popping up
    over Monitor without dimming, then holding a whole takeover of Media for
    more than 30 s while the song plays on unchanged (`pixoo-now-playing`);
  - a start while the device is offline, with one degradation and one recovery
    (`pixoo-offline`);
- the Nanoleaf wall (#844): the core and the Nanoleaf module with a simulated
  Lines controller, read by owner, `device` alone included, following an agent
  session onto a Line and its finished turn,
  taking Work, Quiet and Free with tracked outcomes, refusing an unsupported moment and an
  animation outside Free, showing the power the wall reports, and showing the
  wall unavailable while it does not answer, logged once each way. Quiet sent
  meanwhile succeeds as observed, since a mode is the module's own state, and holds
  nothing, so once the wall answers it shows Quiet and a second session takes a
  Line; a write whose answer is lost is uncertain and shows the wall held and
  degraded, its `device/2.1` record's `held` naming that write (#975), until the
  next mode command;
- agent hooks through the 2.0 hook script (#926) with an unchanged 1.x producer
  file. A question is answered and a parallel tool finishes while a permission
  stays pending. Stop clears the permission and finishes the turn. The producer's credential cannot command
  or read. A hook sent while the runtime is stopped exits quietly within its
  budget and its observation is lost. The next hook reaches the restarted runtime.
- the [Codex Desktop module](../../modules/codex-desktop/README.md) (#926) with a
  simulated marker: a top-level Desktop session reads unread while Desktop lists
  it and read once it does not, a subagent gets no read evidence, an unusable
  marker gives none, and a Codex home that stalls makes the marker unavailable,
  logged once, while the core takes observations, until it answers again;
- the dashboard (#922): a browser signed in by a trusted loopback page loads its
  page and reads the core's sessions, which appear as the hook observes them,
  with an approval prompt raised and cleared (`dashboard-sessions`), and a
  finished turn that the dashboard shows unread under its own policy,
  until a new turn, positive read evidence or any consumer acknowledgment in
  the record clears it, never on a
  timer and never as an inbox item, and that leaves with its session
  (`dashboard-finished-turn`);
- the core's `operation` records (#922): a lamp switch the lamp holds stays
  `sent`, completes with the lamp's observation once released, a failed one
  says nothing reached the lamp, and the reader's copy holds each latest record
  (`operation-records`).

The gateway's scenarios scan every log record, message, health entry and
answer for the parts' synthetic token prefix, `tok_SYNTHETIC835`.

A seed's `config` gives configured modules their sections. Each harness writes
them into a private synthetic configuration file with a token
file per module that holds the synthetic token, and the edge's section with the
parts' credentials, and starts the runtime with it.
Both configured scenarios check that the token appears in no log record,
message, health entry or reader copy.

The deadline answers of an action, on both transports, since the core's
dispatcher sends every device command with the device kind's 5 s reply deadline:

| Case | Answer |
| --- | --- |
| A command its handler holds at the deadline | `uncertain-result`, and the tracker records it `uncertain` until its late outcome completes it |
| A command still queued at the deadline | `expired`, and the tracker records it failed |
| An action whose HTTP call is in flight when the runtime crashes | `lost`, the harness's label for a call that lost its connection; the tracker knows its fate |

Rows 1 and 2 follow the SDK's "Request and respond with expiry" requirement,
which the [remote transport](../../packages/sdk/README.md#remote-transport)
keeps. A requester that closes while its command is queued is the SDK's case:
its "One conformance suite for every transport" requirement fixes it per
transport, `cancelled` in process and `uncertain-result` remotely. The catalog
no longer plays it, since a part's action goes through the dispatcher, which a
caller that goes away does not cancel.

The scenarios assert the runtime's records on both transports: each deadline
answer's admission and ending at its level, the refusal of a command with no
responder, and each outcome's publication recorded once across the crash, the
lost acknowledgment and the restarts. The in-memory harness also records the
bus's and the modules' spans, and its tests check that the end-to-end path has
no lost parent and that work published after a restart links to its stored
context.

The harness never listens on an installed service's port (8765, 8787, 8788,
8791 or 41231). It keeps its state in a private directory under the system
temporary directory, which must be outside every Git checkout, and removes it
afterwards. Its tokens appear in no log record or message. It checks every
message it sees against profile 2.0.

## Checks

See [Runtime checks](../../docs/development.md#runtime-checks).

### Cutover preparation

Use [Set up a fresh runtime](SETUP.md) for the selected procedure: empty state,
manual configuration, a single-writer switch and a manual return to the old
installation. No transfer, migration or new installer adapter is required.

The internal model in `src/install/planner.ts` remains an unused pure planner
for the earlier migration proposal. It reads no installed state and performs
no operation. Its preparation digest grants no execution authority. Its
converter, receipt and capacity requirements do not apply to fresh setup.

After the root build, run the pure tests directly:

```sh
node --test apps/runtime/dist/tests/cutover-plan.test.js
```

Use the repository's Node and temporary-directory setup. The test creates no
runtime, listener or service and uses only synthetic facts. It is also included
in the Runtime unit tests CI job's `test:runtime:built` file discovery. The complete
runtime suite includes process tests and requires its own isolated execution.

## Shared inbox and retained history

The core derives `inbox-item/2.1` from failed (expired included), uncertain and
conflicting operations in its tracker transaction. Late definitive evidence
updates an open item; handling alone deletes it. Conflict opens or reopens one
item above the prior removal revision. Other late outcomes after handling and
refused reused message identities open none. Finished turns remain session
notices. Gateway-only session-label-set and notice-clear metadata operations keep
tracker/history evidence and never enter this device-operation inbox. Items and handling actors survive restart; display `dismissedBy` and
device holds stay separate.

Results whose only possible handling is Dismiss open no item (#1657, owner
decisions of 2026-11-10). A rejected reply opens none while no later outcome
contradicts it and Send again by the dashboard would be refused for it: scheduled art moments, core-dispatched Music
lighting work, companion speech, MicroDuck commands, omitted payloads and a Hub
mode change refused `revision-conflict` for its saved expected revision. An
uncertain companion speech line opens none either. `resendRefusal` in
`src/core/inbox.ts` holds the rule, and both Send again and the open rule read
it. These results keep their code and detail in the tracker row and history.
Every other failed, uncertain or conflicting result opens an item. That
includes uncertain writes that may set a hold, failures after acceptance,
expired commands and refusals the dashboard can send again. Items still have no
time limit, and a later success clears nothing.

The core emits one `history.entity.noisy` warning when a writer, family
and entity commits its 121st `change` row in a UTC clock hour. The threshold
of 120 comes from the history replay in [#1778](https://github.com/jimmie-potts/agent-device-hub/issues/1778).
Initial, gap and span-closing change rows count. Separate removals,
outcomes, operations and occurrences are outside this count. Music capture
features, for example, are expected occurrences with 100 ms windows.
The alarm leaves all history rows in place.

The two in-memory buckets cover the latest observed hour and its predecessor.
An older backward clock step starts a fresh window at the corrected hour.
A discarded hour can warn again after another 121 counted rows if revisited.
Restart begins with empty counts. The warning identifies an entity by its
approved neutral machine ID. Records without an approved ID remain in history.
See the [private Grafana query](../../docs/bunny-container.md#hourly-history-warnings)
for received warnings.

Both `GET /api/v2/history` and the MCP tool `core_history` return the latest
**200 matching rows** by default. Set `limit` to an integer from 1 to 500
to change the page size. Readers with read scope can retrieve the whole
history. Reads send no commands and leave the inbox unchanged.

The optional `fromAtMs` and `toAtMs` bounds are inclusive. They combine
with `kind`, `source`, qualified `session` and `beforeSeq`. The server picks
the latest matches by commit sequence and returns them oldest first.
To read older rows, keep the filters and set `beforeSeq` to the **first**
row's `seq`. That positive safe integer is exclusive. Stop on a short or
empty page. Later commits cannot enter an older page. A timestamp alone
cannot identify a page because several records can share a time and the
clock can move backward. Unknown, repeated or invalid fields are refused.

For example, if the oldest result of `GET /api/v2/history?kind=outcome`
has sequence 4001, request `GET /api/v2/history?kind=outcome&beforeSeq=4001`
or call `core_history` with `{"kind":"outcome","beforeSeq":4001}`.
Clients that used to omit the limit for a complete result must now page.

Prepare retained history [while the writer is stopped](UPGRADE.md#history-read-indexes)
before upgrading. This applies to the CLI, embedded runtime and simulation
when they reuse an existing state directory. The Mac operator prepares
the stopped store during a forward batch. A new store initializes its
own empty indexes. A reader cannot prepare an old store.

The core uses [history indexes](UPGRADE.md#history-read-indexes) and
yields between batches of up to 1,024 candidate keys. An interrupted
search or one still scanning after its four-second budget returns
`unavailable` without a partial result. The row limit does not bound
the size in bytes. `core_inbox` still returns the whole inbox. Until the
store opens successfully, these reads return `unavailable`. Only an open
store can report an empty inbox or history page. Notice acknowledgments,
Dismiss and Send again also refuse with `unavailable` during this period.
The core does not replay those requests after recovery.

The answer is `{schema: 'history/2.0', rows}` and, since #1773, the optional
`open`: for each entity with a change row in `rows`, the span its next row
would close if it came now (see Changes and spans), when that span holds more
than its row's reading. Each entry gives `source`, `family`, `id`, the
`revision` of the entity's last row, `sinceAtMs` (null when the start is
unknown), `lastConfirmedAtMs` and `confirmations`, as history holds them. The
core reads them with one keyed lookup per distinct entity with a change row in
the page (`History.pages`, `History.open`); other rows add none. A span the
intake would reset, or of an entity whose last row is a removal, is left out.
`open` is present only when it has an entry, so any other answer is exactly the
answer before #1773, and a reader that reads only `rows` is unaffected. Open
spans are not facts: a read after a sequence (`History.after`) returns rows
only. The MCP tool `core_history` reads the same page. Its published result
schema stays closed with required `rows` and optional `open`. A client that
cached the previous schema may need to list the tools again after upgrading.

The Timeline (`dashboard/src/timeline-model.ts`) reads `open` and adds plain
lines under a row's context: "After 4 h 29 min unchanged, 3,300 readings" on a
change row with a span; "Readings resumed" with "No reading for 1 h 12 min,
then the same state" and the preceding span's "After …" line on a gap row
that closes a span; and "Last readings before removal" with the stretch it
closes on a closing row. A known open span appears on an entity's newest
change row in the page when its revision and start instant match the row.
It reads "Unchanged since …, last reading at …, N readings". When the clock
runs backward, the line gives both instants and says the recorded times run
backward. It shows no duration. The dedicated Timeline lists open spans with
unknown starts separately for the entities in the loaded entries, with their
family, last recorded reading time and count. That list follows the local category
filter. In a Home shape the row notes show only when the entry is open.

`POST /api/v2/commands/inbox-handle` takes `{target, requestId, data:
{expectedRevision, action}}`, where action is `dismiss` or `send-again`.
`core_handle_inbox` takes `{id, expectedRevision, action}`. Both need control;
the authenticated source supplies the handling actor. Dismiss commits the actor
and a `deleted` removal atomically. Send-again commits handling with a new
tracked sent operation using saved data and a fresh request ID, then sends once.
A failed initial commit leaves the original open. Send-again is refused before
handling for what the shared rule names, and a stale mode revision is refused
`revision-conflict`; the item stays for Dismiss. A crash after commit never
resends; the new tracked operation can become uncertain. Accepted handling is
separate from device completion: a later device refusal or uncertainty stays on
the new operation and does not reject committed handling. There is no automatic
retry, replay or expiry.

The catalog's `shared-inbox-history` journey and focused core/gateway tests use
synthetic state. One synthetic 1,000-item sync check records the largest encoded
state/completed message and total answer bytes against the existing per-message
256 KiB limit. Paging and timing targets remain outside this feature.

### BB-8 transport credential

The private credentials file accepts an explicit `role: "bb8-link"`, `robotId: "bb8"`, fixed source `bunny/parts/bb8-windows` and `scopes: []`. Only this role gets respond/serve/publish/subscribe for its exact internal execute/recorded command targets, BB-8 link/result state families, corresponding internal outcomes and `outcome-recorded.bb8-windows`. State/result family wildcards are required by SDK family-level sync ownership; the helper serves only its enrolled robot and the module verifies receipt identity. The role cannot request commands or sync/subscribe session content. Ordinary read/control/ingest/admin and browser grants retain their permissions. Removing/changing this credential ends its streams; every SDK call reauthenticates.

The [module](../../modules/bb8/README.md) owns public LED/status controls; the [Windows component](../bb8-windows/README.md) owns BLE and private transport receipts. Generic MCP execution, including inbox resend of BB-8 commands, is refused. Internal helper commands cannot use public HTTP action routes. No source delivery activates a helper or changes the installed runtime.

The former `modules.core.peer` configuration is refused before startup.
The history route accepts its ordinary filters. The retired snapshot and page
parameters return `invalid-request`.
