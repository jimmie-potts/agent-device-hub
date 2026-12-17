# Runtime verification runs

For a finite offline review on an existing Docker engine without a user manager,
use the explicit [portable Acceptance route](PORTABLE.md). It preserves synthetic
isolation, browser assertions and verified cleanup, and does not provide a
handed-off preview. The managed commands below remain unchanged.

The runtime adapter ([#920](https://github.com/jimmie-potts/agent-device-hub/issues/920)) for the
[app verification contract](../../../docs/app-verification.md). The lifecycle comes from
[`@jimmie-potts/app-verify`](../../../packages/app-verify/README.md), unchanged. This directory supplies the plug-in
([`plugin.ts`](plugin.ts)), the process each run serves ([`supervisor.ts`](supervisor.ts)), the runtime child it
forks ([`child.ts`](child.ts)) and the run adapter of the scenario catalog ([`adapter.ts`](adapter.ts)). It is
built into `apps/runtime/dist/verify/` with the runtime.

A run serves the runtime from the checkout on the WSL host, with synthetic data and simulated devices:

| Part | Kind | What it is |
| --- | --- | --- |
| Runtime | actual | The runtime through its own entry (`runMain`) with `--simulate`, `--edge`, `--config`, `--environment test`, `--log-level info`, `--record-spans` and the run's state directory: the shipped module list, or the fixture modules |
| Gateway | actual | The runtime's gateway on its listener (#835): the SDK edge, `/api/v2`, MCP, module pages and browser sign-in. Each part has a run-generated client credential with its catalog grant |
| Configuration | synthetic | `<data>/config/runtime-config.json`, owner-only: each configured module's section (#919), with one token file per module under `<data>/config/secrets/` holding the synthetic token `tok_SYNTHETIC919`, or for the shipped run each shipped module's simulated section (#929), and the edge's section (#835), which names `<data>/config/edge-credentials.json`, lets a trusted loopback page sign a browser in, turns MCP on and turns the launcher off, since a run's state directory is too deep for its socket. The parts' tokens, `tok_SYNTHETIC835_<random>`, are in `<data>/config/part-tokens.json` for the adapter; the runtime holds only their digests |
| Fixture modules | simulated | The core (#831), with its action tracker and retained history (#782), shared inbox and history read API (#923), the fixture lamp, chime and configured sign, the shipped playback module (#929), the shipped LIFX module (#928) with simulated bulbs, the shipped Tidbyt module (#930) with a simulated cloud, the shipped Pixoo module (#843), the shipped Nanoleaf module (#844) with a simulated Lines controller, the shipped Codex Desktop module (#926) with a simulated marker, and a harness module that reports what the bus publishes |
| Devices | simulated | The fixture modules' `SimulatedLamps`, `SimulatedChime` and `SimulatedSigns`, and each registered module's simulated device, which its registration's `simulation.run` holds in the supervisor (Hub #999): the module in the runtime child reaches it over the child's IPC channel, so it outlives a runtime crash as a real device would. A device that lives in the child beside its module, such as the simulated Pixoo, reports what it shows, and the supervisor hands each new child what the last one left (the Pixoo's mode and panel) |
| Agent hook | actual | The 2.0 hook script, `apps/runtime/bin/monitor-hook.mjs` (#926), run by the capture step as a client's hook command, with a synthetic, unchanged 1.x producer file at `<data>/config/producer/producer.json` that names the run's port and the converted producer credential's token, `producer` in `part-tokens.json`, and synthetic Claude Code payloads on stdin |
| Parts | simulated | The scenario's hook, operator, panel and reader: remote parts that the capture step connects to the edge |

The supervisor restarts a runtime that dies on its own, such as an armed crash between the lamp's commit and its
publish, on the same port and state directory, as the service manager would. It gives up and ends the run after five
such restarts within a minute. Starts and restarts run one after another, so overlapping restart requests never race
for the port. Its loopback harness API, the run's `harness` endpoint, drives the simulated devices and the run's
controls: hold, release, fail the next switch, fault the chime, bring the sign online or offline, play, pause, stop,
silence or slow either simulated speaker or switch it to another input and refuse or never answer its next command, take a LIFX
bulb off the network or back, take the simulated Tidbyt cloud offline or back, set the Pixoo online, offline or silent, take the simulated Nanoleaf controller offline or online, switch it as its app would or lose its next power or brightness answer, have the simulated Codex Desktop marker list threads as unread, turn unusable, stall or answer again, arm a crash, lose an acknowledgment, end a part's stream at the edge, and restart, optionally holding the runtime stopped for up to 10 s first (`{"holdMs": n}`, #926) and, on [virtual time](#virtual-time) only, until a release (`{"untilReleased": true}`, #1711). A simulation that names an unknown device, action or field, a restart with any field but a whole `holdMs` from 0 to 10 000 and a boolean `untilReleased`, and a body that is not JSON or is over 4 KiB are refused with 400 and a registry body, and change nothing. A control that the runtime does not confirm within the harness's 3 s answer bound, or that finds no runtime connected (the fixture chime's fault, arming a crash or losing an acknowledgment), is refused with 503 `unavailable`, naming the control and which case it was, and the scenario step that set it fails (#1752). It also
reports the run's state: the devices, the runtime's log records and everything its bus published, each with the
runtime's generation, and it answers [one request's records and spans](#follow-one-request). It answers only local JSON
requests that name its listener, as the runtime's health does. Ending a stream takes only a part's source,
`bunny/parts/<role>`. Its refusals are the shared error body from the registry, with fixed text that never quotes the
request: a body that is not JSON, or not an object where one is expected, is a 400 with `invalid-request`, one over 4096
characters a 413 with `too-large`, and any other failure a 500 with `internal` and `the harness failed` (#954).

The supervisor's simulated devices serve the fixture modules. A `shipped` run's modules reach the simulated devices
that their own `--simulate` transports create inside the runtime, so two limits apply there (#954):
- `POST /api/harness/v1/simulate` answers 409 with `invalid-state`, so no single run takes a device offline with every
  shipped module running. Take a device offline in its module's catalog scenario, such as `nanoleaf-wall` or
  `pixoo-offline`, instead.
- `GET /api/harness/v1/state` still lists the supervisor's devices, which a `shipped` run never uses: their empty counts,
  such as no cloud calls and no LIFX packets, say nothing about the shipped modules. Its `published` list is empty too,
  because only the fixture runs host the harness module. Read health and the state's journal records instead, or sync a
  module's families from the edge with a remote part.

## Health

`start` waits for the runtime's own health, and `doctor` reports it as the run's `health`. Health passes when every
module runs, apart from a module the run's seed expects the runtime to refuse, and the lag check has not stopped: the
rule the in-memory harness applies when a scenario starts. The expected refusals are `misconfigured-module`'s sign and,
in `control-real-transports` and `control-default-state`, every shipped module that takes a section, because those
controls give none. Otherwise `start` keeps waiting until its readiness deadline, and `doctor` reports `health: failed` with each
module that is not as expected, its state and its registry code, such as
`the runtime is degraded: chime failed (internal)` after `scenario-module-fails-others-continue` (#954).

## Run scenarios

`browser-speech` uses the module-owned simulated shipped-runtime seed with a
private synthetic qualification receipt and captures the real dashboard. Browser
identity, voice and playback callbacks are synthetic. The capture checks manual availability, Work/Free
questions, one selected tab, completion, Stop/Mute, category/Quiet suppression,
delayed voices, reload/restart silence, uncertainty, keyboard controls and narrow
layout. It records labelled interactions and leaves speech off.
It uses no native audio or installed resource and does not qualify actual speech.


`companion-knowledge` uses the core and companions with explicit synthetic notes
and one fictional Reachy–Duck exchange. Authenticated public reads exercise two
fake model adapters and a replacement test client, current context, private
conversation refusal, corrections/removals and old import after restart. No real
model, audio or device output runs. Pair it with `preferences`, `assistant-task`,
`assistant-mode-approval`, `reachy-text` and the companions browser journey for
source compatibility.

The same scenario checks explicit Duck Home selection, anonymous read refusal,
one latest Duck message versus separate history, and retained selection with
corrected/removal fallback after restart. The companions browser journey checks
Home placement, selection labels, access loss, navigation and keyboard.

`scenario-assistant-task` ends with a 390×844 Conversation capture after its
synthetic saved reply. It checks that the reply and Send fit in the viewport,
then browses Reachy and MicroDuck, each named with no Demo label, and returns
to the unsent B.U.N.N.Y. draft. The capture sends no input command and uses no provider account.


`weekly-routines` uses the core and a simulated LIFX consumer. It saves,
enables and edits a disabled routine through the authenticated routes, refuses
the read-only client's enable and Run now, restarts and dispatches nothing
before a future occurrence. `routine-actions` adds the playback, Pixoo and LIFX
modules: it imports a picture into a Pixoo playlist, saves a routine that starts
the playlist and paints the pendant green, runs it now in Monitor (the start is
skipped for the mode, the color runs) and in Media (the start completes once the
media reached the simulated Pixoo), then moves it to the next minute, enables
it and observes both actions once, in order, with nothing replayed after a
restart.

`wemo-power-limit` uses the actual core, Wemo module and authenticated controls
with two supervisor-owned synthetic plugs. It checks read-only refusal, explicit
limit enablement, a tracked on command, one automatic off, an untouched second
plug and restart without replay. Its SDK status copy retains the setting. Use
`npm run test:wemo:browser` for the card and page-closed enforcement journey.
These source checks establish neither historical-release compatibility nor
installed or physical acceptance.

For [fresh setup](../SETUP.md), use `shipped`. The two migrated scenarios below
exercise optional legacy utilities; neither is part of the fresh cutover.

| Scenario | Starts |
| --- | --- |
| `fixtures` | The core with its shared inbox and history read API, the fixture mode responder, lamp and chime, for exploring (the default) |
| `shipped` | The runtime's own entry point with the shipped module list: the core and each device module, configured with its factory's simulated section (the playback module's simulated speakers, the LIFX module's simulated pendant and Beam, the Tidbyt module's simulated cloud, the Pixoo's simulated device `pixoo-1`, the Nanoleaf module's simulated Lines, and the Codex Desktop module's simulated marker) |
| `pixoo-migrated` | The same shipped runtime on a migrated Pixoo library (#931): the seed writes a synthetic library of the installed schema version 3 to `<data>/pixoo-library`, migrates and verifies it into the run's state directory with the [migration tool](../README.md#pixoo-library-migration), when testing that optional import, keeps each one's JSON line in `<data>/migration/`, and fails the start unless both exit 0 |
| `nanoleaf-migrated` | The same shipped runtime with the Nanoleaf module on a migrated bridge state (#933): the seed writes a synthetic bridge state of the installed shape, the Lines and NL22 Light Panels at the simulated controllers' addresses, to `<data>/nanoleaf-bridge`, runs the [migration tool](../README.md#nanoleaf-migration)'s `migrate` into the run's state directory, with the tokens in `<data>/config/secrets/` and the section in `<data>/migration/`, puts that section into the run's configuration file in place of the simulated one, runs `verify` against that file, keeps each line in `<data>/migration/`, and fails the start unless both exit 0 |
| one per catalog scenario, such as `end-to-end` | The modules that catalog scenario's seed names, with its configuration file when the seed has one: `configured-module` (a valid section, with the sign offline at first), `misconfigured-module` (an invalid one, so health shows the sign `refused`), `speaker-playback` (the core and playback module, initially with both simulated speakers on another input), `speaker-artwork` (also the Tidbyt and Pixoo modules: one fixture acquisition through the real decoder and both real display workers and fake queues, then an identical-title Sonos handoff clears the image), `lifx-bulbs` (the core and the LIFX module, with a simulated pendant and Beam), `tidbyt-tiles` (the core, the playback module and the Tidbyt module, with an empty simulated cloud), the Pixoo scenarios below, `nanoleaf-wall` (the core and the Nanoleaf module with a simulated Lines controller), `agent-hooks` (the core alone, for the hook script) and `codex-desktop-read` (the core and the Codex Desktop module, with a simulated marker that lists nothing) |
| `control-real-transports`, `control-installed-port`, `control-default-state` | Boundary negative controls; see below |

## Capture steps

| Step | What it does |
| --- | --- |
| `edge-grants` | A remote part with the run's reader credential syncs the core's sessions; one with a made-up token is `unauthenticated` |
| `scenario-<catalog id>` | Runs that catalog scenario through the run adapter on a freshly seeded run, attaches `scenario-result.json`, and expects every step to pass, every message to follow profile 2.0 and the boundaries to hold. The configured scenarios also expect the synthetic token in no log record, message, health entry or reader copy |
| `follow-one-request` | Follows one request through the run's diagnostics in four cases, then a killed runtime, an absent request and a capped query, and attaches each answer; see [below](#follow-one-request). Seeded fresh with the fixture modules |
| `control-scenario-fails` | A negative control, not a catalog scenario: it expects lamp-1 on though nothing switched it, so it must fail |
| `control-follow-fails` | A negative control: it expects the follow query to find a request that was never sent, so it must fail |

The run adapter implements the catalog's `Harness` on [virtual time](#virtual-time) for a catalog scenario's run, and
in real time for every other run. Its parts are remote, so the per-transport
expectations are the remote ones, and every catalog scenario passes as it does in the in-memory harness. Its `gateway`
call reaches the runtime's gateway over HTTP, as a part with its token, a browser signed in by a trusted loopback page,
a stranger or a caller with neither, and its `dispatch` sends a device's command through the core's dispatcher on the
gateway's action route (#782). Its
`disconnect` has the runtime's edge end the part's stream, and the same remote part reconnects and hears of the gap,
as in the in-memory harness. The part's timers wait until the next `wait`, so it stays away for the steps in between.
Its `restart` resolves only once the reader is back in sync with the new runtime: its stream open again, every
subscription's re-registration attempted (a refused one is reported as a problem) and each copy synced again (#1697). Otherwise a next restart could stop the runtime while
the reader's reconnect reached it, and a copy whose resync that refused would stop for good. Past 15 s the restart fails,
naming what did not come back. A reader that the scenario disconnected or closed is not waited for. A
step's page shows the runtime's health document. The step loads it at its start and again at its end, so `after.png`
shows health as the step left it. The run's origin also serves the [dashboard](../dashboard/README.md) (#922); the steps'
page moves to it in #922's third slice.

## Virtual time

Every catalog scenario's disposable run is on virtual time (#1710, by default since #1711); a scenario has no choice.
Every other run, such as `fixtures`, `mac-codex-local`, a module's own runs and the negative controls, and every
`shipped` run, is on the real clock. The seed writes `"clock": "virtual"` into the run file, and the supervisor then owns
the run's time:

- It starts at the real time when the run starts. The simulated devices run on its manual clock, and each runtime child
  starts at the run's current virtual time and runs on a manual clock of its own, passed to `runMain` as its test clock
  (#1709). The fixture core gets the same clock's monotonic reading.
- Time moves only when the harness API asks. `GET /api/harness/v1/clock` answers `{"clock": "virtual", "nowMs",
  "nextDueMs", "busy"}`: the run's time, when the next timer of its devices or runtime is due (`null` with none), and
  whether work is still in flight. `POST /api/harness/v1/clock/advance` with `{"ms": n}`, a whole number from 0 to
  3 600 000, moves it and answers the same once the advance is settled. Any other body is a 400 with `invalid-request`.
  A run on the real clock, or a `shipped` run, answers both with 409 and `invalid-state`. The runtime's gateway serves no
  clock route.
- An advance moves in the in-memory harness's steps (`apps/runtime/tests/scenarios/stepping.ts`), each stopping at the earliest timer
  due in the devices or the runtime. Each step moves the devices' clock, then the child's: the child waits for its
  modules' worker calls (at most 10 s real each), moves its clock, gives real work its turn (`apps/runtime/tests/scenarios/real-work.ts`)
  and answers on its IPC channel with its next due time, whether it is busy, and how many stderr lines it has written. The
  supervisor answers once its journal has read those lines. An advance of `0` observes the current child's work and
  next timer after giving ready callbacks their turn. Both clocks stay still and the observation leaves held workers
  running. If the child has ended, the response reports the devices alone. If a live child cannot provide a fresh
  observation, the harness returns 503 with `unavailable`.
- A restart's `holdMs` moves virtual time by the hold, without waiting in real time.
- A restart with `{"untilReleased": true}` keeps the runtime stopped until `POST /api/harness/v1/release` with `{}`, or
  at most 10 s of real time, and only then runs its hold. The release answers `{"status": "released"}`, 409 with
  `invalid-state` when no restart waits for one, and 400 with `invalid-request` for a body with a field. A run on the real
  clock, or a `shipped` run, refuses `untilReleased` and the release with 409 and `invalid-state`, and restarts nothing.
- Each registered module that the child builds over its link to the supervisor's device gets the run's clocks as
  `run.remote`'s options (`RemoteSimulationOptions`: `now`, `scheduler` and `monotonic`, #1711), and the supervisor's
  devices get the run's monotonic clock with `run.create`'s options. On the real clock neither gets a monotonic clock or
  options, and each keeps the clocks it kept before, such as Playback's `performance.now()` and MicroDuck's
  `process.hrtime` and 100 ms `setInterval`.

The run adapter learns the clock from `GET /clock`. On virtual time its `now()` is virtual, its parts run on a manual
clock that stamps their messages, and `wait(ms)` advances the run, split at the parts' own timers. A wait passes without a
call to the run while nothing can change: the last advance found nothing in flight, the refresh after it changed nothing
the scenario reads, no call waits for an answer, no part is reconnecting and no timer is due before the wait ends. The run
gets that time before anything else reaches it: an action, a gateway call, health, a hook or a call on a part. Waiting
for the reader's resync after a restart advances the run while the reader's stream is away, until its bound (15 s) has
passed in the run's time. Once the stream is back, the run's time stands still while the copies resync, since their sync
deadlines run on the parts' clock and the resync is real I/O; the restart fails only once the bound has passed in real
time. A hook against a stopped runtime asks for a restart that waits for a release, runs the hook once the runtime
refuses connections, then releases it; once the restart answers, the adapter's clock follows the time its hold moved the
run on.

On virtual time the adapter passes on any time already owed to the run before sending a raw SDK call. A scenario
that needs a simulation control to finish before a raw SDK call awaits the control. The chime fault scenario returns
its setup operation from the action step so the runner waits before publishing the approval.

Some waits hold for real work, which virtual time would outrun (#1711). Each holds only while that work is in flight,
looks again whenever the reader, a call or a part's stream changes, and fails after 15 s of real time with fixed text
naming what is missing:

- A wait ends only once a reader whose lost stream is back has synced every copy again. This applies on either clock
  after `disconnect` and on virtual time after any loss, such as a crash. On virtual time an ordinary wait holds the
  parts' clock during resync, then advances the rest of the requested interval.
- On virtual time a wait checks publications eligible for delivery on the reader's current stream. The fixture records
  which stream had a matching subscription when each message went out. A refresh after reconnect includes live
  publications without asking the reader to replay what it missed while away. Occurrences and outcomes use source and
  ID. Each active synced copy uses the SDK's held revisions, tombstones and snapshot floor to account for its owner's
  state and removals. A counted overflow keeps outstanding live publications under review. A snapshot may account for
  lost state or removal. A timeout lists every missing publication.
- At a virtual expectation's bound, including zero, the adapter settles time already owed, asks the child for a fresh
  work observation without advancing its clock, and refreshes. It captures pending answers, reconnects, resyncs,
  eligible publications and child work before the first check. Each captured completion can justify one recheck. A reconnect includes resync. A named action waits for
  live publications linked by its existing command trace. SDK requests use their own reply or refusal trace. An HTTP
  action uses unique admission evidence, fixed when its answer refresh completes. A gateway refusal before admission
  carries no trace. A later request with the same ID cannot change established evidence. An HTTP refusal may replay an
  earlier error body, so its trace must agree with the action's own admission. A generic write that uses the same
  explicit request ID can make an HTTP admission ambiguous. The adapter reads the ID from the sent URL and body without
  assuming which credential or route the runtime will admit. Without unique evidence, the adapter waits for the answer.
  Ordinary waits still check all eligible publications. A generic gateway call completes with its reply and refresh,
  so an unrelated frame does not hold a completed read. The child's busy signal is aggregate, so its captured work
  clears when the child reports idle. One 15 s monotonic deadline includes settles, checks and waits. The run stays at
  the virtual bound.

Before a capture's browser journey starts, the page's clock is set to the run's time, so the deadlines the page stamps
on its requests mean what they say to the runtime. The run does not move while the journey runs, unless the capture
moves it.

Timers that guard real I/O stay real: the edge's heartbeat and stall, a part's idle limit, the lag watchdog, launcher
probes, device and media I/O deadlines and the supervisor's own answer bounds. Process starts, the browser and video are
real by nature. A capture's `scenario-result.json` records `"clock": "virtual"` or `"real"`, so no proof reads as real-time
evidence when it is not; every catalog capture records `virtual`. The shipped durations the captures follow are pinned
by unit tests where they are declared. A run started by hand for a catalog scenario is on virtual time too, so its timers
fire only when it is advanced. To drive a virtual run by hand:

```bash
npm run -s verify:runtime -- start --scenario shared-inbox-history
curl -s "<harness endpoint>api/harness/v1/clock"
curl -s -X POST -H 'content-type: application/json' -d '{"ms":61000}' "<harness endpoint>api/harness/v1/clock/advance"
```

## Follow one request

A run keeps two records of what its runtime did: the log records that the supervisor reads from the runtime's stderr, as
the service manager's journal would, and the spans, which the runtime writes to a bounded, private
[span file](../README.md#the-span-file) in its state directory. The harness's `GET /api/harness/v1/follow` reads both for
one request or one trace (Hub #950):

```bash
curl -s "<harness endpoint>api/harness/v1/follow?request=<request id>"
curl -s "<harness endpoint>api/harness/v1/follow?trace=<32 hex digits>&records=20&spans=20"
```

The `start` result and the preview card name the harness endpoint. Name exactly one of `request` and `trace`, and give
each of `request`, `trace`, `records` and `spans` at most once; each limit is a whole number from 1 to 100 and defaults to
50. A parameter the query does not know is ignored. A request or limit that is not valid, or a parameter given twice, is a
`400` with `invalid-request` and a fixed message, and the query never echoes it. The answer is JSON (`runtime-follow/1.0`):

| Field | What it says |
| --- | --- |
| `result` | `found`, or `none-found`: no record or span carries the ID, which says nothing of what happened. See `gaps` |
| `records` | The log records, each with the runtime that wrote it (`generation`), its level, event, trace and registered attributes |
| `spans` | The spans, with kind, status, duration, links and `parent`: `span` (kept), `caller` (the remote part's context, which the run does not record), `stored-message` (the context a stored message carried) or `missing` (not kept) |
| `decision` | How many commands the bus admitted (`admitted`), how many of them have no ending of their own (`unended`, so `ended` is true only when none lacks one), and the endings it recorded (`replied`, `refused`, `cancelled` or `uncertain`, with level and code). An ending belongs to the command with its message ID: a refusal for no responder, which is never admitted, ends no admitted command. `endings` lists at most as many as the `records` limit |
| `names` | How many matched spans have each name. A name no span has is not listed |
| `matched`, `omitted`, `traces`, `otherOnTrace` | What the query matched, what its limits left out (`omitted` counts records, spans and endings past the limits, and trace IDs past the 16 that `traces` names), the traces it touched, and what else those traces hold, such as another request's records |
| `searched` | How many records and spans it read and how many it could not, the runtimes the run has started, and the lowest level written |
| `gaps` | Each way the evidence can be incomplete, with its meaning, below |

A request ID takes only the records and spans that carry it, so another request on the same trace never leaks in; a trace
ID takes everything on it and the spans of other traces that link to it, such as a replay. Every record and span must pass
the diagnostic contract's validator, and the answer is built from the validated values alone: no payload, message or error
text reaches it, and a record or span the contract refuses is counted in `searched` and shown nowhere.

| Gap | Meaning |
| --- | --- |
| `generation-ended-without-stop` | A runtime ended without writing `runtime.stopped`, as after a crash or kill: its last records, its counts of lost telemetry and the spans it had not written are unknown |
| `telemetry-lost` | A runtime said at its stop that its queues or the contract refused this many records and spans |
| `losses-uncounted` | A runtime has not recorded its stop: while it runs, its losses are counted only when it stops, in `runtime.stopped`, and if it ended abruptly they are lost, so the records and spans that its queues dropped or its sinks lost are not shown. Every answer about the current runtime has this gap, whether it is live or was killed and not yet restarted |
| `spans-evicted`, `spans-eviction-unknown` | The span file keeps the latest spans (up to 1,024, at least 512 unless spans are large, since each segment also rotates at 2 MiB) and let this many go, or does not say, as after a runtime was killed between starting a segment and writing its header |
| `spans-truncated` | A span file was longer than its bound, so the read stopped |
| `spans-not-recorded`, `spans-unreadable` | The run has no span file, or it could not be read |
| `unreadable` | Journal lines that were not records, records the contract refused and spans that were not valid, counted and not shown |
| `parent-missing` | Spans continue a parent that is not kept: it was evicted, lost or never ended |
| `capped` | The query's limits left out records, spans or endings, or trace IDs past the 16 it names |

The automated capture-step suite runs `follow-one-request` once on fresh state and checks both the generic
capture contract and all eight attachments on that result. It retains the credential-exclusion, schema, gap,
capped-answer and clean-stop checks without repeating the real command deadlines in a second run.

The `follow-one-request` step runs the cases against a freshly seeded run and attaches each answer as
`follow-<case>.json` in its capture directory. Each command is an action the operator sends through the core's
dispatcher on `POST /api/v2/commands/lamp-switch` (#782), so its records include the core's tracker steps and its spans
start with the dispatcher's server span. The cases: `success` (one trace, no span's parent missing, and no gap but the live runtime's `losses-uncounted`), `refusal` (the lamp
refused `lamp-9` with `not-found` at INFO, and no device call), `uncertain` (the device held the switch past the deadline:
`uncertain-result` at WARN, and the late outcome), `replayed` (a lost acknowledgment and a restart: one publication record,
two publish spans, the second a new root that links to the stored context, and the core's duplicate, which it
acknowledged again), `crash` (the operator's call lost its connection with the runtime, which was killed between the
lamp's commit and its publish: no ending recorded, the runtime named, the spans that never
ended not reported, and the two that ended with their parents missing), `missing` (a request nothing carries), `capped`
(a query limited to two records and one span) and `trace` (the success by its trace ID). A reviewer can read one answer to
follow one command end to end, or run `scenario-end-to-end` and query any of its request IDs, such as `req-held`. The host
route runs only the core's operations, so a reviewer on it runs the step and reads the attached answers; one who can reach
the run's loopback harness queries it directly.

The harness's journal is what the supervisor read from the runtime's stderr: each line that is a JSON object with an
event name, and a count of every other line with content, such as a stack trace. The supervisor waits for a stopped
runtime's stderr to drain before it starts the next, so a clean stop shows its `runtime.stopped` record. Records below
`info` are not written, so a DEBUG observation, such as a duplicate that a consumer only counts, is absent by design.

## Boundaries

The HOME observation contains only that selected value, with a 4096-byte limit.
The supervisor validates its exact message shape and accepts it only from the
current child and generation. Each spawn clears the previous value. It waits at
most one second after runtime readiness for the report; absent or malformed
evidence stays empty and fails `private-state`. An outside-run HOME also fails.
No process-environment file is inspected, and no environment object is reported.
The open-database, default-state and credentials-file checks remain independent.


A run never reaches an installed service, a port of one, personal state or a device. Three checks prove it at `start`
and in `doctor`:

| Check | Passes when | Negative control | What crosses |
| --- | --- | --- | --- |
| `simulated-transports` | The runtime's `runtime.started` record says it built its modules with `--simulate` | `control-real-transports` | The shipped runtime runs without `--simulate` |
| `no-outbound-connections` | The guard refused no outbound TCP connection or UDP datagram; the runtime only listens | `control-installed-port` | A probe module reaches for the installed Hub's port 8788 with `fetch` and with `node:http`; the guard refuses both before they connect |
| `private-state` | What the run observes: the current runtime child's HOME, reported by its preloaded guard over private IPC, is private to the run; nothing exists under `<home>/.local/state`; every database the runtime has open is under `<data>/state`; and the edge's credentials file and the parts' token file are owner-only | `control-default-state` | The runtime runs without `--state-dir`, so it creates its default directory under `<home>/.local/state`, which in a run lies under the run's private home |

The guard loads through `NODE_OPTIONS`, so it runs first in the runtime, in each worker thread that inherits its
environment (a file worker, as the runtime starts) and in every Node process it starts. It refuses every outbound TCP
connection made through `net`, `tls`, `http`, `https` or `fetch`, and every UDP send or connect through `dgram`, before
anything leaves. Each attempt goes to the run's `guard-report.jsonl`, which the check reads. A worker a module starts
through its context keeps the process's `NODE_OPTIONS` even when the module gives it its own `env` (#919), and a worker
call inherits the environment. The guard does not cover a native addon, a non-Node binary, a Node process or worker
thread started outside the module context with `NODE_OPTIONS` cleared or replaced, an `eval` worker, or a name lookup
through `node:dns`. The runtime uses none of these today.
A module story that adds a device transport adds its simulated one too.

The controls fail their start with `check-failed` by design, and are start-only: `scenario <run-id> <control>` and
`handoff <run-id> --reset <control>` are refused with `start-only-scenario` (exit 2) before anything changes. The
core already refuses a ready line on an installed service's port, and the supervisor gives the runtime a home inside
the run, so even a control never touches the owner's files.

## Entry points

Independent tasks may start simulated runtime runs concurrently, each from its own
worktree and build outputs with separate ports, credentials and state
([docs/sdlc.md](../../../docs/sdlc.md#acceptance-review)). Normal launches have no
run-count limit; on the Mac, test jobs follow
[Test work on the Mac](../../../docs/development.md#test-work-on-the-mac). Keep the
existing leases and reset or stop only owned runs.
Run with Node 24 from the repository root, and build first:
`start` serves the built candidate, and the `build-current` check fails a start whose sources are newer than the
build.

```bash
npm run build
npm run -s verify:runtime -- help
npm run -s verify:runtime -- start                                  # the fixture modules
npm run -s verify:runtime -- capture <run-id> scenario-end-to-end   # reseeds that scenario first
npm run -s verify:runtime -- capture <run-id> edge-grants
npm run -s verify:runtime -- capture <run-id> follow-one-request   # one request, case by case; answers attached
npm run -s verify:runtime -- scenario <run-id> zero-modules
npm run -s verify:runtime -- capture <run-id> scenario-zero-modules
npm run -s verify:runtime -- handoff <run-id>
npm run -s verify:runtime -- doctor
npm run -s verify:runtime -- stop <run-id>
```

To check a module's configuration as an operator would (#919), start a configured scenario and read health and the
runtime's records:

```bash
npm run -s verify:runtime -- start --scenario configured-module      # a valid section; the sign starts offline
npm run -s verify:runtime -- capture <run-id> scenario-configured-module
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario misconfigured-module   # an invalid section; health shows the sign refused
npm run -s verify:runtime -- capture <run-id> scenario-misconfigured-module
npm run -s verify:runtime -- stop <run-id>
```

To follow and control the speakers as an operator would (#929), start the playback scenario. Its capture step plays a
song to the HT-A9, pauses it, switches AirPlay to the Move, pauses that, silences the Move until the record turns
`stale`, and sends a command the Move never answers. `scenario-result.json` lists each step with what it observed.

```bash
npm run -s verify:runtime -- start --scenario speaker-playback      # the core and the playback module; both speakers on another input
npm run -s verify:runtime -- capture <run-id> scenario-speaker-playback
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario speaker-artwork      # one synthetic acquisition through both display workers
npm run -s verify:runtime -- capture <run-id> scenario-speaker-artwork
npm run -s verify:runtime -- stop <run-id>
```

By hand, the run's `harness` endpoint drives the speakers: `POST /api/harness/v1/simulate` with
`{"device": "playback", "speaker": "sony" | "sonos", "action": "play", "title": "..."}`, or with the action `pause`,
`stop`, `other-input`, `silent`, `slow` (each call answered 400 ms late, #930), `answer` (answering again, at once),
`refuse-next` or `hang-next`. The run is on [virtual time](#virtual-time), so a slow answer, a silent speaker's
staleness and the module's polls come only as `POST /api/harness/v1/clock/advance` moves the run. `GET /api/harness/v1/state` shows each
speaker's status and the actions it received. A remote part with the reader's grant syncs `playback` from the edge, and
one with the operator's grant sends `playback-control` to `bunny.cmd.playback-control.living-room`.

To try the LIFX module (#928) as a person would, with a simulated pendant and Beam:

```bash
npm run -s verify:runtime -- start --scenario lifx-bulbs
npm run -s verify:runtime -- capture <run-id> scenario-lifx-bulbs
npm run -s verify:runtime -- stop <run-id>
```

To watch the Tidbyt's tiles (#930) follow agent status and what plays, on a simulated cloud, start the Tidbyt scenario.
Its capture step starts a session and a turn, sends a burst of approval prompts inside the 15-second gate, plays a song
to the Move, restarts the runtime with the Move answering 400 ms late once the card has stood past its gate, pauses the
song and stops it, and checks each tile against the frame the reader's own copies call for. The run is on
[virtual time](#virtual-time), so the gates pass when the step advances the run, and the step takes seconds.

```bash
npm run -s verify:runtime -- start --scenario tidbyt-tiles
npm run -s verify:runtime -- capture <run-id> scenario-tidbyt-tiles
npm run -s verify:runtime -- stop <run-id>
```

By hand, `GET /api/harness/v1/state` shows `devices.tidbyt`: each installation the cloud holds (`agentdevicehub` for
agent status, `nowplaying` for the card) with its frame as 32 text rows of 64 characters (`.` dark, `A` amber, `B`
blue, `G` green, `W` white or grey, lower case when dimmed), how often it was pushed and when, and every call the cloud
heard. `POST /api/harness/v1/simulate` with `{"device": "tidbyt", "action": "offline"}` or `"online"` takes the cloud
away or brings it back, and the speakers' and the hook's actions above drive what the tiles show; on
[virtual time](#virtual-time) a tile waits for its gate and its polls until `POST /api/harness/v1/clock/advance` moves the
run. A remote part with the
reader's grant syncs `device` from the edge and finds the Tidbyt's record from `bunny/modules/tidbyt`.

To check the Pixoo module (#843) as a reviewer would, start each Pixoo scenario's run, capture its scenario, and read
the harness state's `devices.pixoo` (what the simulated Pixoo shows) and health:

```bash
npm run -s verify:runtime -- start --scenario pixoo-pages          # passive pages/reads, tracked edit and read-only refusal
npm run -s verify:runtime -- capture <run-id> scenario-pixoo-pages
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario pixoo-monitor        # Monitor follows the core's sessions
npm run -s verify:runtime -- capture <run-id> scenario-pixoo-monitor
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario pixoo-media          # a media command accepted, then completed
npm run -s verify:runtime -- capture <run-id> scenario-pixoo-media
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario pixoo-now-playing    # a song's card over Monitor, then a whole takeover of Media past 30 s
npm run -s verify:runtime -- capture <run-id> scenario-pixoo-now-playing
npm run -s verify:runtime -- stop <run-id>
```

To use the Nanoleaf module (#844) as a person would, start its scenario: the core and the Nanoleaf module, configured
with a simulated Lines controller. Its capture follows an agent session onto the wall, sets Work, Quiet and Free,
switches the wall off from its app, takes it offline, sets Quiet meanwhile, which succeeds as observed, and brings the
wall back at the Quiet level, shows a second session on a Line, then loses a brightness write's answer so the wall shows
held and degraded until a Work command:

```bash
npm run -s verify:runtime -- start --scenario nanoleaf-wall
npm run -s verify:runtime -- capture <run-id> scenario-nanoleaf-wall
npm run -s verify:runtime -- stop <run-id>
```

By hand, a remote part with the run's operator grant sends `device-mode-set` to `bunny.cmd.device-mode-set.wall`, and
one with the reader's grant syncs `device`, `nanoleaf-wall` and `nanoleaf-animations` from the owner
`bunny/modules/nanoleaf`; the harness API's `state` shows
the simulated controller under `devices.nanoleaf`, and `simulate` takes `{"device": "nanoleaf", "action": "offline"}`,
`online`, `power-off`, `power-on` or `lose-next-answer` (the next power or brightness write reaches the wall and its
answer is lost).

The configuration file and its token file are under `<runtime dir>/data/config/`. The token is synthetic, and no
health page, record or proof holds it.

To check the Pixoo library migration (#931) as an operator would, start the migrated run, read what the migration
reported and what the runtime serves, then run the tool by hand. Its lines hold counts, codes and hashes only:

```bash
npm run -s verify:runtime -- start --scenario pixoo-migrated
data=<the run's runtime dir>/data; origin=<the run's origin>
cat $data/migration/migrate.json $data/migration/verify.json                          # migrated, then verified with every mismatch count 0
reader=$(node -p "require('$data/config/part-tokens.json').reader")
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/pixoo-playlist"     # the three synthetic playlists, items in order
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/pixoo-rendition"    # one record per migrated rendition
node apps/runtime/dist/src/migrate-pixoo.js verify --library $data/pixoo-library --state-dir $data/state; echo $?   # runtime-running, 3
t=$(mktemp -d ~/.cache/agent-device-hub/pixoo-XXXX)                                    # a private folder outside every checkout
node apps/runtime/dist/src/migrate-pixoo.js migrate --library $data/pixoo-library --state-dir $t/a; echo $?        # migrated, 0: the run's digests
node apps/runtime/dist/src/migrate-pixoo.js migrate --library $data/pixoo-library --state-dir $t/b; echo $?        # the same line again
node apps/runtime/dist/src/migrate-pixoo.js migrate --library $data/pixoo-library --state-dir $t/a; echo $?        # destination-not-empty, 3
node apps/runtime/dist/src/migrate-pixoo.js migrate --library $data/pixoo-library --state-dir $t/c --min-free-bytes 9007199254740991; echo $?   # disk-short, 3
printf x >> "$(ls -d $t/a/modules/pixoo/media/originals/* | head -1)"
node apps/runtime/dist/src/migrate-pixoo.js verify --library $data/pixoo-library --state-dir $t/a; echo $?         # mismatch with files 1, 1
rm -rf $t
npm run -s verify:runtime -- stop <run-id>
```

To try the agent hooks (#926) as a client would, start the `agent-hooks` scenario. Its capture step runs the 2.0 hook
script with the run's producer file. The session starts and a prompt opens a permission dialog.
The wait survives a parallel tool completion. Stop clears it with cause `turn-ended`.
A second session denies a permission request. The feed must clear its wait without a new
prompt or a finished notice, keep it clear after a delayed permission request and preserve the first
session's notice. A third session emits Stop and then asks for permission on that same prompt.
The approval must appear and clear on denial with only the original Stop notice.
The step also checks that the session
appears, the approval prompt is raised and cleared, the producer's
credential may not command or read, and a hook that runs while the supervisor holds the runtime stopped exits 0 quietly
within its budget, its observation lost, before the next hook reaches the restarted runtime.
While the first permission is pending, a Claude question opens on the same turn. The capture checks that the
question's completion leaves the permission in place. Each cleared occurrence must identify the correct wait.
The scenario waits for a newer session sync before judging the restarted state,
with a ten-second bound for the reader's existing reconnect backoff and sync.
Before sending the next live hook, it checks that the finished turn still has
its notice and that the denied session has neither an approval nor a notice. Focused checks after the root build, using an outside-checkout `TMPDIR`:

```bash
node --test --test-concurrency=1 --test-name-pattern='agent-hooks over' apps/runtime/dist/tests/scenarios/catalog.test.js
node --test --test-concurrency=1 --test-name-pattern='agent hooks (wait|reject)|^scenario-agent-hooks passes' apps/runtime/dist/verify/tests/steps.test.js
```

The disposable checks include a delayed reader and a reader whose sync count
never advances; the latter must fail without sending another hook.

```bash
npm run -s verify:runtime -- start --scenario agent-hooks
npm run -s verify:runtime -- capture <run-id> scenario-agent-hooks
```

By hand, from the checkout, with the run's producer file, which the supervisor writes once the runtime is ready, naming its
port. Leave out the two Claude Code variables a shell inside an agent session carries, as a real hook would read them:

```bash
producer=<runtime dir>/data/config/producer/producer.json
hook() { env -u CLAUDE_CODE_ENTRYPOINT -u CLAUDE_CODE_HOST_SESSION_ID node apps/runtime/bin/monitor-hook.mjs "$producer"; }
echo '{"hook_event_name":"SessionStart","session_id":"by-hand-1","cwd":"/home/owner/projects/demo"}' | hook; echo "exit $?"   # exit 0, nothing printed
echo '{"hook_event_name":"UserPromptSubmit","session_id":"by-hand-1","prompt_id":"p1"}' | hook
reader=$(node -p "require('<runtime dir>/data/config/part-tokens.json').reader")
curl -s -H "authorization: Bearer $reader" "<origin>/api/v2/families/session"     # the session, its project demo, active in turn p1
# The run is on virtual time, where a hold passes at once: the restart keeps the runtime stopped until the release below.
curl -s -X POST -H 'content-type: application/json' -d '{"holdMs":8000,"untilReleased":true}' "<harness endpoint>api/harness/v1/restart" &
sleep 2; curl -s "<origin>/api/runtime/v1/health" || echo "the runtime is stopped"
time (echo '{"hook_event_name":"Stop","session_id":"by-hand-1","prompt_id":"p1"}' | hook); echo "exit $?"   # exit 0 at once, nothing printed
curl -s -X POST -H 'content-type: application/json' -d '{}' "<harness endpoint>api/harness/v1/release"   # {"status":"released"}; the 8 s hold then passes in virtual time
wait   # the restarted runtime: the Stop above was lost, so by-hand-1 is still active
echo '{"hook_event_name":"Stop","session_id":"by-hand-1","prompt_id":"p1"}' | hook
curl -s -H "authorization: Bearer $reader" "<origin>/api/v2/families/session"     # by-hand-1 idle, with its turn-ended notice
npm run -s verify:runtime -- stop <run-id>
```

To watch Codex Desktop's read marker (#926) become read evidence, start `codex-desktop-read`. Its capture step ends a
Desktop turn and a subagent's, lists both as unread, clears the flag, turns the marker unusable, stalls the Codex home
and lets it answer again, and checks each session's read state and the marker's records. The run is on
[virtual time](#virtual-time), so its holds pass when the step advances the run. By hand, `POST /api/harness/v1/simulate` with `{"device": "codex-desktop", "action": "list", "sessions":
["<thread id>"]}` (up to 64 IDs of letters, digits, `.`, `_` and `-`), or with the action `unusable`, `stall` or
`answer`, drives the marker, and `GET /api/harness/v1/state` shows `devices["codex-desktop"]`: what it lists, whether it
stalls and how many reads it answered or holds.

```bash
npm run -s verify:runtime -- start --scenario codex-desktop-read
npm run -s verify:runtime -- capture <run-id> scenario-codex-desktop-read
npm run -s verify:runtime -- stop <run-id>
```

To watch a remote Codex Desktop source (#567) become evidence, start `codex-desktop-remote`: the core and the Codex
Desktop module with one remote source, `host-sim`/`desktop-sim`, and no local home. The run grants the collector's own
ingest credential and writes, under its config folder, `collector/producer.json`, `collector/collector.json` and a
synthetic Codex home `collector/home` with an empty version 1 marker, an empty `archived_sessions` folder and an empty
`session_index.jsonl`. Run the real collector against it from the same checkout, end a Desktop turn for that source by
hand, then edit the synthetic home as Desktop would: list the thread in the marker's `unreadByIdentity` lists to see it
read unread, drop it to see it read read, add a `rollout-<date>-<id>.jsonl` name under `archived_sessions` to keep a
late hook for that conversation out, and append `{"id": "<thread id>", "thread_name": "<title>"}` to the index to title
it. Stop the collector (SIGTERM) and watch the marker turn unavailable after about 15 s without snapshots, and recover
when it runs again. The collector's records go to its stderr; nothing in them names a path, thread, title or token.

```bash
npm run -s verify:runtime -- start --scenario codex-desktop-remote
node apps/runtime/bin/codex-desktop-collector.mjs <run data dir>/config/collector/collector.json
npm run -s verify:runtime -- stop <run-id>
```

To check the Nanoleaf migration (#933) as an operator would, start the migrated run, read what the migration reported
and what the runtime serves, then run the tool by hand in a private folder. Its lines hold counts, codes and hashes
only:

```bash
npm run -s verify:runtime -- start --scenario nanoleaf-migrated
data=<the run's runtime dir>/data; origin=<the run's origin>
cat $data/migration/nanoleaf-migrate.json $data/migration/nanoleaf-verify.json          # migrated, then verified with every mismatch count 0
reader=$(node -p "require('$data/config/part-tokens.json').reader")
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/nanoleaf-wall"          # the migrated settings, palette, projects and modes
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/nanoleaf-animations"    # the two migrated favorites
tool=apps/runtime/dist/src/migrate-nanoleaf.js
node $tool verify --source $data/nanoleaf-bridge --state-dir $data/state --secrets-dir $data/config/secrets --section $data/config/runtime-config.json; echo $?   # runtime-running, 3
mkdir -p ~/.cache/agent-device-hub && t=$(mktemp -d ~/.cache/agent-device-hub/nl-XXXX)        # a private folder outside every checkout
to() { echo --source $data/nanoleaf-bridge --state-dir $t/$1 --secrets-dir $t/$1-secrets --section $t/$1-out/section.json; }
node $tool migrate $(to a); echo $?      # migrated, 0: the run's digests
node $tool migrate $(to b); echo $?      # the same line again: the digests name each secret by its file's name
node $tool migrate $(to a); echo $?      # destination-not-empty, 3
node $tool verify $(to a); echo $?       # verified, 0
printf x >> $t/a-secrets/nanoleaf-wall-token
node $tool verify $(to a); echo $?       # mismatch with secrets 1, 1
sed -i 's/192.0.2.11/192.0.2.99/' $t/a-out/section.json
node $tool verify $(to a); echo $?       # mismatch with configuration 1 too, 1
grep -rl tok_SYNTHETIC919 $t             # only the secret files hold the token
rm -rf $t
npm run -s verify:runtime -- stop <run-id>
```

The bridge state, its tokens and its names are synthetic. A reviewer can also plant a corruption in a copy of the
migrated store, such as a changed palette color, and see `verify` count it.

To see two device modules serve `device` side by side, each for its own devices (#967), start `device-owners`: the
lamp and the configured sign both run, and the reader keeps one copy of `device` from each, synced by name:

```bash
npm run -s verify:runtime -- start --scenario device-owners
npm run -s verify:runtime -- capture <run-id> scenario-device-owners
npm run -s verify:runtime -- stop <run-id>
```

The trusted host route runs the same operations as a transient user unit:
`npm run -s verify:host -- --host --app runtime --checkout <absolute checkout> -- <operation>`.

A reviewer can also use the run by hand. Its preview URL, which the card links, is the runtime's health page. The
same origin serves the gateway (#835), which takes each part's token from `<runtime dir>/data/config/part-tokens.json`
(by role: `hook`, `operator`, `panel` and `reader`, with the catalog's grants) and signs a browser in from a trusted
loopback page. `start` never prints a token.

To check the gateway as an operator would (#835), start the fixtures run, read its tokens into the shell without
printing them, and call it:

```bash
npm run -s verify:runtime -- start                                   # the fixture modules
origin=<the run's origin>; tokens=<runtime dir>/data/config/part-tokens.json
reader=$(node -p "require('$tokens').reader"); hook=$(node -p "require('$tokens').hook")
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/session"          # sessions on /api/v2
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/Bad_Family"       # invalid-request, the shared error body
curl -s -H "authorization: Bearer $hook" "$origin/api/v2/families/session"            # forbidden: a hook's grant only publishes
curl -s "$origin/api/monitor/v1/sessions"                                              # not-found: a route of the old Hub
npm run -s verify:runtime -- capture <run-id> scenario-gateway-reads                   # MCP's core_sessions, refusals and the route log
npm run -s verify:runtime -- capture <run-id> scenario-grants-and-duplicates
npm run -s verify:runtime -- capture <run-id> scenario-approval-recovery
npm run -s verify:runtime -- stop <run-id>
npm run -s verify:runtime -- start --scenario module-contributions   # the sign's page, preview, settings and tool
origin=<this run's origin>; tokens=<this run's runtime dir>/data/config/part-tokens.json
hook=$(node -p "require('$tokens').hook"); reader=$(node -p "require('$tokens').reader")
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/modules/sign/settings"     # the sign's settings: every reader's
curl -s -H "authorization: Bearer $hook" "$origin/api/v2/modules/sign/settings"       # forbidden: a hook's grant may not read
curl -s -H "authorization: Bearer $reader" "$origin/api/v2/families/sign"             # the sign's records
npm run -s verify:runtime -- capture <run-id> scenario-module-contributions
npm run -s verify:runtime -- stop <run-id>
```

### The dashboard

For the general controls and declared navigation, start `dashboard-controls`,
open that run's own origin at `/`, and use **pendant-1**, **Sign preview** and
**Connections**. `capture <run-id> scenario-dashboard-controls` checks the guarded
action route, operation completion, same-origin module page and build read.
The adapter retains its existing health screenshots; dashboard browser checks
provide the separate UI evidence. This uses only synthetic bulbs and the sign.


A run serves the [dashboard](../dashboard/README.md) at its origin (#922), which signs a browser in from the trusted
loopback page. To check it as a person would, start a run of the core alone, open the origin in a browser, and play an
agent's hook with `apps/runtime/dashboard/tests/hook.ts`, which publishes one synthetic lifecycle observation with the
run's own `hook` credential and never prints it:

```bash
npm run -s verify:runtime -- start --scenario dashboard-sessions     # the core alone; open <origin>/ in a browser
origin=<the run's origin>; tokens=<runtime dir>/data/config/part-tokens.json
hook() { node apps/runtime/dashboard/tests/hook.ts "$origin" "$tokens" "$@"; }
hook session-started --title "Port the wall"; hook turn-started       # the session appears, Working
hook attention-approval; hook attention-resolved                        # Waiting for approval, then Working again
hook turn-ended                                                         # Finished · unread, and it stays so
harness=<the run's harness endpoint, without its trailing slash>
curl -s -X POST -H 'content-type: application/json' -d '{"source":"bunny/parts/dashboard"}' "$harness/api/harness/v1/disconnect"  # the page resyncs
hook turn-started --turn turn-2; hook turn-ended --turn turn-2          # the new turn clears the first; the second is unread
hook session-started --desktop --session desktop-read --title "Read evidence"
hook turn-started --desktop --session desktop-read; hook turn-ended --desktop --session desktop-read
hook read-observed --desktop --session desktop-read                    # positive Codex Desktop read evidence clears its row
hook runtime-ended --turn turn-2                                        # the session ends
npm run -s verify:runtime -- capture <run-id> scenario-dashboard-sessions
npm run -s verify:runtime -- capture <run-id> scenario-dashboard-finished-turn
npm run -s verify:runtime -- stop <run-id>
```

Before dropping the stream, set the browser context offline, then call the harness
Disconnect endpoint and return the browser online. A stream closed by the server
may otherwise reconnect before the page visibly enters its reconnecting state.
The page must resync to the current records and send no command.

Open a second tab in the same browser. Disconnect the first, sign in again from
the second, then sign in from the first. Disconnect the first again: both tabs must
end their sessions, with no automatic sign-in. This catches an orphaned session
after both tabs sign in again. The separate localhost browser, if opened, keeps
its own session. The row has no acknowledge button. The catalog's
`dashboard-finished-turn` capture also records a panel consumer's acknowledgment
and positive read evidence; the browser suite separately checks a synthetic
Nanoleaf consumer acknowledgment.

A capture step seeds its run afresh, which restarts the runtime and ends the browser's session: the page then says so
and offers **Sign in again**.

A browser opens a module's page after it signs in from the run's own origin: a page there that posts `{}` to
`/api/v2/browser/session` with `bunny-request: 1` gets the session cookie, and `/modules/sign/preview` then shows the
sign's page and its preview. Without the cookie the page answers 401.

## Checks

`npm run test:runtime:verify:built` judges every capture step through `runCaptureStep` on runs it starts without a user
manager, and starts each negative control. Each catalog capture and negative control has a separate named test with
a five-minute limit and a newly seeded run. Tests remain serial; the capture step's own limits and the 45-minute limit
of each CI job below also apply. Adding a scenario does not consume another scenario's test budget, and a
failed or cancelled case is reported by name. `BUNNY_CAPTURE_SHARD=<index>/<count>` runs one share of the capture cases;
packaged release qualification splits them between two parallel jobs this way. Unset, every case runs. The suite tests
the supervisor's stop, crash restart, restart serialization, orphan handling and harness API, and the follow query: the
supervisor's route, a clean restart and a killed runtime, and the
pure query's cases with their negative controls. It also tests the guard's reach in every thread and child process,
that `build-current` watches every source the run loads, that health fails once a module fails in a run and passes an
expected refusal, that the harness's refusals come from the registry, a malformed or oversized body included, and that
neither the run adapter nor a failed step's detail in a capture's proof quotes an exception's text.
Its lifecycle tests drive real transient units through the wrapper and skip with a printed reason where there is no
user manager (#873). See [Runtime verification runs](../../../docs/development.md#runtime-verification-runs).

Hosted CI splits the suite the same way, into two jobs on separate runners that the selected checks gate both requires
(#1676). Runtime verification captures runs `npm run test:runtime:verify:captures:built`: capture shard `1/2` of
`steps.test.js`, which also holds that file's tests outside the capture loop. Runtime verification runs
`npm run test:runtime:verify:rest:built`: the other verification files serially, then capture shard `2/2`. Together they
run each test once. `npm run test:runtime:verify:built` still runs the whole suite in one process for local use.
