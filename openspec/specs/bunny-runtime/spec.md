# bunny-runtime Specification

## Purpose
Define the B.U.N.N.Y. runtime process under ADR 0012: health with zero modules, the fixed module list with manifests and the API version check, each module's own configuration, secrets and private folder from one private configuration file, the module context, failure isolation, private state and the event-loop lag check. Its shipped list starts with the agent-session core, the one owner of agent sessions, with its store and extension point. With `--edge` it serves its gateway: the SDK's remote transport to remote parts, the `/api/v2` routes, MCP, the modules' pages and browser sign-in, for the client credentials its configuration file's edge section names and for browser sessions, each with the old Hub's scopes; with `--simulate` it builds its modules with simulated transports. Its tests hold the fixture modules, which pass the module test kit, the fixture core with stand-in parts, and the runtime's scenario catalog with its in-memory harness, and its disposable verification runs run that catalog against the runtime itself. It is source that later stories add modules to; it claims no installation or device behavior.

## Requirements

### Requirement: Start and serve health with zero modules

The runtime SHALL start with the fixed module list shipped in its code, and SHALL NOT load modules any other way. The shipped list SHALL hold the agent-session core first, then the device modules, the playback module (`runtime-playback`), the LIFX module (`lifx-module`, Hub #928), the Tidbyt module (`runtime-tidbyt`, Hub #930), the Pixoo module (`bunny-pixoo-module`, Hub #843), the Nanoleaf module (`nanoleaf-module`, Hub #844) and the Codex Desktop module (`runtime-codex-desktop`, Hub #926) so far, and the runtime SHALL also run with no module at all. Without a configuration file, the runtime SHALL refuse each shipped module that takes one, as "Module configuration" requires, with `not-found`, show it `refused` in health, and run the others. It SHALL serve `GET /api/runtime/v1/health` on the loopback address at a configured port, where 0 picks a free port. Health SHALL answer 200 with a `runtime-health/1.0` document while the process serves: `status` `ok` when every module runs and the lag check, if any, is active, and `degraded` otherwise; the supported module API version, the start time, uptime, the process's memory, the lag check's status; and one entry per module with its name, API version, state, `healthy`, its count of sync restarts, `serves` with the families it serves through sync while it serves any (Hub #967), and, when refused or failed, a reason whose code comes from the 2.0 error registry. The server SHALL answer only a request that names it as its host, `127.0.0.1:<port>` or `localhost:<port>` in any letter case with the exact port, or an authenticated request for the optional home-Wi-Fi or private HTTPS origin described under "Runtime gateway callers"; neither proxy entry SHALL serve health; a health request SHALL also carry no `Origin` and no `Sec-Fetch-Site` other than `none`. Any other request SHALL answer 403 with the shared error body and code `forbidden`. Without an edge, every other method, path or query SHALL answer 404 with the shared error body and code `not-found`; with one, the gateway SHALL serve every other route (see "Simulated modules and the SDK edge" and "Runtime gateway callers"). Stopping the runtime SHALL stop every module and close the health server; stopping again SHALL return the same result. In the service process, SIGTERM or SIGINT SHALL stop every module and exit 0. The entry point SHALL catch both signals before the rest of the runtime loads: a signal while it loads SHALL exit 0 before anything is created, and a signal while modules start SHALL stop them once their starts settle, without a ready line.

#### Scenario: Zero modules
- **WHEN** the runtime starts with no modules on port 0
- **THEN** health on a loopback port answers 200 with schema `runtime-health/1.0`, status `ok`, module API version `1.3`, positive memory figures and no modules

#### Scenario: Another route
- **WHEN** a client sends GET to `/`, POST to the health path, GET with a query string or GET to another version's path
- **THEN** each answers 404 with `{"error": {"code": "not-found", "retryable": false, "detail": "no such route"}}`

#### Scenario: A request that does not name the listener
- **WHEN** a request names another host, omits the port, carries an `Origin`, or carries `Sec-Fetch-Site` `cross-site` or `same-origin`
- **THEN** it answers 403 with `forbidden`, as does one naming another port, while requests naming `127.0.0.1:<port>` or `localhost:<port>` in any letter case, with or without `Sec-Fetch-Site` `none`, answer 200

#### Scenario: Sync restarts in health
- **WHEN** a module's sync copy overflows a buffer of one while its handler is stalled, and restarts its sync
- **THEN** that module's health entry counts one sync restart, another module counts none, and the module keeps running

#### Scenario: Stopping
- **WHEN** the runtime stops, and stops again
- **THEN** the health server no longer accepts connections, and the second stop resolves

#### Scenario: The shipped process
- **WHEN** the shipped entry point runs with `--port 0` and a private state directory
- **THEN** it writes a `runtime.ready` line with its URL, health is `degraded` and lists the core running at module API `1.3` and each shipped device module, the playback, LIFX, Tidbyt, Pixoo, Nanoleaf and Codex Desktop modules, at the module API version each declares, `refused` with `not-found`, because the process has no configuration file, the records name each refusal, and SIGTERM stops it with exit status 0

#### Scenario: A signal while the runtime loads
- **WHEN** SIGTERM or SIGINT arrives while the entry point still loads the runtime, whether loading turns the event loop or blocks it
- **THEN** the process exits 0 with no ready line, and the state directory was never created

#### Scenario: The entry point loads through its launcher
- **WHEN** the built entry point is read
- **THEN** its only static import is the launcher

#### Scenario: A signal during startup
- **WHEN** SIGTERM or SIGINT arrives while a module's start is still running
- **THEN** the process stops that module once its start settles, writes no ready line and exits 0

#### Scenario: Malformed arguments
- **WHEN** the entry point runs without `--port`, with a port that is not an integer from 0 to 65535, a lag limit that is not a positive integer or an unknown option
- **THEN** it exits with status 2 and a usage line

### Requirement: Module manifest and API version

Each module SHALL declare a manifest with a name and the module API version it was written for, and SHALL be written against the module API in `@jimmie-potts/sdk`. The runtime SHALL refuse, and never start, a module whose name is not lowercase letters and digits with single hyphens of at most 64 characters, whose name another module already has, whose `apiVersion` is not `<major>.<minor>`, whose API version has another major version or a newer minor version than the runtime's, `1.3`, or whose pages, content, tools or settings the SDK's `checkContributions` refuses: a module written for `1.0` or `1.1` that declares any of them, a page ID that is not distinct or is `content` or `assets`, an interactive page or trusted asset declared before API 1.3, a tool whose input allows other members, settings without `configure`. It SHALL also refuse a module whose tool schemas do not compile as strict JSON Schema 2020-12, or whose tool takes an argument named `deviceId`, `controllerId`, `url`, `ip`, `path`, `credential` or `authorization`, which the MCP gateway keeps. A refused module SHALL get no participant on the bus, and health SHALL list it as `refused` with the reason. The other modules SHALL start.

#### Scenario: An incompatible module is refused
- **WHEN** modules declare API versions `2.0`, `1.4`, `0.9`, `one`, `1.3` and `1.0` to a runtime that supports `1.3`
- **THEN** only the `1.3` and `1.0` modules start, health is `degraded` with status 200, the first three are `refused` with `unsupported-version` and the fourth with `invalid-request`, and a request to a key the refused module would answer is `unavailable`

#### Scenario: Version matching
- **WHEN** a module's API version is compared with a runtime's `1.3`
- **THEN** `1.3`, `1.2` and `1.0` match, `1.4`, `2.0` and `0.2` are `unsupported-version`, and `1`, `1.0.0`, `v1.0`, `01.0`, `1.x` and an empty version are `invalid-request`

#### Scenario: Malformed and duplicate names
- **WHEN** two modules share a name, or a module's name has uppercase letters, an underscore, a leading or trailing hyphen, no characters or more than 64
- **THEN** the first module with a valid name runs, and each other one is `refused` with `invalid-request` and never started

#### Scenario: Contributions the runtime would not serve
- **WHEN** a `1.1` module declares a page, a `1.2` module names a page `content`, another declares settings without `configure`, and a fourth declares a valid page
- **THEN** the first three are `refused` with `invalid-request` and a fixed detail naming the problem, and the fourth runs

### Requirement: Module context

The runtime SHALL call each module's `start` with a context that gives the module:
- its own participant on the one shared bus, with source `bunny/modules/<name>`, or `bunny/core` for the module named `core`, including `publishMessage`;
- a logger whose records have the one module scope, `bunny.module`, carry the module's name in the attribute `bunny.module`, and carry the trace ID, span ID and flags of a given trace context;
- tracing that starts a span in a given parent's trace, or a new trace without one;
- the runtime's clock and a scheduler on the runtime's scheduler, which also run the bus's `time`, `expiresat` and request deadlines;
- worker threads that the runtime terminates when the module stops;
- the module's own SQLite file, `modules/<name>.sqlite` in the runtime's private state directory, opened with `node:sqlite` on first use as the SDK's `openModuleDatabaseFile` opens it: with exclusive locking, so the module keeps the file to itself while it runs and SQLite makes no `-shm` file, and in WAL mode at `synchronous = FULL` with foreign keys on, so each commit is durable when it returns; mode 600 like its `-wal` file, and kept across restarts;
- the configuration its manifest's `configure` returned from its own section of the configuration file, or undefined for a module without `configure` (see "Module configuration");
- `secrets.read(name)`, which reads only a secret file that the module's own section names, as "Module configuration" requires;
- `files()`, the absolute path of its own private folder, `modules/<name>/` in the state directory beside its SQLite file, created with mode 700 on first use and kept across restarts;
- `workers.call(file, request, {timeoutMs, signal?, transferList?})`, a bounded worker call as `bunny-sdk` "Bounded worker calls" requires, with its deadline on the runtime's scheduler;
- an abort signal that aborts when the module stops.

A scheduler delay SHALL be an integer from 0 to 2147483647; any other SHALL throw `RangeError`. A worker the module starts with its own `env` SHALL keep the process's `NODE_OPTIONS`, before the module's own and only once, so that what the process preloads, such as a verification run's network guard, also loads in it. A failed worker call SHALL reject only that call and SHALL NOT fail the module. Once the module's stop begins, its participant, scheduler, workers, database, folder and secrets SHALL refuse use with `invalid-state`, and its running worker calls SHALL end as `uncertain-result`, while its configuration, logger, tracing, clock and signal SHALL keep working, so that its `stop` can still log. Log records SHALL be diagnostic-contract records, as "Diagnostic-contract log records" requires, at `info` and above by default.

#### Scenario: Log records name the module and the trace
- **WHEN** a module logs at each level with fields and a span from `trace.span(parent)`
- **THEN** the debug record is dropped at the default level, the others carry their severity, the scope `bunny.module` and the `bunny.module` attribute, which the module's fields cannot replace, as `bunny.provenance` cannot be replaced either, and the record with the span carries the parent's trace ID and the span's own span ID

#### Scenario: Deadlines follow the runtime's clock
- **WHEN** the runtime runs on an injected clock and scheduler and a module requests with a 1000 ms timeout from a blocked responder
- **THEN** the command's `time` and `expiresat` come from that clock, the request stays pending while real time passes, and it resolves as `uncertain` when the injected scheduler reaches the deadline; the module's timers fire and cancel on the same scheduler

#### Scenario: The module's own database
- **WHEN** a module writes to its database, the runtime stops, and a runtime on the same state directory starts the module again
- **THEN** the file is `modules/<name>.sqlite` with mode 600 in a mode 700 directory, with exclusive locking and in WAL mode at `synchronous = FULL` with foreign keys on, its `-wal` file has mode 600 and there is no `-shm` file, another connection cannot read it while the module runs, a second open in the same process is refused and another process is still refused after it, the second start reads the row, and a module that never asks has no file

#### Scenario: A worker thread
- **WHEN** a module starts a worker thread and messages it
- **THEN** the worker answers

#### Scenario: A prepared message
- **WHEN** a module publishes a message and then publishes the same message again with `publishMessage`
- **THEN** another module receives it twice, the same message with its `id` and `time`

#### Scenario: A module's own configuration, secrets and folder
- **WHEN** two modules each have a section naming their own token file, and one of them reads its token and asks for a secret only the other's section names
- **THEN** each gets only its own section as its configuration and its own token without the trailing line break, the other's secret is `not-found`, and each folder is `modules/<name>/` with mode 700

#### Scenario: A worker call
- **WHEN** a module calls a worker that answers, one that never answers with a 2000 ms deadline on an injected scheduler, and one that throws, then the runtime stops during a fourth call
- **THEN** the first resolves with the worker's reply, the second rejects with `uncertain-result` when the injected scheduler reaches the deadline, the third with `uncertain-result`, the module keeps running, the fourth rejects with `uncertain-result` at the stop, and a call after the stop with `invalid-state`

#### Scenario: A worker with its own environment
- **WHEN** the process has `NODE_OPTIONS` and a module starts workers with an `env` without it, with another value, and with the same value
- **THEN** each worker sees the process's value, before the module's own and only once

### Requirement: Failure isolation

Under ADR 0012's policy A, a module SHALL handle its device's errors and timeouts itself, as outcomes and device state, so they do not stop it. An error that escapes a module SHALL stop only that module, and health SHALL show it `failed` until the runtime restarts; the runtime SHALL NOT restart it. This covers a start that throws, rejects or outlasts the start deadline; a subscription handler or responder that throws; a scheduled callback that throws or rejects; an uncaught error in the module's worker thread; and an error that escapes to the process from the module's own async flow. A refusal or failure SHALL be logged with the module, its 2.0 registry code in `bunny.code`, where it arose in `bunny.phase` (`manifest`, `start`, `handler`, `timer`, `worker` or `async`), the error's type and, when it is an identifier, its code. A problem in a module's stop SHALL be logged with the module and `bunny.phase` but no registry code: a participant close or `stop` that outlasts its deadline (`handlers` or `stop`), a `stop` that throws (`stop`, with the error's type and code), and an error after the module stopped (where it arose, with the error's type and code). As the diagnostic contract requires, a record SHALL NOT hold the reason's sentence, the raw message or the stack. A refusal of a malformed name SHALL leave the name out. A dropped delivery SHALL NOT fail its module: a subscription's first drop SHALL be logged at once, then the drops that go on SHALL be logged once a minute with their count, and a minute without drops SHALL end that, so that the next drop is logged at once.

To stop a module, the runtime SHALL abort its signal, cancel its timers and close its participant, which settles the module's own pending requests, closes its sync copies and owners and waits only for its own running handlers; then it SHALL call the module's `stop` once, terminate its workers and close its database. The participant's close and `stop` SHALL each be bounded by the stop deadline, so `stop` runs after a close that timed out while a hung handler may still run. The whole stop SHALL run in the module's own async flow, whichever flow noticed the failure, so that an error its abort listeners or cleanup throw or reject belongs to that module. A module's stop SHALL NOT wait on another module's handler. The other modules SHALL keep working. An error that escapes to the process from code outside every module SHALL be logged as `runtime.failed` and SHALL exit the process with status 1. The core is the one owner of agent sessions, so its failure SHALL end the runtime: the service process SHALL log `runtime.failed` with `error.code` `core-failed` and exit with status 1, so the service manager restarts it whole.

#### Scenario: A handler throws
- **WHEN** a module's subscription handler throws
- **THEN** health shows it `failed` with `internal` and "a handler threw", its record carries `bunny.code` `internal` and `bunny.phase` `handler`, its stop runs once, its subscription receives nothing more, a request to its responder is `unavailable`, and another module still answers requests

#### Scenario: A start fails or times out
- **WHEN** one module's start rejects, another's throws and a third's never finishes, as when it waits on something that never answers
- **THEN** the first two are `failed` with "start failed", the third is `failed` with `unavailable` after the start deadline, each is stopped, and another module runs

#### Scenario: A scheduled device call times out
- **WHEN** a module's scheduled callback rejects with a `TimeoutError` from its device call that the module did not handle
- **THEN** the module is `failed` with "a scheduled callback failed", and the log names the `TimeoutError`

#### Scenario: A worker or an escaped error
- **WHEN** a module's worker thread throws, or an error escapes from a continuation the module started
- **THEN** that module is `failed`, and an error raised outside every module is not attributed to any module

#### Scenario: Errors escape a running process
- **WHEN** in a runtime process one module throws from its own timer and another leaves a rejected promise unhandled
- **THEN** both are `failed` with "an error escaped the module", a third module keeps running, health keeps answering, and SIGTERM still exits 0

#### Scenario: The runtime's own error
- **WHEN** an error escapes to the process from code outside every module
- **THEN** the process writes a fatal `runtime.failed` record with the error's type and code, without its message, and exits with status 1

#### Scenario: No raw error message in the log
- **WHEN** a module's responder throws an error with a code whose message quotes a URL with a token
- **THEN** the failure record carries the error's type and code, and no record holds the token

#### Scenario: Abort listeners that fail
- **WHEN** modules whose abort listeners throw, or leave a rejected promise unhandled, are stopped after a handler error, after a failed start and by the runtime's stop
- **THEN** each error stays with its own module, the module that published the failing handler's message keeps running, no `runtime.failed` record is written and SIGTERM exits 0

#### Scenario: Dropped deliveries
- **WHEN** 1100 messages reach a subscription whose handler is stalled, ten more drop in the second minute, the third minute is quiet, and one more drops after it
- **THEN** one `runtime.delivery.dropped` record is written at once with a count of one, one at the first minute's end with the later drops, the ten wait for one record at the second minute's end, the quiet minute writes nothing, the drop after it is logged at once, every message is either delivered or counted, and the module keeps running

#### Scenario: A sync begun in a failed start
- **WHEN** a module begins a sync of ten families and its start then throws
- **THEN** once the module has stopped, a burst on every family queues nothing for it and no drop is logged

#### Scenario: Stop never waits on another module
- **WHEN** a module fails while its own handler awaits a request to another module whose responder is blocked
- **THEN** that request resolves as `uncertain`, the failed module's stop runs while the other responder is still blocked, and the other module stays running

#### Scenario: A handler that never finishes
- **WHEN** the runtime stops while a module's own handler never finishes
- **THEN** the stop completes within the stop deadline, the module is `stopped`, its `stop` ran once and the timeout is logged

#### Scenario: Nothing left behind
- **WHEN** a module with a pending timer, an open database and a worker thread fails
- **THEN** its signal is aborted, no timer of the module or of the runtime's deadlines remains, the timer never fires, its database is closed, its worker exits, its participant refuses calls, its context refuses timers, workers and the database with `invalid-state`, and its logger, tracing and clock still work

#### Scenario: The core fails
- **WHEN** the shipped runtime's core cannot read its store, or another runtime on the same state directory holds the core's lease
- **THEN** the core is `failed` in its start, the process writes `runtime.failed` with `error.type` `RuntimeError` and `error.code` `core-failed` and exits with status 1 without a ready line, and a runtime that already held the lease keeps serving

### Requirement: Private runtime state

The runtime SHALL keep its state in one directory, created with mode 700 when missing. It SHALL refuse to start with a relative path, a path under `/mnt`, a path inside a Git checkout, a path with a link anywhere along it, a file, or a directory that others can open, before it serves health or starts a module. It SHALL check the whole path before it creates anything, and SHALL NOT create anything through a link. A refusal SHALL say why, and the service process's `runtime.failed` record SHALL carry its stable `error.code`: `state-dir-relative`, `state-dir-mount`, `state-dir-checkout`, `state-dir-link`, `state-dir-not-directory` or `state-dir-not-private`. The same rules SHALL apply to the private files the runtime reads, the configuration file and the modules' secret files: an absolute path off `/mnt`, no link anywhere along it, outside every Git checkout, and a regular file with one link and no permission for group or others, owned by the runtime's user, within a size bound, 1 MiB for the configuration file and 64 KiB for a secret file. The runtime SHALL open such a file without following a link at its last part, and SHALL then refuse it unless the file it opened is the one at that path: on Linux as `/proc/self/fd` shows, refusing when that cannot be read; off Linux, where there is no procfs, by checking again that the path's directories are reached without a link and that the opened file is the one the path names by device and inode, so that a directory along the path swapped for a link after the checks is refused too, while a swap made and undone between the open and that check is not seen. It SHALL check the opened file itself, so that a file swapped in between is checked as well. A file the runtime's user may not read, or one under a directory it may not search, SHALL count as not private. A module's private folder, `modules/<name>/`, SHALL be created with mode 700, and the runtime SHALL refuse with `module-folder-not-private`, and never create anything through, a `modules` directory or folder that is a link, belongs to another user or that others can open. Other refusals the runtime makes itself SHALL carry codes too, such as `posix-host-required` and `port-invalid`, and a Node error SHALL keep its own, such as `EADDRINUSE`.

#### Scenario: A missing directory
- **WHEN** the state directory and its parents do not exist
- **THEN** the runtime creates it with mode 700 and starts

#### Scenario: An unsafe directory
- **WHEN** the state directory is below a `.git` directory or a `.git` worktree file, has group permissions, is relative or is reached through a symbolic link
- **THEN** the runtime refuses to start and says why

#### Scenario: Nothing created on a refused path
- **WHEN** the state directory's missing parts lie under a link, under a link into a Git checkout, or inside a Git checkout
- **THEN** the runtime refuses and creates nothing, in the link's target or in the checkout

#### Scenario: A dangling link or a file
- **WHEN** the state directory is a dangling link or lies under one, or is a file or lies under one
- **THEN** the runtime refuses, saying the path goes through a link or is not a directory, and creates nothing

#### Scenario: The journal says why
- **WHEN** the shipped entry point runs with a relative state directory, one under `/mnt`, one inside a Git checkout, one through a link, a dangling link, a file or a directory others can open
- **THEN** each exits 1, and its `runtime.failed` record carries `error.type` `RuntimeError` and that refusal's `error.code`; a health port already in use gives `EADDRINUSE`

#### Scenario: A Windows mount
- **WHEN** the state directory is `/mnt` or under it
- **THEN** the runtime refuses, saying it must not be on a Windows mount, and creates nothing there

#### Scenario: A configuration or secret file the runtime cannot trust
- **WHEN** the configuration file or a module's secret file is a link, lies under a linked directory, is readable by others, has a second link, has no read permission for the runtime's user, is over its size bound, lies inside a Git checkout or under `/mnt`, or is a directory
- **THEN** a configuration file refuses the runtime's start with its code and a secret file refuses its module, each before anything starts and without quoting the file

#### Scenario: A directory swapped for a link during the read
- **WHEN** a directory along a private file's path is renamed and replaced by a link to another private file's directory after the path's checks and before the open
- **THEN** the read is refused as a link and returns nothing of the other file

#### Scenario: A file under a directory the runtime cannot search
- **WHEN** a module's secret file, or the configuration file, lies under a directory with no permissions for the runtime's user
- **THEN** the module is `refused` with `forbidden`, and the runtime refuses to start with `config-not-private`, not a bare `EACCES`

#### Scenario: A module folder that is not private
- **WHEN** a module's folder or the `modules` directory is a link, or the folder has mode 755
- **THEN** `files()` throws `module-folder-not-private`, and nothing is created in the link's target

### Requirement: Event-loop lag check

The runtime process SHALL detect an event loop that stays stuck for the lag limit, 10 s by default, and SHALL make the service manager restart the whole runtime: a watchdog thread SHALL write a fatal `runtime.stuck` record with the runtime's resource to stderr and kill the process with SIGKILL, which a systemd unit with `Restart=on-failure` restarts. The thread SHALL load the diagnostic contract's pure entry point but never the SDK, and SHALL kill the process even when it cannot write the record. A busy spell shorter than the limit SHALL NOT stop the process. Time in which the watchdog itself did not run, because its wait overran, SHALL NOT count, so a pause of the whole process SHALL NOT restart it; a main thread still stuck SHALL be caught once the watchdog has been awake for the limit. A watchdog thread that ends without being asked SHALL be logged, and health SHALL then show the lag check `stopped` and the runtime `degraded`.

#### Scenario: A stuck event loop
- **WHEN** a module's code blocks the event loop for good, with a lag limit of 300 ms
- **THEN** health answered before the block, the process is killed with SIGKILL within seconds, and stderr holds a fatal `runtime.stuck` record naming the limit, which passes the contract's validator and carries the same resource, environment included, as the process's `runtime.started`

#### Scenario: A stuck process whose stderr is closed
- **WHEN** a module blocks the event loop for good, with a lag limit of 300 ms, in a process whose stderr has no reader
- **THEN** the watchdog cannot write its record and still kills the process with SIGKILL

#### Scenario: A paused process
- **WHEN** the watchdog's wait overruns by 3 s because the whole process was paused, and it checks before the main thread's next beat
- **THEN** the paused time is not counted and the process is not killed; when the process is stopped with SIGSTOP for 3 s and continued, it keeps serving health

#### Scenario: Stuck through a pause
- **WHEN** the main thread stays stuck before and after a 10 s pause
- **THEN** the watchdog counts only the time it was awake, and still reaches the limit

#### Scenario: A watchdog that stops
- **WHEN** the watchdog thread ends without being asked
- **THEN** a `runtime.watchdog.stopped` error record names its exit code, health shows the lag check `stopped` with its limit and the runtime `degraded`; a runtime without a lag check shows it `off`, and one stopped on purpose logs nothing

#### Scenario: A short busy spell
- **WHEN** a module blocks the event loop for 150 ms with a lag limit of 1000 ms
- **THEN** the process keeps serving health and exits 0 on SIGTERM, with no `runtime.stuck` record

### Requirement: Fixture module

The runtime's tests SHALL hold a fixture module, a simulated lamp that later stories use as their stand-in device module, a consume-only fixture chime, a configured fixture sign, and the fixture core: the real core with stand-in parts. A module that reaches a device SHALL be created by a factory that takes the device's transport, `create<Name>Module({transport})`, with no manifest slot or registry for transports; the lamp (`createLampModule`) and the chime (`createChimeModule`) SHALL show the convention with simulated transports that keep their state when the runtime restarts.

The lamp SHALL serve its lamps through sync, copy the core's mode and sessions, switch a lamp on its command family `lamp-switch`, on `bunny.cmd.lamp-switch.<lamp>`, named as ADR 0012 names commands so the core's action route reaches it, refuse an unknown lamp with `not-found` and switching on in quiet mode with `invalid-state`, and report each switch through its outbox: the lamp's state, an occurrence and the outcome, which its outbox forgets once the core acknowledges it. It SHALL accept a command whose `requestId` it already handled from the same source without acting or reporting again. When its lamp cannot be reached, its outcome SHALL be `failed`, with evidence `none` and the `unavailable` error. Its indicator SHALL show whether a session waits for a person. The chime SHALL ring once for each approval prompt in the sessions it copies, keeping what it rang in its own SQLite file across restarts. Both SHALL pass the module test kit.

The sign (`createSignModule({transport})` with `SimulatedSigns`, Hub #919) SHALL stand in for a device module with settings, a secret and private files. Its `configure` SHALL take a greeting, its signs' IDs and addresses, and its token's file as `secrets.token`, and SHALL name the signs as its devices. Its start SHALL read its token, keep its layout in its private folder and serve its signs' availability through sync, and SHALL return without reaching a sign. It SHALL then reach each sign on the runtime's scheduler with a deadline, to show the greeting it rendered with a worker call and the token: a sign that does not answer SHALL be `unavailable` and tried again with capped backoff, never a module failure, and one that shows the greeting SHALL be `available`. A render that fails, past its deadline included, SHALL be reported against the sign, once per run of failures with its registry code, and tried again, leaving the sign's availability as it was, never a module failure. It SHALL log each change of availability once, not each attempt. It SHALL pass the module test kit, policy A's check included.

The fixture core SHALL be the real core, with its tracker, history and outcome acknowledgment (Hub #782), and stand-in parts that join it through its extension point. They SHALL serve the mode, until Hub #924, and derive their rows from each tracked action's change, in the tracker's own transaction: until Hub #923's history read API, a readable copy of what history recorded of each action, a `stand-in-history` entry for each outcome the tracker took, by its source, and for each result an action reached without one, by the core; and until Hub #923's inbox, one `inbox-item` operation for each failed or uncertain action, which a later result never removes. The core SHALL serve the inbox and history families through sync with its sessions.

#### Scenario: The lamp passes the kit
- **WHEN** the runtime's tests run the module test kit on the lamp and on the chime
- **THEN** every check passes

#### Scenario: Under the runtime
- **WHEN** the runtime hosts the fixture core, the lamp and a requester, and the requester switches a lamp on
- **THEN** the request is accepted and the core takes the outcome once; in quiet mode the request is refused with `invalid-state`

#### Scenario: A kill between commit and publish
- **WHEN** the runtime process is killed after the lamp commits a switch and before it publishes anything, then started twice on the same state directory without the requester
- **THEN** at the first restart the lamp sends its state, occurrence and outcome, the core takes the outcome exactly once and acknowledges it, and the lamp forgets it; the second restart sends nothing; and the lamp never receives the command again

#### Scenario: A duplicate command
- **WHEN** a requester sends a lamp command again with the `requestId` the lamp already handled
- **THEN** the lamp accepts it, the device switches once and the core's history holds one outcome for it; through the core's dispatcher, the core answers the same action itself and never sends it again

#### Scenario: A lamp that cannot be reached
- **WHEN** the lamp's device fails a switch
- **THEN** the command is accepted, the outcome is `failed` with evidence `none`, and the core holds it in history and as a failed inbox operation

#### Scenario: A chime restart
- **WHEN** the runtime restarts while an approval prompt the chime rang for still waits
- **THEN** the chime does not ring for it again

#### Scenario: The sign passes the kit
- **WHEN** the runtime's tests run the module test kit on the sign with its section, its synthetic token and an instance whose sign never answers
- **THEN** every check passes, the offline check included

#### Scenario: A render that fails
- **WHEN** every render the sign asks for ends without a reply
- **THEN** the sign module keeps running, logs one `operation.failed` for the sign with `bunny.code` `uncertain-result`, publishes no availability and never reaches the sign

#### Scenario: A sign that is offline at start
- **WHEN** the runtime starts the sign from a private configuration file while its sign never answers, and the sign later comes online
- **THEN** the sign module is `running` and health `ok` once the starts settle, it reports the sign `unavailable` and stays running, then `available`, the sign shows `HELLO` with no refused token, its layout is in `modules/sign/layout.json`, and no record, message or health holds the token

### Requirement: Scenario catalog and in-memory harness

The runtime's tests SHALL keep one scenario catalog of seeds and named steps: actions, expectations within a time bound and observations that hold for a while. A seed SHALL name the modules to start, built by their factories with simulated transports, the families a reader copies, when it configures modules, each one's section, and the modules the runtime should refuse. A harness SHALL refuse to start a scenario in which any other module is unhealthy. Each execution adapter SHALL write a seed's sections, as an installer would, into a private configuration file with a private token file per module holding a synthetic token, and the edge's section with a credentials file that grants each part the catalog's `GRANTS` under a run-generated token's digest, and SHALL start the runtime with it. The harness contract SHALL include a `gateway` call that reaches the runtime's gateway over HTTP, on both transports, as a part with its token, as a browser that a trusted loopback page signed in, as a stranger with a made-up token, or with neither, and a `dispatch` call that sends a device's command as a part through the core's dispatcher on the gateway's action route (Hub #782), which labels a call whose connection the runtime's crash ended `lost`. Every execution adapter SHALL run the same definitions unchanged; a scenario SHALL touch the runtime only through the harness contract, and a transport-specific expectation SHALL be data in the scenario. A failed step SHALL name what it observed and stop the scenario.

The in-memory harness (tier 1) SHALL host a seed's modules in the runtime's module host, on a manual clock and scheduler that also drive the bus, the edge and every remote client. It SHALL mount the runtime's gateway on 127.0.0.1 for each runtime it starts, and SHALL run each scenario twice: with the scenario's parts on the host's bus, and with them reaching it through the gateway's SDK edge with a run-generated credential per part, whose grant the edge enforces. It SHALL be able to crash the runtime between the lamp's commit and its publish and start it again on the same state directory and edge port, to disconnect a part, and to lose the core's next acknowledgment to the lamp on its way. It SHALL never listen on an installed service's port (8765, 8787, 8788, 8791 or 41231), SHALL keep its state in a private directory outside every Git checkout, which it removes afterwards, SHALL keep its tokens out of every log record and message, and SHALL check every message it sees against profile 2.0. `npm run test:runtime:scenarios` SHALL run the catalog, and the Runtime scenario tests CI job SHALL run its `:built` variant after its own fresh build.

The catalog SHALL cover an approval prompt reaching every module, a command with a tracked outcome, a module failing while the others continue, a part reconnecting and syncing, the runtime starting with zero modules, the agent-session core with no device module, a configured module starting while its device is offline and reaching it once it is online, a module whose configuration is invalid refused while the others run, the playback module following the speaker the phone plays to and turning a silent one stale, the Tidbyt module showing agent status and what plays on a simulated cloud with each tile behind its 15-second gate, the gateway's reads and refusals, a token outside its grant refused and a command sent again refused as a duplicate, an operator's approval recovery after a restart, a module's page, content, settings and MCP tool, Pixoo's status dashboard following the core's sessions, a media command to the Pixoo accepted then completed once the media reached it, a Now Playing card for the playback module's presented speaker over the status base and in a whole takeover over the playback base in Free while the song plays on unchanged, the Pixoo starting while its device is offline and recovering once it answers, the Nanoleaf wall following an agent session and taking Work, Quiet and Free with its power and availability in its device record (Hub #844), the dashboard's page and the sessions a browser signed in by a trusted loopback page reads as the hook observes them, with an approval prompt raised and cleared, and a finished turn the dashboard shows unread, by the dashboard policy, until a new turn, positive read evidence or any consumer acknowledgment in the record clears it, never on a timer and never as an inbox item, until its session ends (Hub #922), and the early end-to-end path: a hook observation, the committed session, the simulated device's update, a tracked action, its outcome, history and inbox rows, then sync and read, with the same action sent again, a failed command whose inbox row the reader reads, the deadline answers, a disconnect, a crash-restart and a lost acknowledgment. Every device command in the catalog SHALL go through the core's dispatcher. The deadline answers SHALL follow the SDK on both transports, with the device kind's 5 s reply deadline: a command its handler holds at the deadline is `uncertain-result` and its operation `uncertain` until its late outcome completes it, and one still queued is `expired` and its operation failed, as `bunny-sdk` "Request and respond with expiry" requires. An action whose HTTP call is in flight when the runtime crashes SHALL be labelled `lost` by the harness, which is not an SDK answer: its fate is the tracker's to know. A requester that closes while its command is queued is the SDK's own case, which "One conformance suite for every transport" fixes per transport, since a caller that goes away does not cancel its action.

#### Scenario: Tier 1 in CI
- **WHEN** `npm run test:runtime:scenarios` runs
- **THEN** every catalog scenario passes in process and through the edge, every part reached the runtime through the edge in the remote run, and no message broke profile 2.0

#### Scenario: A duplicate, a disconnect and a crash on both transports
- **WHEN** the end-to-end scenario sends an action twice with one `requestId`, sends one the lamp cannot carry out, holds one past its deadline with another queued behind it, disconnects the reader while the lamp switches, crashes the runtime between the lamp's commit and its publish, and loses the core's acknowledgment of a later outcome
- **THEN** history holds one outcome for the duplicate, the core answered it itself and the device switched once; the held action is `uncertain` and the queued one `expired`, both in the inbox, and the late outcome completes the held one while history keeps both; the failed command's inbox row reaches the reader and survives the restart; the reader syncs again and hears nothing published while it was away; at the restart the lamp republishes its state, occurrence and outcome once, history takes the outcome once and the lamp receives no command; an outcome whose acknowledgment was lost goes out again at the next clean restart, the core takes it as a duplicate, acknowledges it again and keeps one history entry, and the restart after that republishes nothing

#### Scenario: A failed step
- **WHEN** an expectation never holds, an action throws or a held observation breaks
- **THEN** the scenario fails at that step with what it observed, and runs no later step

#### Scenario: Boundaries
- **WHEN** a harness starts
- **THEN** its edge listens on 127.0.0.1 on a port outside the installed services' ports, its state directory is mode 700 and removed afterwards, a state directory inside a Git checkout is refused with `state-dir-checkout`, and its tokens are unique and appear in no log record, edge record or message

#### Scenario: The agent-session core alone
- **WHEN** the core runs with no device module, a hook observes two sessions, an approval prompt raised and resolved, a turn's end and one session's runtime end, the panel acknowledges the finished turn's notice and the operator tries to acknowledge it as the panel, and the runtime restarts
- **THEN** on both transports the reader holds both sessions, hears `attention.raised`, `attention.cleared` with cause `resolved`, `turn.ended` naming the notice and `session.ended`; the finished turn stays on the session record as an unread notice and never becomes an inbox item; the notice is acknowledged by the panel only and the operator's attempt is `forbidden`; and after the restart the finished session keeps its status, with no running work to mark unconfirmed, until a new turn's evidence confirms its work

#### Scenario: An unexpected refusal
- **WHEN** the in-memory harness starts the misconfigured-module seed without its expected refusal, and then with it
- **THEN** the first start fails because the runtime did not start, and the second starts

#### Scenario: Configured modules on both transports
- **WHEN** the configured-module and misconfigured-module scenarios run in process and through the edge
- **THEN** the sign runs while its sign is offline, reports it `unavailable`, then `available` with the greeting shown and no token refused; with an invalid section the sign is `refused` with `invalid-request`, never reaches its sign, and the core still commits a session the reader holds; and in both, no log record, published message, health entry or reader copy holds the synthetic token

#### Scenario: Playback on both transports
- **WHEN** the speaker-playback scenario runs in process and through the edge: the phone plays to the HT-A9, the operator pauses, the phone switches AirPlay to the Move, the operator pauses again, the Move stops answering and answers again, and the Move never answers a later command, which the operator sends twice
- **THEN** the reader's copy of the playback record follows the presented speaker; each pause reaches the presented speaker only and history holds it succeeded with evidence `transmitted`; the silent Move's record turns `stale` with its song kept, a command meanwhile is refused `unavailable` and reaches no speaker, and the module logs one degradation and one recovery; the unanswered command is `uncertain` in history and the inbox, sent again under its request ID it is answered by the core, and the Move hears it once; and no message, reader copy or log record names a speaker's address or carries the synthetic token; every command goes through the core's dispatcher, so the operator's direct request at the SDK edge is `forbidden`; and the reader, whose grant may only read, is refused a playback command with `forbidden`

#### Scenario: The Tidbyt's tiles
- **WHEN** the tidbyt-tiles scenario runs in process and through the edge: the runtime starts with no session and nothing playing over AirPlay, the hook observes a session start and a turn, then an approval prompt, its answer and a second prompt inside the gate, and the phone plays a song to the Move; once the song's card has stood past its gate, the runtime restarts cleanly with the Move answering each call 400 ms late, after the HT-A9; then the phone pauses the song and stops it
- **THEN** the idle start writes nothing to the simulated cloud; the status tile shows the frame the reader's sessions call for, and the burst makes one later push of the latest state, at least 15 seconds after the first; the now-playing tile shows the song's card, which the restart neither removes nor pushes again while the playback record waits for the Move's first read, then the pause marker, behind its own gate, and leaves the rotation when the music stops; after the restart the status tile still shows its waiting session undimmed, since a restart makes only running work unconfirmed, and is not pushed again; the reader holds the Tidbyt's device record from `bunny/modules/tidbyt` with no control; and neither the API key nor the cloud device appears in a log record, message, health entry or reader copy

#### Scenario: The gateway on both transports
- **WHEN** the gateway-reads, grants-and-duplicates, approval-recovery and module-contributions scenarios run in process and through the edge
- **THEN** a part reads sessions on `/api/v2`, through the snapshot read API and through the `core_sessions` MCP tool; a malformed family is `invalid-request`, an unknown one `not-found`, a made-up or missing token `unauthenticated`, a credential or browser session used from another site and a hook reading `forbidden`, and a route of the old Hub `not-found`, logged with its route; a hook's, a reader's and the operator's direct lamp command are `forbidden` and switch nothing, a recovery whose subject names another session than its key is `invalid-message`, and a hook's moment occurrence on a lifecycle key is `forbidden` and heard by nobody; a raw notice acknowledgment sent again is `duplicate-conflict` and the core runs it once; the hook's recovery is `forbidden`, a stale revision `revision-conflict`, and the operator's recovery clears the approval with cause `recovered`; the sign's page, preview, settings and tool are served, the page without a session is `unauthenticated`, and the hook, which may not read, is refused the settings with `forbidden`; and no log record, message, health entry or answer holds a part's token

#### Scenario: The Pixoo on both transports
- **WHEN** the four Pixoo scenarios run in process and through the edge, with a simulated Pixoo and the playback module's simulated speakers
- **THEN** the Pixoo shows the waiting session's two-frame dashboard and then a calm one; an import, a playlist and a start complete, the start accepted at once and completed `transmitted` once the Pixoo shows the media; the presented speaker's song pops up as a card over the status base for ten seconds without dimming, and while it plays on unchanged a whole takeover over the playback base in Free keeps its current card for more than 30 s, until the song stops; and after a restart while the device is offline the module runs with the device `unavailable`, logs one degradation and one recovery, and the device is `available` once it answers

#### Scenario: The Nanoleaf wall on both transports
- **WHEN** the nanoleaf-wall scenario runs the core and the Nanoleaf module with a simulated Lines controller, in process and through the edge, and the reader follows `device`, `nanoleaf-wall` and `nanoleaf-animations` from `bunny/modules/nanoleaf` by name
- **THEN** health lists those three families in the Nanoleaf module's `serves`; the reader's sync of `device` alone from the module holds the wall's record only, and the module runs on; the reader's copy shows the wall available with the power it reported, the working session on a Line and then its finished turn unread; Quiet, Free and Work are accepted with outcomes history records as observed, since a mode is the module's own state, the Lines dim to the Quiet level and play their saved scene in Free; a moment with an unsupported mood and an animation in Work are refused with `unsupported-capability`; the wall switched off in its app shows observed power off; an unanswering wall shows unavailable while the module runs, then available, with one `device.unavailable` and one `device.available` record; Quiet sent meanwhile succeeds as observed and holds nothing, so once the wall answers it shows Quiet and a second session takes a Line; a brightness write whose answer is lost is uncertain in history and shows the wall held and `degraded` until the next mode command, its device record's `held` naming that write's request ID, which is the core's tracked operation with its uncertain inbox item, with the hold logged once; and no record, message, health entry or reader copy holds the synthetic token

### Requirement: Simulated modules and the SDK edge

The shipped module list SHALL be a list of module factories, each of which creates its module with its real device transport or with its simulated one, and, for a module that takes a configuration, gives a section that configures its simulated build with the names of the secrets it needs (Hub #844, #929); with `--simulate`, the runtime SHALL build every module with its simulated transport. With `--edge`, the runtime SHALL serve its gateway (see "Runtime gateway callers") on its health listener, and through it the SDK's remote transport (`RemoteEdge`, #883) under `/api/sdk/v1/`, on the modules' bus. The gateway SHALL serve only once every module's start has settled, and only until the runtime stops: before then, and from the start of a stop until the listener closes, its routes SHALL answer 503 with `unavailable`. Its callers SHALL come from the configuration file's `edge` section and the credentials file it names (see "Edge credentials and their reload"); `--edge` without that section SHALL refuse to start with `edge-config-missing`, before it serves. A credential whose source is the core's (`bunny/core`), a module's (`bunny/modules/<name>`) or the runtime's own (`bunny/runtime/...`) SHALL be refused with `edge-credential-source`, so no remote part can publish as either. No refusal or log record SHALL quote a token. The edge SHALL check remote messages against profile 2.0, the core families, the device families that every device module answers (Hub #918, #928), the modules' own schemas and any families the caller adds, and the runtime SHALL log the edge's connections, disconnections and refusals. As the diagnostic contract requires, a record SHALL NOT hold the raw message or stack: a refusal's record SHALL hold its route, or `other` when the route is none of the edge's, its caller's source if admitted, its code from the 2.0 error registry and, in the diagnostic contract's `bunny.reason`, that code's fixed registered reason (none for `internal` or `uncertain-result`, whose effect may have happened), and never the refusal's detail. The `runtime.started` record SHALL say whether modules are simulated and whether the edge is configured, and a `runtime.edge.serving` record SHALL follow once the gateway serves; both SHALL carry the listener's port, never its URL. Stopping the runtime SHALL close the gateway before it stops the modules.

#### Scenario: A remote part with a grant
- **WHEN** the runtime runs with an edge, the fixture core and a credential for `bunny/parts/reader`
- **THEN** a remote part with that credential's token connects and syncs the core's sessions, one with another token is `unauthenticated`, a call without a token answers 401, the edge's connection is logged with its source, and no token appears in a log record

#### Scenario: Before the modules have started
- **WHEN** a remote part keeps trying to connect with its credential while a module's start is still running
- **THEN** the edge answers 503 with `unavailable` until the start settles, and the same part's next attempt connects; a request with a browser `Origin` and the part's token answers 403

#### Scenario: While the runtime stops
- **WHEN** the runtime is stopping and a module's stop is still running
- **THEN** the edge's stream and calls answer 503 with `unavailable` until the listener closes

#### Scenario: An edge refusal in the log
- **WHEN** a remote part calls a route the edge does not have, sends a malformed call, or calls without a token
- **THEN** each refusal is logged with its route or `other`, its registry code and that code's registered reason, and nothing the caller sent appears in a log record

#### Scenario: A grants file the runtime refuses
- **WHEN** the runtime runs with `--edge` and no configuration file, a configuration without an edge section, or a credentials file that is missing, has mode 644, is a symbolic link or a second hard link, is not JSON, names another schema, holds a digest that is not one, a malformed source, an unknown scope, a credential that names devices, a token two credentials share or an ID used twice
- **THEN** the runtime refuses to start with `edge-config-missing`, `edge-credentials-missing`, `edge-credentials-not-private` or `edge-credentials-invalid`, and the refusal never quotes a token

#### Scenario: A grant that acts as the core or a module
- **WHEN** a credential names `bunny/core`, `bunny/modules/lamp`, `bunny/modules/core` or `bunny/runtime/gateway`, through `startRuntime` or the shipped entry point with `--edge`
- **THEN** the runtime refuses to start with `edge-credential-source`, which the entry point names in `runtime.failed` with exit status 1 and no ready line

#### Scenario: Device commands through the edge
- **WHEN** remote parts send `device-mode-set`, `power-set` and `lifx-color-set` commands to the LIFX module in the catalog's `lifx-bulbs` scenario, through the core's dispatcher on the gateway's action route, and request one directly at the edge
- **THEN** the gateway checks each as its device or module family, the module answers each, and every message the parts see follows profile 2.0; the direct request is `forbidden` for the operator and for a part whose grant may only read; and the reader and the panel both read their `device` records

#### Scenario: Simulated modules
- **WHEN** the shipped entry point runs with `--simulate`, `--edge` and a configuration whose credentials file grants a reader
- **THEN** a remote part with the reader's token reaches its edge, the `runtime.started` record says the modules are simulated and the edge is configured, one `runtime.edge.serving` record follows once every module has started, SIGTERM stops it with exit status 0, no record holds the token, and each module factory builds its simulated module under `--simulate` and its real one otherwise

### Requirement: Disposable verification runs

`npm run -s verify:runtime -- <operation>` SHALL start, inspect, capture, hand off and stop disposable runs of the runtime through `@jimmie-potts/app-verify` without changing it. A run SHALL serve a supervisor that holds the run's simulated devices and runs the runtime from the checkout as a child, through the runtime's own entry with `--simulate`, `--edge`, `--environment test`, `--log-level info`, `--record-spans`, the run's state directory and `--config` with the configuration file the seed wrote under `<data>/config`, owner-only: each configured module's section with token files holding only the synthetic token, or for the shipped run each shipped module's simulated section, and the edge's section with a trusted loopback sign-in, MCP on and the launcher off, since the run's state directory is too deep for its socket. It runs with the shipped module list, or with the fixture modules, whose simulated transports reach the supervisor's devices over the child's IPC channel. The simulated Pixoo SHALL live in the child beside the module that reaches it: the child SHALL report what the Pixoo shows to the supervisor, which SHALL report it with the other devices and start each new child's Pixoo in the mode last set, showing what the last child's Pixoo showed. Each part's credential SHALL be generated per run, with the catalog's grant, into the owner-only credentials file the configuration names, which holds only digests; the parts' tokens, which carry the synthetic prefix `tok_SYNTHETIC835`, SHALL go to an owner-only file of their own for the run adapter, and SHALL never be printed. A runtime child that dies on its own SHALL be started again on the same port and state directory, at most five times within any minute, and its simulated devices SHALL keep their state. Starts and restarts SHALL run one after another, and only the current runtime's own exit SHALL count as a crash. A child whose supervisor dies SHALL stop itself, and stopping a run SHALL end its runtime, its listeners and every process it started. The run's ready line SHALL name the runtime's health page, which the preview card links. The run's readiness and `doctor` SHALL judge the runtime's own health document as the in-memory harness judges a scenario's start: it passes when every module runs, apart from a module the run's seed expects the runtime to refuse, and the lag check has not stopped. Otherwise `start` SHALL keep waiting until its readiness deadline, and `doctor` SHALL report the run's health failed, naming each module that is not as expected with its state and registry code and nothing else from the document. The shipped runtime's negative controls, which give no module sections, SHALL expect every shipped module that takes a section refused. The supervisor SHALL serve a loopback harness API, announced as the run's `harness` endpoint, that answers only local JSON requests naming its listener, drives the simulated devices and the run's controls (hold, release, fail the next switch, fault the chime, set the Pixoo online, offline or silent, refusing with 400 a simulation that names an unknown device, action or field, arm a crash between the lamp's commit and its publish, lose an acknowledgment, end a part's stream at the edge, restart) and reports the run's state, which it SHALL bring up to date with the runtime before it answers, and it SHALL answer a query for one request or trace (see "Following one request in a disposable run"). Its refusals SHALL be the shared error body from the registry with fixed text that never quotes the request: a body that is not JSON, or not an object where one is expected, SHALL be refused with 400 and `invalid-request`, a body over 4096 characters with 413 and `too-large`, and any other failure SHALL be a 500 with `internal` and fixed text that never quotes the error. A run of the shipped runtime SHALL refuse a simulation with 409 and `invalid-state`, because its modules reach simulated devices inside the runtime, and the devices its state reports are the supervisor's, which that run does not use. The supervisor SHALL wait for a stopped runtime's stderr to drain, for at most a second, before it starts the next, so that a clean stop's last record is in the journal. Ending a stream SHALL take only a part's source, `bunny/parts/<role>`. A run adapter SHALL implement the scenario catalog's harness contract over that API and the SDK edge, and SHALL name a failure in what a capture's proof keeps, its reports and each failed step's detail, by the harness's or the step's own fixed text, a refusal's registry code or the exception's type, never by an exception's message, and one capture step per catalog scenario SHALL run it, so every catalog scenario that passes in the in-memory harness passes in a run. A capture step `follow-one-request` SHALL follow one request in each case of the query's proof, and a negative control `control-follow-fails` SHALL fail by expecting to find a request that was never sent. Its disconnect SHALL end the part's stream at the runtime's edge, so the same remote part reconnects and its subscriptions hear of the gap, as in the in-memory harness. A run SHALL never reach an installed service, a port of one, personal state or a device: the boundary checks `simulated-transports`, `no-outbound-connections` and `private-state` SHALL fail the start when a run crosses the boundary, judged from what happened rather than from the runtime's arguments, `doctor` SHALL re-run them, and the negative-control seeds that cross a boundary SHALL be start-only. For `no-outbound-connections`, a guard loaded through `NODE_OPTIONS` into the runtime and into each worker thread and Node process that inherits its environment SHALL refuse every outbound TCP connection and UDP datagram made through Node's network modules before anything leaves, and record each attempt. `private-state` SHALL observe the runtime's home, that nothing exists under its default state directory, that every database the runtime has open is in the run's state directory, and that the credentials and token files are owner-only.

#### Scenario: Start, capture and stop
- **WHEN** a reviewer starts a run with the fixture modules, captures a catalog scenario, reseeds it to `zero-modules` and captures that scenario, then stops it
- **THEN** the preview links the runtime's health page, which answers, each capture passes, `doctor` reports every check passed and both listeners where the receipt says, and `stop` removes the unit, its lease timer and its runtime directory and closes both ports, while proof stays in the proof root and no token appears in a result, card or receipt

#### Scenario: Every catalog scenario in a run
- **WHEN** each catalog scenario's capture step runs on a freshly seeded run without a user manager
- **THEN** every step passes, attaches its scenario result and asserts the boundaries, the `edge-grants` step syncs with the reader's credential and gets `unauthenticated` without one, the negative control fails, and no step's proof or runtime record holds a part's token or the synthetic module token

#### Scenario: A crash in a run
- **WHEN** a crash is armed and a remote part switches the lamp
- **THEN** the remote part's request ends `uncertain-result`, the runtime starts again on the same port, the lamp's outbox republishes its three messages, and the simulated lamp keeps the state it reached

#### Scenario: Boundary crossed
- **WHEN** a run starts the shipped runtime without `--simulate`, a probe module that reaches for the installed Hub's port 8788 with fetch and with `node:http`, or the runtime without `--state-dir`
- **THEN** each run passes readiness, exactly the matching check fails, naming the crossing; the guard refuses both of the probe's attempts before they connect, and the runtime creates its default state directory under the run's private home, where `private-state` finds it

#### Scenario: The guard's reach
- **WHEN** a process under the guard tries `net`, `http.request`, `http.get`, `https.request`, `fetch`, a UDP send and a UDP connect from its main thread and a worker thread, and `http.get` from a child Node process
- **THEN** none connects or sends, each attempt is in the report file, and without the guard the same attempts reach their listeners

#### Scenario: A part's stream dropped in a run
- **WHEN** the harness ends the reader's stream at the edge, and the operator then switches the lamp
- **THEN** the same remote part reconnects, its subscription hears of the gap once, and it hears the switch's outcome; a module's source is refused with 400

#### Scenario: Overlapping restarts
- **WHEN** three restarts are asked for at once
- **THEN** they run one after another, each answers 200, and the run keeps one healthy runtime on its port

#### Scenario: Negative control on a running run
- **WHEN** a reviewer asks a running run to reseed into a boundary negative control
- **THEN** the command is refused with `start-only-scenario` and exit status 2 before anything changes

#### Scenario: Process cleanup
- **WHEN** a run's supervisor is stopped, or killed
- **THEN** its runtime child is gone and both ports are closed; a killed supervisor's child stops itself

#### Scenario: A configured run
- **WHEN** a reviewer starts the configured-module run and captures its scenario, stops it, then does the same with the misconfigured-module run
- **THEN** each capture passes, health shows the sign `running` and then `refused` with `invalid-request`, the runtime started with `--config`, and no capture log, attachment or runtime record holds the synthetic token

#### Scenario: A run follows one request
- **WHEN** a remote part switches the fixture lamp in a run, and the harness is asked for that request's records and spans
- **THEN** the answer holds the bus's admission and reply, the lamp's records and the core's intake, each with the runtime that wrote it, and the request, queue, execute, device and publish spans with their parents, and a clean first runtime shows no gap

#### Scenario: The proof step
- **WHEN** `follow-one-request` runs on a freshly seeded fixtures run, through a lifecycle run's real transient units and on a run started without a user manager
- **THEN** it passes, attaches one answer for the success, the refusal, the uncertain effect, the replayed outcome, the killed runtime, the absent request, the capped query and the trace, and its negative control `control-follow-fails` fails

#### Scenario: A Pixoo run
- **WHEN** a reviewer starts each Pixoo scenario's run and captures its scenario
- **THEN** each capture passes, the harness state reports what the simulated Pixoo shows, the new runtime's Pixoo after a restart shows what the last one showed, and setting the Pixoo offline before a restart starts it offline; a simulation of an unknown Pixoo action is refused with 400 and changes nothing

#### Scenario: Health in a run
- **WHEN** a run of `module-fails-others-continue` starts and its scenario makes the chime fail, and a run of `misconfigured-module` starts
- **THEN** readiness passes at the first start, the first run's health then fails naming the chime `failed` with `internal`, the second run's health passes with its sign refused, and judged against a seed that expects no refusal the same health fails naming the sign `refused` with `invalid-request`

#### Scenario: Harness refusals
- **WHEN** a caller asks the harness for an unknown route, an unknown simulation or a stream that is not a part's, posts a body that is not JSON, posts `null` to drop a stream, or posts a body over 4096 characters
- **THEN** the unknown route is `not-found` with 404, the oversized body is `too-large` with 413, every other answer is `invalid-request` with 400, each is the registry's error body for its code, and none quotes the request

#### Scenario: A step that throws
- **WHEN** a scenario step throws a `SyntaxError` whose message quotes a synthetic token, an SDK refusal, or a failure of the step's own
- **THEN** the step's detail is `threw SyntaxError`, `threw SdkError <code>`, or the step's own text, and neither the attached result nor the failed expectation quotes the token

### Requirement: Diagnostic-contract log records

Every record the runtime writes SHALL be a diagnostic-contract record (`docs/observability-contract.md`) of profile 1.12, built by the contract's `createRecord`, written by default as one JSON line on stderr: `schema_version` `1.12`, the timestamp, the severity pair, a registered event with its static body, the resource, the scope with version `1.0.0`, `bunny.provenance` `source` and only registered attributes. The resource SHALL be service `runtime` in namespace `bunny`, `service.version` the runtime package's version, a neutral `service.instance.id` that the process draws once and that every writer in it and the watchdog thread share, and `deployment.environment.name` from the `--environment` argument: `development` by default, or `test` or `production`; any other value SHALL exit with status 2 and a usage line. The runtime's own records SHALL have scope `bunny.runtime`, and a module's SHALL have scope `bunny.module`. The contract SHALL refuse, and the runtime SHALL drop whole and count, a record with an unregistered event, an event outside its scope or a value outside its registered type; attributes the catalog does not register SHALL be left out, and so SHALL a `bunny.request.id` that its registered pattern refuses, so that the record is kept. A module SHALL log only the events the catalog registers for `bunny.module`. A record SHALL carry a listener's port, never its URL. Beside the stdout ready line, which SHALL stay `{"event":"runtime.ready","url":...}`, the process SHALL write a `runtime.ready` record, and `runtime.stopped` SHALL count the records the writer dropped and its sink lost, with the spans that were invalid, dropped or unfinished at shutdown, or that their sink lost. A sink that throws SHALL lose only its record, and a closed stderr SHALL be ignored, so that neither changes what the runtime or its modules do.

A fault record, `runtime.module.failed`, `runtime.module.refused` with an error, `runtime.handler.failed`, `runtime.module.stop-failed`, `runtime.module.error-after-stop` and `runtime.failed`, SHALL carry the exception's type and code and, through the SDK's `exceptionFields`, its filtered and bounded message and stack with `bunny.exception.redacted_count` and `bunny.exception.truncated`, after each secret the runtime's modules have read is replaced; a record whose exception text still holds such a secret SHALL carry neither text nor the two counts and keep its type and code. A decision or refusal record, `runtime.edge.failed` and `runtime.tracing.failed` SHALL carry the type and code only. An error body, health, history and proof SHALL carry no exception text.

#### Scenario: Every record passes the contract's validator
- **WHEN** the runtime and its fixture modules run in the runtime's tests, in the in-memory harness on both transports, as processes and in a disposable verification run
- **THEN** every record they write passes the contract's validator as its JSON line, every stderr line of a shipped process does too, and each process's records share one instance ID that another process, a restarted one included, does not

#### Scenario: The environment
- **WHEN** the shipped entry point runs without `--environment`, with `--environment production`, or with `--environment staging`
- **THEN** its records carry `development`, then `production`, and the third exits with status 2 and a usage line; a disposable verification run's records carry `test`

#### Scenario: A module's record the contract refuses
- **WHEN** a module logs an unregistered event, one of the runtime's own events, a field the catalog does not register holding a raw message, or a URL in a registered attribute
- **THEN** no record holds the event or the message, the unregistered field is left out of the record that is written, the record with the URL is not written, and the writer counts each record it dropped

#### Scenario: A fault record's filtered text
- **WHEN** a module's responder throws an error whose message quotes a URL with a token parameter and whose code is an identifier, and another module's handler throws an error whose code and message hold a secret the module read from its secrets file
- **THEN** the first module's `runtime.module.failed` record carries its type, code, phase, a message with the token replaced by `[redacted]`, a stack, the count of replacements and the truncation flag, the second's carries its type, phase and a message with the secret replaced and no code, and no record, result or health report holds either secret

#### Scenario: A failing sink
- **WHEN** the sink throws on every record, or the process's stderr is closed
- **THEN** the modules start, answer requests and stop, health answers `ok`, and SIGTERM exits 0

### Requirement: Decision records and recorded spans

The runtime SHALL connect the SDK's `onDiagnostic` on its bus and its edge to its log writer: each bus and edge decision SHALL become one record under the `bunny.runtime` scope, `runtime.<event>`, at the level the SDK set, carrying the work's trace and, as registered attributes, the participant (`bunny.participant`), the routing key (`bunny.routing.key`), `sync <families>` (`bunny.pattern`), the request and message IDs, the outcome, the registry code with its fixed reason, the edge's route, the exception's type (`error.type`) and the attempt count. It SHALL record the bus's spans under `bunny.runtime` and each module's spans from `trace.start` under `bunny.module`, naming the module, through the observability package's `createHostDiagnostics` with tracing on, 100% head sampling that honors a parent's sampled flag, a bounded local span sink and, only with the configuration file's `diagnostics.export.collector`, that adapter's OTLP export to the named Collector (Hub #813). Each finished span SHALL go to `RuntimeOptions.spans`, which is a sink or, as `--record-spans` selects, the state directory's span file, or, without one, to an in-memory buffer of the latest 1,024 that `runtime.spans()` returns with the count of older spans it evicted, oldest first, so a reader can tell an evicted span from one that never arrived. The span file SHALL be a pair of owner-only files in the state directory, `spans.ndjson` and `spans.previous.ndjson`, opened without following a link and refused unless each is a regular file of the runtime's user with one link: each segment SHALL hold at most 512 spans or 2 MiB, the next SHALL replace the one before it, and each SHALL start with a header line that counts the spans let go before it, so the pair holds the latest spans, up to 1,024 and at least 512 unless spans are large, since each segment also rotates at 2 MiB, within the contract's 1,024 records and 4 MiB, and a restarted runtime SHALL continue the same files. When the current segment is missing or empty beside a previous one, as after a kill between starting a segment and writing its header, the next header SHALL say that the count of spans let go is unknown, never 0. A span the file cannot take, including one that cannot start a segment, SHALL be lost and counted like any other span a sink fails to take, and the next span SHALL try again, so that recording resumes once the cause has gone. A runtime without the option SHALL write no span file. Stopping the runtime SHALL stop its modules first and then flush its spans within the contract's one-second bound. A failing log or span sink SHALL NOT change a result, and if the host adapter cannot start, the runtime SHALL run without recorded spans and SHALL write one `runtime.tracing.failed` record at ERROR with only the exception's type.

#### Scenario: A command's records and spans in the runtime
- **WHEN** a module's request to another module is accepted, and a remote part's request is refused by the owner
- **THEN** each makes one `runtime.command.admitted` and one `runtime.command.replied` contract record with its trace, the module's spans and the bus's spans reach the span sink as projected OTLP spans with durations and status, the queue and execute spans are children of the request span, and the device span is the command's child under `bunny.module`

#### Scenario: Tracing that cannot start
- **WHEN** the host adapter refuses to start
- **THEN** the runtime records no spans and writes one valid `runtime.tracing.failed` record at ERROR with `error.type` and never the exception's message

#### Scenario: The in-memory span bound
- **WHEN** a runtime without a span sink records six spans more than 1,024
- **THEN** `runtime.spans()` holds the latest 1,024, oldest first, and counts six evicted

#### Scenario: A failing span or log sink
- **WHEN** the span sink and the log sink throw on everything
- **THEN** every request ends as it does with working sinks, and `runtime.stopped`, when its sink works, counts the lost spans

#### Scenario: A secret in an exception
- **WHEN** a handler, the edge and a device call throw errors whose messages hold `tok_SYNTHETIC123`
- **THEN** no record, span or response holds it, and the edge's `runtime.edge.failed` record carries only the route and `error.type`

#### Scenario: The span file keeps the latest spans within its bound
- **WHEN** a runtime writes more spans than two segments hold, restarts on the same state directory and writes more
- **THEN** the pair holds the latest spans in order, oldest first, no more than two segments of 512 spans or 2 MiB, and the header counts every span let go, so kept and let go account for every span written

#### Scenario: A span file that is not private
- **WHEN** either segment of the span file is a link, has a second hard link or can be read by others
- **THEN** the runtime refuses to start with `span-file-not-private`, before any module starts, and writes nothing through the link

#### Scenario: A kill during a rotation
- **WHEN** a runtime starts after a kill that left no current segment, or an empty one, beside a previous segment, and a reader reads the files
- **THEN** the header says the count is unknown, which the reader reports as unknown and not as 0, and it stays unknown through the rotations after it

#### Scenario: A rotation that fails
- **WHEN** the rename that starts a segment is refused, and then the cause is gone
- **THEN** the spans that came in between are lost and counted, the next span starts the segment, and the spans before and after are kept

#### Scenario: A read during a rotation
- **WHEN** the segments rotate between a reader's read of the previous segment and its read of the current one
- **THEN** the reader reads both again and returns segments that belong together

#### Scenario: Without the option
- **WHEN** a runtime starts without `--record-spans`
- **THEN** it writes no span file and keeps its spans in memory

### Requirement: Records in the scenario catalog

The scenario catalog SHALL assert the runtime's records on both transports: in the end-to-end path, each command's admission and its one ending record at the ADR's level, with its request ID and trace; the refusal of a command with no responder; and, across the crash, the lost acknowledgment and the restarts, exactly one `outcome.published` record for each outcome, so a replayed outcome makes no second record. The in-memory harness SHALL record the bus's and the modules' spans, and its tests SHALL check that no span has a lost parent and that each replayed outcome's publish span links to its stored context without being its child.

#### Scenario: Records on both transports
- **WHEN** the catalog runs in the in-memory harness, in process and through the edge
- **THEN** every scenario passes with its records asserted, and the end-to-end path's spans have no lost parent and link each replay to its original context

### Requirement: Agent-session core

The runtime SHALL host the agent-session core, the module named `core`, as the one owner of agent sessions, with the source `bunny/core`. It SHALL be first in the shipped module list, as a factory whose real and simulated builds are the same, and SHALL register its sync owner, its subscription to `bunny.event.lifecycle.*` and its `notice-acknowledge` responder before its start first awaits, so that a module that syncs from it or republishes to it in its own start finds it listening. It SHALL reduce each `lifecycle` observation with its own session logic in `apps/runtime/src/core/session/`, without a lifecycle 1.x envelope and without `@jimmie-potts/agent-state`'s owner, and SHALL keep each session in its own tables in the core store. Its consumers SHALL be `dashboard`, `nanoleaf` and `pixoo` by default, with their clear-on-new-turn settings.

For each observation it SHALL check the message against profile 2.0, drop a duplicate by `(source, id)`, refuse the same `(source, id)` with other content as `duplicate-conflict`, and apply the observation through its transition, changing nothing for a refused one. Each committed change SHALL publish, as `bunny/core` and in the observation's trace, the `session/3.0` state of every record whose public content changed, a removal with reason `expired` or `retired` for every record removed, and the occurrences `attention-raised`, `attention-cleared` with its cause, `turn-ended` naming the retained notice, and `session-ended` before a runtime end's removals. A finished turn SHALL stay on its session record as a notice and SHALL NOT become an inbox item. A record's revision SHALL be the core's revision of its last published change, one counter for every family the core serves. A new session's generation SHALL be the core revision of the transaction that created it, so a generation is never after its revision and never repeats.

The core SHALL keep each root session's latest host session ID with its record, so it survives a restart, and SHALL never use it as an identity. It SHALL serve `session` through sync at its revision after committing any transition that is due, so one revision always carries one payload. The module test kit SHALL pass for it.

#### Scenario: Sessions from hook observations
- **WHEN** the core runs with no device module and a hook publishes two sessions' observations
- **THEN** health is `ok` with the core running, a synced copy holds both sessions from `bunny/core` in the hook's trace, and the core logs each observation `accepted` with its participant and message ID

#### Scenario: An approval prompt and a finished turn
- **WHEN** a hook observes a turn start, an approval prompt, its resolution and the turn's end
- **THEN** the core publishes `attention.raised`, `attention.cleared` with cause `resolved` and `turn.ended`; the record ends `finished` with no attention and one unread notice; and nothing in the inbox family is published

#### Scenario: A Codex decision while other requests are pending
- **WHEN** the core receives a Codex `attention-resolved` observation with a known turn and request ID
- **THEN** it clears only the unique matching item on that turn, keeps unidentified approvals and other requests, and leaves the selected turn alone. If multiple kinds match, it marks attention ambiguous and clears nothing.

#### Scenario: Occurrences as MAPPING.md names them
- **WHEN** an approval without a request ID is forgotten at its turn's end, a newer turn retires one raised on an earlier turn, and a runtime end retires a session and its subagent
- **THEN** `attention.cleared` names cause `turn-ended`, then cause `turn-retired` with the observation's turn and the item's own turn, and `session.ended` precedes one `retired` removal per record at one revision, which history keeps

#### Scenario: Expiry
- **WHEN** a session has had no lifecycle evidence for 24 hours
- **THEN** the core publishes its removal with reason `expired`, and history keeps its earlier `turn.ended`

#### Scenario: Freshness at five minutes
- **WHEN** five minutes, and then an hour, pass on the runtime's clock without evidence for a working session, and for a session whose turn ended on a question
- **THEN** the core publishes neither (Hub #1947), the working session's work stays confirmed, the waiting session still needs the owner, and the core's next timer is the first session's expiry

#### Scenario: After a restart
- **WHEN** the core restarts on its store holding a working session, a session with a question and a session with an unread finished turn
- **THEN** the working session, and the session whose turn still runs under its question, are published with their running work unconfirmed for the restart, the question's session still needing the owner; the finished session keeps its status and is not republished; the host session ID is kept; and work is confirmed again only by qualifying evidence observed after the start

#### Scenario: Start order
- **WHEN** a module after the core syncs the sessions and republishes an outcome its outbox kept in its own start
- **THEN** its sync completes and the core's part takes the outcome

#### Scenario: The module test kit
- **WHEN** the module test kit runs on the core
- **THEN** every check passes: its manifest, its start and stop, its sync of `session`, and a refused acknowledgment in the shared error body

#### Scenario: A reference history
- **WHEN** every case of the shared session case set, `packages/event-contracts/fixtures/v2/session-cases.json`, runs through the core with the runtime's injected clock
- **THEN** the core publishes each case's expected records and its occurrence sequence in order, and nothing else

### Requirement: Scoped Claude question retirement

The core SHALL clear only the Claude question dialog on a known turn when a later matching tool completion resolves a single pending card. It SHALL retire these markers on the first Stop observed later than the newest card, a turn-ending denial or turn retirement. It SHALL keep the latest actual card removal time privately for up to 256 distinct prompts in the session. A failed transaction SHALL preserve the prior card and removal history. It SHALL preserve unrelated attention, including generic questions. The public session and occurrence contracts SHALL stay unchanged.

#### Scenario: A question alongside a permission
- **WHEN** one Claude card and one approval wait on the same turn and the question completes
- **THEN** the question clears with cause `resolved`, the approval stays and no completion notice appears

#### Scenario: Uncertain completion
- **WHEN** two cards overlap, a generic question shares the marker, another tool finishes or a delayed completion arrives from another turn or session
- **THEN** the uncertain card stays visible. Ending the known turn removes its card but keeps a generic question.

#### Scenario: Identical cards and retries
- **WHEN** two distinct messages report an identical card on the same turn and at the same instant
- **THEN** one answer leaves attention visible even after a restart. Repeating the same message ID and source adds no card.

#### Scenario: Delayed card after another card cleared
- **WHEN** an answer or Stop removes a card and a second opening on that prompt arrives with an observation time at or before the removal
- **THEN** the new card stays visible after a tool completion, even after restarts and with different display metadata. A strictly later opening can still resolve if it is the only card.

#### Scenario: Unpaired completion and replay
- **WHEN** no card is pending when an answer arrives
- **THEN** the answer sets no removal time. Replaying its tool-use ID on that turn cannot clear a new card while the session retains its key among the last 256 semantic keys.

#### Scenario: Continued work after a blocked Stop
- **WHEN** Claude asks a question on the same prompt after a Stop, including after a restart
- **THEN** the question appears. A repeated Stop leaves it visible. A matching answer or a turn-ending denial clears it without another finish notice.

#### Scenario: Delayed card after interruption
- **WHEN** a delayed Claude question card arrives for a prompt whose interruption the owner retained
- **THEN** the card cannot reopen the closed prompt, even after restart. A generic question and requests on another prompt are unaffected.

### Requirement: Attribution of Claude permission resolutions

An ordinary Claude tool completion SHALL clear only a uniquely identified request on its own session and known turn. It SHALL preserve unidentified permissions and SHALL NOT select or retire a turn. Claude question dialogs retain their own resolution rules.

#### Scenario: Parallel tools and a restart
- **WHEN** an unidentified permission is pending and a tool succeeds or fails on that prompt, including delayed or repeated delivery across a restart
- **THEN** the shared session still needs approval. No approval clearing or finish occurs until attributable evidence arrives.

#### Scenario: A request ID is available
- **WHEN** a completion identifies exactly one pending request while another approval lacks an ID
- **THEN** only the identified request clears as `resolved`. If multiple request kinds match the ID, the core marks attention ambiguous and clears none.

#### Scenario: A different turn
- **WHEN** an ordered tool completion arrives for a different turn while an unidentified approval waits
- **THEN** the core keeps the selected turn, its ordering and the approval. A genuine newer start can still retire that turn.

#### Scenario: A tool ID spelled like an approval event
- **WHEN** the core receives an ordered completion for ID `attention-approval` at sequence 4 and an unidentified approval at sequence 2 in either order
- **THEN** the approval remains visible. Even after restart, an interrupt for the approval's turn at sequence 3 clears it once with cause `turn-ended`. An interrupt that predates the approval leaves it visible.

### Requirement: Core store transactions and failures

The core store SHALL keep each session as a row of its own tables, with its retirement guards, in the core module's database `modules/core.sqlite`. It SHALL open inside the core's start, before the core serves a sync or republishes: it SHALL borrow the runtime's ownership of the lease on `core.sqlite-owner`, or take that lease when the runtime passed none, then create every core part's tables, run the one-time session reset when it applies, and load its revision, commit count and records. A second runtime SHALL be refused at the runtime's ownership, or when it opens the core's database, which the first keeps to itself with SQLite exclusive locking; no stored owner ID SHALL be needed. Each change SHALL commit the transition's sessions and removals, the profile 2.0 messages it publishes, the published records, the history rows of everything it publishes, each state as a compact change event and every removal and occurrence whole (see "Core history"), and the `(source, id)` of the intake it took, kept for 24 hours past the later of the commit and the observation's own instant, in one SQLite transaction through the SDK's outbox, and its messages SHALL go out only after the commit, in order. Each change SHALL take that one commit, and what it published one more after the sends, both at the connection's level; after a crash between the sends and that commit, the next start SHALL send the change's messages again with their stored `id`s. A change that does not commit, a failed rollback included, SHALL change nothing, publish nothing and never be reported committed. On a full disk the core SHALL refuse the change before anything reports it accepted and log the intake `rejected` with `capacity`, so the next observation is taken once there is room. A full disk SHALL never fail the core: a store that cannot open, a full disk at the start, whether a first start, where the store cannot create its tables, or a start after a clean stop, and a due transition the store refuses SHALL leave it running, refusing durable work with `capacity` or `unavailable` and syncs with `unavailable`, and trying again after a backoff that doubles from 1 s to 60 s. While the store refuses durable work, the core SHALL record the transition once, then a summary at most once a minute, then the recovery, with each attempt at DEBUG. A publication refused after a commit SHALL leave the change standing, be recorded once per run of refusals as `outbox.deferred`, and go out at the next commit or start with the message's stored `id`, `time` and trace context. After a crash between a commit and its publication, the next start SHALL send each stored message once.

#### Scenario: One transaction
- **WHEN** an observation commits a session and an attention item
- **THEN** the session row, the records, the core's revision, the history rows of the session's changes and of the occurrence, and the intake's `(source, id)` are stored, and the outbox lets the messages go once they are published

#### Scenario: The old Hub's format
- **WHEN** a store is written and the core starts again on it
- **THEN** no `state` table in the old Hub adapter's format exists, and the core holds every committed session with its generation, notices, acknowledgments and retirement guards

#### Scenario: A full disk
- **WHEN** the store's file can grow no further and an observation would create a session
- **THEN** the commit fails, the store names the failure `full`, every row is unchanged, nothing is published, the runtime logs the intake `rejected` with `capacity` at WARN and no second `accepted`, and once there is room the same message is taken

#### Scenario: A publication refused after the commit
- **WHEN** the core's participant refuses every publish while two observations commit
- **THEN** both are reported taken, the refusal is reported once as `committed, awaiting publication`, the records hold the change, and once publishing is allowed the stored messages go out unchanged

#### Scenario: A crash between commit and publish
- **WHEN** the runtime process is killed after the core commits an observation and before it publishes anything, and the runtime starts again twice on the same state directory
- **THEN** the state and occurrence were stored unpublished; at the first restart each goes out once, with its stored `id`; and the second restart sends neither again

#### Scenario: A duplicate after a restart
- **WHEN** a hook's observation is sent again with the same `(source, id)` after the core restarted, or with other content
- **THEN** the first is a duplicate and the second a conflict

#### Scenario: The lease
- **WHEN** a second runtime starts on the state directory of a running one, and an offline tool holds the lease when a runtime starts
- **THEN** the second runtime is refused before its core opens the store and the first keeps running, and the runtime that finds the tool's lease exits with `core-failed`

#### Scenario: The lease through a failed commit
- **WHEN** a commit is refused on a full disk and the core takes the next observation once there is room
- **THEN** the refused change leaves the revision as it was and takes nothing, the store stays open with its lease held throughout, and the next change commits at a higher revision

#### Scenario: A lock that cannot keep a journal
- **WHEN** the lock database's rollback journal cannot be written
- **THEN** the lease is still taken

#### Scenario: A full disk that persists
- **WHEN** a due transition falls on a full disk, the core restarts with stored sessions on a full disk, or the reset at its first start falls on one
- **THEN** the core keeps running and health shows it running; intake is refused with `capacity` and syncs with `unavailable`; within the backoff the core does not try again; and once there is room the next attempt succeeds and the condition ends with one record

#### Scenario: A real full disk at the start
- **WHEN** the runtime's state directory is on a full disk that refuses every write with ENOSPC, and the core starts on it for the first time, or again after a clean stop
- **THEN** the core opens its database and runs, health shows it running, an observation is refused with `capacity` and a sync with `unavailable`, and once there is room the next observation is taken and syncs are served

#### Scenario: Retries back off
- **WHEN** the store refuses a due expiry for two minutes
- **THEN** the core tries at 0, 1, 3, 7, 15, 31, 63 and 123 s, logs the transition and two summaries with the refusals since, and publishes the removal at the next attempt once there is room

#### Scenario: The (source, id) window
- **WHEN** a hook whose clock runs two hours ahead sends an observation, and a day and an hour later another intake prunes what is due
- **THEN** the observation's `(source, id)` is still a duplicate, and one from the commit's own instant is pruned exactly 24 hours on

#### Scenario: Commits per observation
- **WHEN** an observation raises an approval on a session the core already holds, on a store opened as the runtime opens it
- **THEN** the change commits once with its records, history and intake, its state and occurrence go out, and one more commit forgets them, both at FULL

#### Scenario: A crash after the sends
- **WHEN** the core's process dies after an observation's state and occurrence went out and before their bookkeeping committed, and the store starts again twice on its file
- **THEN** the first start sends both again exactly as first sent, so a consumer that drops duplicates takes each once, and the second sends neither

### Requirement: Core extension point

The core SHALL take parts, the extension point for #923's inbox and later core stories; its tracker and history (Hub #782) are its own. A part SHALL be able to create its own tables in the core store once the core holds it, serve its families through the core's sync at the core's revision, derive rows from each committed core change and from each tracked action's change (`tracked`, with the operation, its previous state and the outcome that caused it) in that change's transaction, run its own intake through the core store's transactions and outbox, and dispatch actions and read a tracked action through its `CoreHandle`. History SHALL keep what a part publishes, and a part's transaction MAY keep another participant's message and an action's step in history. A part that throws in a change's transaction SHALL roll the whole change back.

#### Scenario: A part's rows
- **WHEN** a part derives a row from each committed change, and then throws
- **THEN** the first change's row commits with it, and the throw leaves every row unchanged, publishes nothing and is reported as a failed commit

#### Scenario: A part's rows for a tracked action
- **WHEN** a part derives rows from the tracker's changes while an action is sent, accepted and completed
- **THEN** it hears each change in order, the last with its outcome, and its rows commit with each step

### Requirement: Module configuration

With `--config <file>` (`RuntimeOptions.configFile`), the runtime SHALL read one private configuration file, as "Private runtime state" requires, before it serves health: `{"schema": "runtime-config/1.0", "modules": {<module name>: <section>}, "edge"?: <edge section>, "diagnostics"?: <diagnostics section>}` (see "Edge credentials and their reload" for the edge section and "Log floors" for the diagnostics section). It SHALL refuse to start, with a `RuntimeError` whose `error.code` the `runtime.failed` record carries, a file that is not private (`config-relative`, `config-mount`, `config-missing`, `config-link`, `config-checkout`, `config-not-file`, `config-not-private`, `config-too-large`) or that is not JSON, names another schema, lacks an object `modules`, has a member other than `schema`, `modules`, `edge` and `diagnostics`, or has a malformed `edge` or `diagnostics` section (`config-invalid`), and no refusal SHALL quote the file. A section for a module the runtime does not host SHALL be ignored, and a lookup SHALL find only the file's own members.

Before it starts the modules, the runtime SHALL admit each module whose manifest it accepted, in list order, with `checkConfiguration` against that module's own section only. It SHALL refuse a module, give it no participant and never start it, while the others start, when the module declares `configure` and has no section (`not-found`); when its section is not a JSON object or its `secrets` member is malformed (`invalid-request`); when its `configure` refuses, with the refusal's code and detail, or throws (`internal`); when it names a device that is not a routing ID or that a module before it already named (`invalid-request`); or when a secret file its section names is missing (`not-found`), is not private (`forbidden`), or is over 64 KiB or not UTF-8 text (`invalid-request`). Health SHALL show it `refused` with that code and a fixed detail, and its `runtime.module.refused` record SHALL carry `bunny.code`, `bunny.phase` `manifest` and, for a `configure` that threw, the error's type, never the detail or what it threw. Without a configuration file, a module that declares `configure` SHALL be refused with `not-found`. A refused core SHALL end the runtime as a failed core does (Hub #831).

`secrets.read(name)` SHALL read, anew on each call, only a file that the module's own section names, and SHALL resolve with its UTF-8 text without trailing line breaks. It SHALL reject with an `SdkError` with a registry code and fixed text: `not-found` for a name the section does not name or a missing file, `forbidden` for a file that is not private, `invalid-request` for one that is too large or not UTF-8 text, and `invalid-state` once the module's stop has begun. No secret SHALL reach a message the runtime sends, a log record, health or an error body: the runtime SHALL never log the configuration file or a secret, and the log writer SHALL drop, and count, any record whose attribute holds a secret a module has read, as text or as a number's digits. The service process's own writer SHALL share that registry: its `runtime.failed` record, and the runtime's records of a module's refusal, failure or stop problem, SHALL leave out an error attribute that holds such a secret and still be written. A span a module records SHALL leave out such an attribute too, and keep the span for its children.

#### Scenario: A missing or invalid section
- **WHEN** one module declaring `configure` has no section, another's section is an array, a module without `configure` has a `secrets` member that is not an object, a fourth's `configure` refuses with `invalid-request` and a detail, a fifth's `configure` throws, and a sixth takes its section
- **THEN** the first five are `refused` with `not-found`, `invalid-request`, `invalid-request`, `invalid-request` with that detail, and `internal`, none of them started, health is `degraded`, the sixth runs, and the refusal records carry their codes and the `manifest` phase without the thrown error's message

#### Scenario: No configuration file
- **WHEN** the runtime runs without `--config` with a module that declares `configure` and one that does not
- **THEN** the first is `refused` with `not-found`, the second runs with an undefined configuration, and its `secrets.read` is `not-found`

#### Scenario: Two modules name one device
- **WHEN** a module names devices `sign-1` and `sign-2`, the next names `sign-2`, and a third names `sign-3`
- **THEN** the second is `refused` with `invalid-request` and the other two run

#### Scenario: A secret file that changes after admission
- **WHEN** an admitted module reads its token, then the file becomes readable by group, is removed, and is replaced by bytes that are not UTF-8
- **THEN** the reads resolve with the token, then reject with `forbidden`, `not-found` and `invalid-request`; and after the runtime stops, `invalid-state`

#### Scenario: No secret in a record, health or an error body
- **WHEN** a module reads its synthetic token, logs it in a registered attribute, logs another record and throws an error quoting it from its start, another module's token file is readable by group, and a third module's reads of an unnamed secret and of a file made readable by group fail
- **THEN** the writer drops exactly the record holding the token, the module's other record arrives, the first module is `failed` with "start failed", the second is `refused` with `forbidden`, and no log record, health body or error body holds the token

#### Scenario: A failure record whose error code holds a secret
- **WHEN** a module's handler throws an error whose code is the token it read
- **THEN** the module is `failed` and `runtime.module.failed` is written with its code, phase and error type, without the error code

#### Scenario: A refused core
- **WHEN** the configuration file has a malformed section for the core, which declares no `configure` and needs no section
- **THEN** the core is `refused`, and the runtime hears of it as of a failed core, so the service process exits for the service manager to restart it

#### Scenario: A secret in a module's span
- **WHEN** a module records a span with its token in one registered attribute and a device ID in another
- **THEN** the recorded span keeps the device ID, and no span holds the token

#### Scenario: A secret in an error that escapes every module
- **WHEN** in the shipped process a module reads its token and a listener it added to an emitter outside every module's flow throws an error whose code is that token
- **THEN** the process exits 1 with a `runtime.failed` record carrying the error's type without its code, and no record or stdout holds the token

#### Scenario: The shipped process with a configuration file
- **WHEN** the shipped entry point runs with `--config` naming a relative path, a missing file, a file with mode 644, a file that is not JSON, a link, and a valid file
- **THEN** each of the first five exits 1 with no ready line and a `runtime.failed` record carrying `RuntimeError` and `config-relative`, `config-missing`, `config-not-private`, `config-invalid` or `config-link`, and the last serves health `ok` and exits 0 on SIGTERM

#### Scenario: A malformed diagnostics section
- **WHEN** the file's diagnostics section has `fatal` as its level, a member other than `level` and `modules`, a level for a module this runtime does not host, or a synthetic secret as its level or as a module's level
- **THEN** the runtime refuses to start with `config-invalid`, before any module starts, and no refusal quotes the secret

### Requirement: Following one request in a disposable run

The run's supervisor SHALL answer, on its loopback harness API, a read-only query for one request ID or one trace ID (`GET follow?request=<id>` or `GET follow?trace=<id>`, with `records` and `spans` limits from 1 to 100 that default to 50, each of the four parameters given at most once and any parameter it does not know ignored), under the harness's local-only checks. The journal SHALL be each line of the runtime's stderr that is a JSON object with an event name, and every other line with content SHALL be counted. The answer SHALL be built only from the journal records and spans that pass the diagnostic contract's validator, from their validated, registered values alone, so it holds no payload, no message and no error text; a record or span that the contract refuses, and a journal line that was not a record, SHALL be counted and never shown. A request ID SHALL match only the records and spans that carry it, never another request's on the same trace; a trace ID SHALL match the records on it, its spans and the spans of other traces that link to it. The answer SHALL say what it matched, returned and left out, the traces the matches touch and what else those traces hold, the bus's decisions among the records, with the level and code of each ending and how many admitted commands have no ending of their own, which pairs each ending with the admission of the same message and counts a refusal that was never admitted, such as one for no responder, as ending no admitted command, how many matched spans have each name, and, for each span, whether its parent is a kept span, the remote caller's context, a stored message's context or missing. It SHALL name each way the evidence is incomplete as a gap with a fixed meaning: a runtime that ended without writing `runtime.stopped`, a runtime that has not recorded its stop, which counts what its queues dropped or its sinks lost only when it stops and loses it if it ended abruptly, telemetry that a runtime reported lost at its stop, spans evicted from the span file or an unknown count, a read that stopped at its bound, a run with no readable span file, journal lines, records and spans the contract refused, spans whose parent is missing, and the query's own caps, which count the records, spans, endings and trace IDs it left out. It SHALL name at most 16 trace IDs and list at most as many endings as the records limit allows. A request or trace that nothing carries SHALL answer `none-found` with the caveats of any answer, that records below the minimum level are not written, that telemetry queues drop under pressure and that a runtime that ends abruptly loses what it had not written, and a note that this is not evidence that nothing happened, and no answer SHALL claim that nothing happened. A selector or limit that is not valid, or a parameter given twice, SHALL answer 400 with `invalid-request` and a fixed message that never repeats it. The `follow-one-request` capture step SHALL run, on a freshly seeded run with the fixture modules, a success, a refusal, an uncertain effect and a replayed outcome, then a command whose runtime was killed before it finished, a request nothing carries and a query over its limits, and SHALL attach each answer and judge what it must and must not say.

#### Scenario: The four cases
- **WHEN** the step follows a switch the lamp accepts, one for a lamp the module does not have, one that the held device answers after its deadline, and one whose outcome a lost acknowledgment and a restart send again
- **THEN** the answers show, in order: one trace with no span's parent missing and no gap but the live runtime's standing one; a `not-found` reply at INFO with no device call and no published outcome; an `uncertain` ending at WARN with `uncertain-result` and the late outcome's record; and one `outcome.published` record with two publish spans, the second a root in its own trace that links to the stored context, and the core's duplicate

#### Scenario: A killed runtime
- **WHEN** the runtime is killed between the lamp's commit and its publish, and the next runtime republishes the outcome
- **THEN** the command's answer says no ending is recorded, names the killed runtime as ended without its stop record, reports no request or execute span because they never ended, names the two spans that did end as having missing parents, and shows the outcome's publish span as a linked root in the next runtime

#### Scenario: A request nothing carries
- **WHEN** the query names a request that was never sent
- **THEN** it answers `none-found` with no record, span or trace, names every reason the evidence could be incomplete, such as the killed runtime and the live runtime that has not counted its losses, and its note carries the same caveats as any answer and says that absence is not evidence that nothing happened

#### Scenario: Evidence that is capped or lost
- **WHEN** a query is limited to two records and one span, a request has more than 16 traces or more endings than the records limit, the span file has let spans go or was read to its bound, a runtime reported lost telemetry, or the query is given journal lines that are not records or lines that are not valid spans
- **THEN** the answer counts what it matched and what it left out, trace IDs and endings included, names each of these as a gap, and counts the journal lines, records and spans it could not read without showing them

#### Scenario: Another request on the same trace
- **WHEN** two requests share a trace and the query names one
- **THEN** only its own records and spans are returned, and the answer counts what else the trace holds, which a query by trace returns

#### Scenario: A secret in an exception
- **WHEN** a handler throws an error whose message holds `tok_SYNTHETIC950`, and records or spans that are not contract records hold it too
- **THEN** the answer holds it nowhere, shows the failure as a span's `error` status, and counts the records and spans it refused

#### Scenario: A selector or limit that is not valid
- **WHEN** a query names no selector, two, a malformed one, a limit of 0 or 101, or a parameter twice
- **THEN** it answers 400 with `invalid-request` and never repeats the input, and a parameter it does not know changes nothing

#### Scenario: A clean restart and a kill
- **WHEN** a run restarts its runtime three times, and later a runtime is killed
- **THEN** each runtime that stopped cleanly has its stop record in the journal and no gap, only the killed one is named as ended without its stop record, and the live one is named as not yet having counted its losses

#### Scenario: An ending that follows no admission
- **WHEN** the journal holds a command's refusal for no responder that was never admitted, an admitted command of the same request with no ending, and the runtime was killed
- **THEN** the decision counts one admitted command and one unended, `ended` is false, and the refusal is listed as an ending that ended no admitted command

#### Scenario: A live runtime
- **WHEN** the query names a request, found or not, in a run whose current runtime has not recorded its stop
- **THEN** the answer names that runtime as a gap that counts its losses only when it stops, and once the runtime has stopped the gap gives way to what it counted

#### Scenario: Cleanup
- **WHEN** a run that holds a span file is stopped
- **THEN** its unit, lease timer and runtime directory are removed with the span file, both ports close, and the proof keeps the attached answers

### Requirement: Modules that serve one family side by side

The runtime SHALL start and run several modules that serve the same sync family, such as `device`, which every device module serves for its own devices (Hub #918, #967). A module's source on the bus SHALL be `bunny/modules/<name>`, or `bunny/core` for the core, so the module names that the shipped module list and health give are the owners a consumer names. Each module's health entry SHALL list in `serves` the families it serves through sync now, and SHALL have no `serves` while it serves none, so a consumer syncs a shared family only from the modules that serve it. A module, or a remote part through the runtime's edge, SHALL sync such a family from each owner by name and get only that owner's records; a sync that names no owner while several serve the family SHALL be refused with `invalid-request` and recorded once as `runtime.sync.refused` at INFO.

The fixture lamp and the configured fixture sign SHALL each serve their own devices' `device/2.0` records beside their own family: the lamp's record names its kind with every capability unsupported, and the sign's carries the sign's availability, which the sign publishes as a device record whenever it publishes the sign's changed state. The scenario catalog's seed SHALL let a reader's copy name its owner, and the reader view SHALL read one owner's copy of a family. The catalog's `device-owners` scenario SHALL run in the in-memory harness on both transports and in a disposable run.

#### Scenario: Two modules that serve device run
- **WHEN** the runtime starts two in-test modules that both serve `device` for their own devices, and a third module that syncs `device` from each by name at its start
- **THEN** health shows all three running with status `ok`, and `serves` lists `device` for the two device modules and is absent for the third; the third module's copy from each owner holds only that owner's devices, a remote part through the edge syncs each owner by name with the same result, and its sync that names no owner is refused with `invalid-request` and recorded once at INFO

#### Scenario: The device-owners scenario
- **WHEN** the catalog's `device-owners` scenario starts the core, the lamp and the configured sign, offline at first, and the reader follows `device` from the lamp and from the sign by name
- **THEN** every module runs, and health names the lamp and the sign, and no other module, as serving `device`; the copy from the lamp holds only lamp-1; the copy from the sign holds only sign-1, unavailable after the sign's deadline and available once it is online; each copy synced once; and the reader's own syncs of `device` with no owner and from the core are refused with `invalid-request` at INFO and `unavailable` at WARN, each recorded once

### Requirement: Runtime gateway callers

With an edge, the runtime's gateway SHALL serve every route of the listener but health, and every refusal SHALL be the shared error body with a code from the 2.0 registry at the HTTP status that fits it, with fixed text that quotes nothing the caller sent, and every JSON answer, health's included, SHALL carry `x-content-type-options: nosniff`. A caller SHALL be either a client credential, which presents its bearer token and SHALL carry no `Origin` and no `Sec-Fetch-Site` other than `none`, or a browser session, which the `bunny-session` cookie carries (`HttpOnly`, `SameSite=Strict`, eight hours, at most 16 sessions) and which acts as `bunny/parts/dashboard` with `read` and `control`. No caller SHALL be limited to some devices (owner decision, 2026-10-07). A browser session SHALL be presented only by this origin's own pages or the browser itself: an `Origin` or `Sec-Fetch-Site` of another site SHALL be refused with `forbidden`, and a change (any method but GET or HEAD) SHALL name this origin and carry `bunny-request: 1`. For local access this origin SHALL be `http://` and the host the request names, `127.0.0.1:<port>` or `localhost:<port>`, so a page on the other loopback name is another origin. The optional home-Wi-Fi entry SHALL use its explicitly configured HTTPS origin only after authenticating its proxy; it SHALL preserve the browser's Host and Origin rather than impersonating loopback. When a request carries several session cookies, the one that is a live session SHALL be taken. A credential presented from a page SHALL be refused with `forbidden`, a made-up or revoked token and a request with neither with `unauthenticated`.

A browser SHALL sign in only from this origin's own page, naming it and carrying `bunny-request: 1`: with a launch code at `POST /api/v2/browser/launch`, or, when the edge section sets `browserAccess` `trusted-loopback`, at `POST /api/v2/browser/session`, which otherwise answers `not-found` unless the request uses an authenticated home-Wi-Fi or private entry. The runtime SHALL serve the launcher's socket, `bunny-launch.sock` in its state directory, owner-only, unless the edge section sets `launcher` false; each connection SHALL get the runtime's origin and a code good once for 30 seconds, at most eight waiting. A socket path over 107 bytes SHALL refuse the start with `launcher-path-too-long`. `POST /api/v2/browser/logout` SHALL end the cookie's session and its streams and clear the cookie, and a session evicted by the seventeenth or ended at its expiry SHALL have its streams ended at once too. A session token SHALL travel only in `Set-Cookie`.

At the SDK edge, each caller's scopes SHALL become its grant's calls, routing keys and families: `read` SHALL subscribe and sync every state and event key, `ingest` SHALL publish the `lifecycle` family on `bunny.event.lifecycle.*`, the `desktop-metadata` family on `bunny.event.desktop-metadata.*` and the `volcano-observation` family on `bunny.event.volcano-observation.*` only (Hub #567, #615), `control` SHALL request the core's operator commands only, `bunny.cmd.approval-recover.*` and `bunny.cmd.notice-acknowledge.*`, which the core's dispatcher names (Hub #782), and send every other command through the action routes (see "Action routes"), and `admin` SHALL add nothing. So a hook's credential with `ingest` SHALL be refused with `forbidden` for any command, read, subscription or other family's message. On every entry, a `desktop-metadata` message SHALL be published only by a credential whose source is derived from the snapshot's feed with the `feed: desktop-metadata` member (`producerSource`); a hook's derived credential, a credential of another feed or any other source SHALL be refused with `forbidden` before the bus has the message, and the lifecycle identity binding of the private entry SHALL stay as it is. On every entry, a `volcano-observation` message SHALL be published only by a credential whose source is derived from the snapshot's feed with the `feed: volcano-observation` member; any other source SHALL be refused with `forbidden` before the bus has the message.

The optional private HTTPS entry SHALL require an explicitly configured canonical origin and valid private proxy proof, preserve Host/Origin, and refuse absent, forged, mixed private/Wi-Fi proof or mismatched hosts. Network membership and forwarded identity headers SHALL grant no authority. It SHALL admit owner-password-authenticated browsers into existing Secure sessions and ordinary source-scoped read/control/ingest machine credentials through the existing gateway. Bearer credentials SHALL NOT create browser sessions; health, launcher, MCP, administrative credentials and special device roles SHALL be refused at this entry, including after credential reload. Revocation SHALL end the affected streams and further access. Local access and the browser-only Wi-Fi entry SHALL retain their existing behavior.

#### Scenario: Registry codes for every refusal
- **WHEN** credentials send a malformed family name, a query a route does not take, a recovery that is not JSON or over the body limit, a made-up token, no token, a hook's read, a reader's recovery and a scope the caller lacks
- **THEN** they answer 400 `invalid-request`, 400, 400, 413 `too-large`, 401 `unauthenticated`, 401, 403 `forbidden`, 403 and 403, each the shared error body with only its code, flag and detail, and a hook's command through the SDK edge is `forbidden`, as is its moment occurrence on a lifecycle key, which nobody hears

#### Scenario: Origin checks
- **WHEN** a credential's request names this or another origin or carries fetch metadata from a page, sign-in comes without the request header or from another site, and a session cookie is used from another site, from the same site or for a change without the header
- **THEN** each is refused with `forbidden`, a proper sign-in sets an `HttpOnly`, `SameSite=Strict` cookie whose token appears in no body, the session reads from this origin and a bookmark, MCP refuses it, and logout ends it

#### Scenario: The launcher
- **WHEN** the launcher asks the runtime's socket for a code, the page exchanges it, and the same code or a made-up one is tried again, with trusted loopback sign-in off
- **THEN** the first exchange signs the browser in and its page loads, the others are `unauthenticated`, trusted loopback sign-in answers `not-found`, and no record holds the code

#### Scenario: A bookmark on localhost
- **WHEN** a page on `http://localhost:<port>` signs in, reads and recovers an approval through requests that name `localhost:<port>`, a page on `127.0.0.1` signs in through one that names `localhost`, and a request carries a stale session cookie before the live one
- **THEN** the sign-in, the read and the change are served, the other loopback name's sign-in is `forbidden`, and the live cookie is taken

#### Scenario: Sessions that end without a logout
- **WHEN** a browser session holds an SDK stream and sixteen more sessions open, and later the newest session, holding a stream, reaches its expiry
- **THEN** the evicted and the expired sessions' streams end at once, logged for `bunny/parts/dashboard`, and each cookie is `unauthenticated`

#### Scenario: Reads no module can answer
- **WHEN** a caller reads a family no module in the runtime serves, by family and by snapshot, and a snapshot of two owners' families, and later the family of a module whose page failed it
- **THEN** the first two are `not-found`, not retryable, saying no module serves it, and the third `invalid-request`, saying to name families that one module serves; and once the only module that serves a family fails, its family read and its snapshot are `unavailable`, retryable, saying the module is not running

#### Scenario: No reader limited to some devices
- **WHEN** a reader with `read` alone reads the family of a module that names two devices in its configuration, a snapshot of it at schema version 2.1, the links and the module list, opens the module's page, content and settings, and syncs the family through the SDK edge
- **THEN** it reads both devices' records and editor links, the module is listed with its page, tool and settings and each of them answers, and its copy and the answer's membership hold both devices

#### Scenario: Home Wi-Fi owner session
- **WHEN** the owner opens the configured HTTPS entry through its authenticated local proxy and signs in
- **THEN** the existing browser session permits reads and controls, its cookie is Secure, HttpOnly and SameSite=Strict, and expiry and logout end its streams exactly as local sessions do

#### Scenario: Untrusted proxy requests
- **WHEN** the proxy proof is absent, forged or paired with a different Host, or another origin tries sign-in or cookie use
- **THEN** the runtime refuses the request without admitting a browser, exposing state or sending a command; forwarded headers alone confer no authority

#### Scenario: Browser-only Wi-Fi entry
- **WHEN** the Wi-Fi entry carries a machine bearer credential, calls health, MCP or launch-code exchange, or is disabled and then called again
- **THEN** the request is refused, while ordinary loopback browsers, launcher and machine credentials retain their existing behavior

#### Scenario: Private browser and scoped machine access
- **WHEN** the configured private entry carries an authenticated owner browser or an ordinary scoped machine credential
- **THEN** browser sessions retain read/control, Secure cookies, expiry and logout, while machines retain their own source/scopes and cannot exchange their credential for a browser session

#### Scenario: Private proxy refusal and removal
- **WHEN** a request uses forged/mixed proof, a different host or browser origin, an administrative/device-role credential, a local-only route, or a removed private entry
- **THEN** it is refused before effects; forwarded identity grants nothing and normal local clients remain usable

#### Scenario: Private container profile
- **WHEN** the owner explicitly selects the private-proxy container profile
- **THEN** it requires private-entry configuration, preserves loopback publication, the dedicated network and non-device module admission, disables device control and admits only ordinary scoped clients plus the unchanged selected local ingest-only producer
- **AND** the default host-local profile refuses private-entry configuration and retains its stricter credential policy

#### Scenario: A collector's and a hook's credentials
- **WHEN** an ingest credential derived from a Desktop feed with the `feed` member publishes a snapshot of that feed, the same credential publishes a snapshot of another feed, a hook's four-member credential publishes a snapshot, and a read credential publishes one
- **THEN** the first reaches the bus from that source and the core changes no session for it, and the three others are refused with `forbidden`

### Requirement: Gateway routes

The gateway SHALL serve, to a caller with `read`: `GET /api/v2/families/<family>`, every record of a core, device or module state family, combining, for a family that several modules serve such as `device`, each owner's records in one answer, each from a copy of that owner it syncs on the first read and keeps following, at most 32 copies, never by polling (a malformed name `invalid-request`, an unknown family `not-found`, a family no module in this runtime serves or served `not-found` with text that says so, one whose every owner is a module that has failed or stopped, or cannot be read, `unavailable`, and an only owner's refusal its code with fixed text for that code). An owner that is down or cannot be read SHALL never fail the others (policy A): the answer SHALL carry `unavailable`, the sources of those owners alone, empty when every owner answered, so a reader never takes their records for absent; `GET /api/v2/snapshot?families=<a>,<b>[&owner=<source>]`, one owner's families at its revision from one sync, with no copy kept, each record in the family its schema names at any version: the named owner's, `not-found` when it does not serve every named family and `unavailable` when it is down, or else the one owner of every named family, and families of more than one owner `invalid-request` with text that says to name one module's families or the owner; `GET /api/v2/modules`; `GET /api/v2/modules/<name>/settings`; `GET /api/v2/links`, the editor links and the place links; and each module's pages and content. The snapshot route SHALL be the gateway's one-off sync, the second implementation of ADR 0012's snapshot read API, for a caller of this one process. It SHALL answer `GET /api/v2/authority?scope=<scope>` for any caller, 200 when it holds the scope and `forbidden` otherwise. Every document SHALL carry `schema` `<family>/2.0`. A module SHALL count as a family's owner, serving or down, only once it has served that family; this is a known limit: a module that never served, refused at admission or failed in its start before it first served, is not counted, so a combined read such as `GET /api/v2/families/device` answers the other owners with `unavailable` empty, and a family only that module would serve reads `not-found`. A reader such as the dashboard therefore cross-checks each module's state in `GET /api/v2/modules`.

A module's pages, content, settings and tools SHALL be every reader's, and the module list SHALL show them once the module is admitted. A module's contribution SHALL be called only while the module runs (otherwise `unavailable`) and SHALL be answered within 5 s (otherwise `unavailable`). An exception that escapes it SHALL fail the module, as one from a handler does, and be answered `internal`. A passive page SHALL be served in a document whose policy allows no script, frame, form or base and only images and styles from the runtime itself; interactive presentations SHALL follow the trusted frontend requirement below; content SHALL be an image, plain text or JSON of at most 16 MiB; and a page, settings, content of any type, its bytes searched, or tool answer that holds a secret a module read, a tool's refusal included, SHALL never be served (`internal`).

The gateway SHALL serve the dashboard's page and its two assets (Hub #922) on the old Hub's paths, `GET /`, `/dashboard.js` and `/dashboard.css`, from the build's `dist/dashboard/`, without a session, since the page holds no secret and signs in through the browser routes. Each SHALL load from this origin's own pages, a bookmark or the launcher, with no other site's `Origin` or fetch metadata, and `/` also from a link on another local app's page with the same host name: a same-site top-level navigation to a document with no `Origin` (Hub #561). Another site's page, a frame or fetch from another local app, and any of them for an asset SHALL be refused with `forbidden`, another method with `not-found` and a query with `invalid-request`, each logged as `runtime.edge.refused` with the path as its `http.route`; a runtime whose dashboard is not built SHALL answer `not-found`. Each answer SHALL refuse framing, send `Cross-Origin-Opener-Policy: same-origin`, and carry a policy that runs only the page's own script and style and connects only to this origin.

`/mcp` SHALL serve MCP through `packages/mcp`, unchanged, only when the edge section sets `mcp` true, as the old Hub served it only with its `mcp` set, and SHALL otherwise answer `not-found`. It SHALL serve client credentials only, telling a browser session so with `forbidden` before anything else: each module's read tools, as `<module>_<tool>`, to a credential with `read`, and `core_recover_approval` and `core_send_command` (see "Action routes") to one with `control`. A tool's result SHALL be `{result}` and a refusal the shared error body, both under the package's `extension` data. The refusals `packages/mcp` makes itself before a tool runs SHALL keep its released 1.x `gateway-error` result, with the registry's code and no detail: an exception to the shared error body, since the package is reused unchanged. MCP protocol errors SHALL keep the MCP specification.

The gateway SHALL continue authenticated, owned and validated context for the dashboard's five sign-in/read handoffs only, with bounded server spans through the runtime recorder. It SHALL ignore malformed or untrusted parents and SHALL never record a cookie, launch code, request body or exception text in those spans.

#### Scenario: MCP by scope
- **WHEN** an operator, a reader and a hook list MCP tools, the reader calls `core_recover_approval`, and the operator calls `sign_status` and `core_recover_approval` for an unknown session, an unknown tool, and with an `Origin`
- **THEN** the operator sees `core_recover_approval`, `core_send_command`, `core_sessions` and `sign_status`, the reader the two read tools, the hook none; the reader's recovery never reaches the core; `sign_status` answers its result, the recovery the core's `not-found` in the shared error body, the unknown tool an MCP protocol error, and the request with an `Origin` `forbidden`

#### Scenario: MCP off, and a browser session on it
- **WHEN** `/mcp` is called with the edge section's `mcp` unset, and with it set by a browser session without the request header
- **THEN** the first answers `not-found`, and the second `forbidden`, saying the route takes a client credential

#### Scenario: Contributions and their failures
- **WHEN** a module's page throws, a module's settings, text content, JSON content, image content and tools answer with a secret it read, one tool refusing with it in its detail and one answering `{"error": null}`, its content has a type the gateway does not serve, and its family's owner refuses a sync with the secret in its detail
- **THEN** the page answers `internal` and its module fails while the core runs, a later request to it is `unavailable`, the settings, contents and tool answers are `internal`, the odd content is `internal`, the family and snapshot reads answer the owner's code without its detail, and the secret appears in no answer or record

#### Scenario: Owners that cannot answer
- **WHEN** three device modules serve `device`, one refuses its syncs, then a second fails, and then the third fails too
- **THEN** the family reads the first two's records with `unavailable` naming the refusing module, then the first's with `unavailable` naming the refusing and the failed modules and the failed module's snapshot `unavailable`, and at last the read is `unavailable`, never serving an owner's detail

#### Scenario: A family that two modules serve
- **WHEN** the lamp and the sign both serve `device`, a reader reads the family, and snapshots of it name no owner, the lamp, the sign with `sign` beside it, an owner that serves no device, an owner that does not serve `session`, a malformed owner and two owners
- **THEN** the family reads as both devices with no owner `unavailable`; the unnamed snapshot is `invalid-request` saying to name the owner; the lamp's holds the lamp, the sign's the sign in both families; the others are `not-found`, `not-found`, `invalid-request` and `invalid-request`, quoting nothing they were given

#### Scenario: A page that loads its preview by reference
- **WHEN** a reader opens the sign's page and its preview, its settings and the links
- **THEN** the page refers to `content/preview.png` under a policy with `default-src 'none'`, `frame-ancestors 'self'` and `form-action 'none'`; only module page HTML permits same-origin shell framing, with `SAMEORIGIN`, while content responses retain their original framing policy, the preview is a PNG, the settings show the greeting and signs without the token, and the links hold the sign's editor link and the place links

#### Scenario: A stalled reader
- **WHEN** a reader subscribes to large state messages and stops reading until its socket fills, and the stall limit passes
- **THEN** the gateway's edge ends the stream and logs `runtime.edge.disconnected` at WARN with `capacity` and its reason

#### Scenario: The dashboard's page
- **WHEN** a bookmark, the launcher, this origin's page and a page on the other loopback name load `/` and its assets, another local app's link, frame and fetch reach `/`, that link asks for an asset, another site's page or a link with an `Origin` asks for `/`, `/` is posted to or carries a query, and a runtime whose dashboard is not built is asked
- **THEN** the loads and the link are served without a cookie under the page's policy; the frame, the fetch, the asset, the other site and the `Origin` are `forbidden`, the post `not-found` and the query `invalid-request`, logged by route without the query; and the unbuilt runtime answers `not-found` on all three paths

#### Scenario: The dashboard's authenticated HTTP context
- **WHEN** browser session creation, launch exchange, logout, authority or Places reads carry W3C context, including malformed context and requests that fail their boundary checks
- **THEN** the gateway continues a valid parent only after authentication, ownership and input validation, records a bounded server span for each accepted call and keeps post-admission failures in that trace; absent or malformed context starts a root, untrusted context grants no authority, and an unauthenticated logout stays harmless without adopting its parent

#### Scenario: Running build identity is authenticated
- **WHEN** an authenticated reader requests `/api/v2/build`, an anonymous caller requests it and a caller attempts to post to it
- **THEN** the reader gets only the frozen build version, revision, dirty flag and timestamp, the anonymous caller is refused, and the write is not found; the route performs no Git operation

### Requirement: Edge credentials and their reload

The configuration file's `edge` section SHALL be `{"credentials": <absolute path>, "browserAccess"?: "trusted-loopback", "launcher"?: <boolean>, "mcp"?: <boolean>, "editorLinks"?: {...}, "placeLinks"?: {...}}`, with editor links keyed by device routing ID (at most 16) and place links by ID other than `bunny` (at most 8, with a port), each a loopback `http` link without credentials, query or fragment; anything else SHALL refuse the file with `config-invalid`. The credentials file SHALL be `{"schema": "edge-credentials/1.0", "credentials": [{id, source, digest, scopes}]}`, a private file under the configuration file's rules of at most 64 KiB, with at most 32 credentials, distinct IDs, digests and sources, lowercase hexadecimal SHA-256 digests and never a token, sources not reserved (the core's, a module's, the runtime's own or the browser sessions' `bunny/parts/dashboard`), and distinct scopes from `read`, `control`, `ingest` and `admin`, and no other member except an explicit `role: bb8-link` with `robotId` for the fixed source `bunny/parts/bb8-windows` and empty ordinary scopes. The helper source SHALL require this role; malformed or mixed-role credentials SHALL be refused. Ordinary credentials that name device grants SHALL be refused rather than read wider than written; the runtime SHALL refuse to start with `edge-credentials-missing`, `edge-credentials-not-private`, `edge-credentials-invalid` or `edge-credential-source`. A token SHALL be compared with each digest in constant time.

`grantCredential`, `revokeCredential` and `writeEdgeCredentials` SHALL rewrite the file whole and owner-only while holding its lock, `<file>.lock`, which names the writer's process: writers in one process SHALL take turns, so changes made at once all take effect, and a writer in another process SHALL be refused with `edge-credentials-busy`; a writer SHALL create the lock with its content in one step and remove only a lock it created; a lock whose process has gone, or an empty or unreadable one over a minute old, SHALL be taken over in one step that never takes another writer's fresh lock: a writer that moved one SHALL put it back and refuse with `edge-credentials-busy`, and a temporary file a crashed writer left SHALL be removed. Each SHALL write a temporary file of its own name beside the file and rename it over the file only if the file still holds what the writer read, and otherwise SHALL refuse with `configuration-changed`, writing nothing. A grant of a credential the file holds as it is SHALL change nothing, and one whose ID the file holds with another digest, source or scopes, or whose source another credential has, SHALL be refused with `edge-credential-conflict`, as the old setup authority refused another owner's; a rotation revokes and then grants. SIGHUP and `Runtime.reload()` SHALL read the file again: a new credential SHALL be taken, a revoked or changed one SHALL have its streams ended and its next call refused with `unauthenticated`, and a file the runtime refuses SHALL keep the credentials it had. A SIGHUP while the runtime starts SHALL be kept and run once the gateway serves. Each reload SHALL log one `runtime.edge.reloaded` record, INFO with `succeeded` and the count, or ERROR with `failed` and the refusal's code.

`convertHubEdge(hubConfig)` SHALL carry the old Hub's credentials, with each ID, digest and scope, acting as `bunny/parts/<the ID in routing form>`, or `bunny/parts/dashboard-credential` for one called `dashboard`, and its `browserAccess`, `mcp`, `editorLinks` and `placeLinks`, with the launcher on, checked as the runtime's reader checks them. It SHALL drop every device grant, since no runtime grant limits a client to some devices (owner decision, 2026-10-07), and SHALL return `widened`, the ID alone of each credential with `read` or `control`, which the old Hub limited to the devices it named and the runtime does not, for a caller to review if conversion is separately selected. It SHALL refuse, with `convert-invalid` and no digest in its detail, IDs that would share a source, editor links that are not routing IDs, unknown scopes, another browser access, an `mcp` that is not a boolean, and links or counts the runtime would refuse.

#### Scenario: Grant, revoke and reload
- **WHEN** a producer's credential is granted and a reader's revoked in the file while the reader holds a stream, and the runtime reloads, and later a malformed file is reloaded
- **THEN** before the reload the producer is unauthenticated; after it the producer holds `ingest`, the revoked token is `unauthenticated`, its stream ended and it cannot reconnect; the malformed file's reload fails with `edge-credentials-invalid` while the operator still reads; the reloads are logged as `succeeded` then `failed`; and no token appears in a record, answer, health or span

#### Scenario: The edge section checked whole
- **WHEN** the edge section names a relative credentials path, an unknown member, another browser access, a launcher that is not a boolean, an editor link to another host or with a query, a place link without a port or a place called `bunny`, and a state directory too deep for the launcher's socket
- **THEN** each configuration is refused with `config-invalid`, the deep state directory refuses the start with `launcher-path-too-long`, and with the launcher off the same runtime starts and serves no socket

#### Scenario: Optional legacy conversion
- **WHEN** a synthetic Hub configuration with five credentials, two limited to some devices with `read` and `control`, one with `read` and no device, a producer with `ingest` alone and one with `ingest` and a device grant, one of them called `dashboard`, trusted loopback sign-in, MCP on and links is converted, written to synthetic credentials and served
- **THEN** each credential keeps its ID, digest and scopes with its source and no device grant, `dashboard`'s being `bunny/parts/dashboard-credential`; `widened` names, by ID alone, the three with `read` or `control` and neither `ingest` credential; the credentials file names no device; the edge section keeps the sign-in, MCP and links, a Hub without `mcp` converts with MCP off, each converted token holds exactly its scopes at `/api/v2/authority`, trusted loopback sign-in and MCP work, and the conversion refuses colliding IDs, an unknown scope, another browser access, an `mcp` that is not a boolean, an editor link to another host, a place link without a port and nine place links

#### Scenario: One credential per ID and source
- **WHEN** a credentials file gives two credentials one source, or one acts as `bunny/parts/dashboard`, the core, a module or the runtime
- **THEN** the first is `edge-credentials-invalid` and the others `edge-credential-source`

#### Scenario: Writers that never lose a change
- **WHEN** a credential is granted twice, granted again with another token, other scopes or another's source, revoked and granted with a new token; three grants and two revocations run at once; the file changes by hand while a grant and a revocation rewrite it; a live process, then a gone one, holds the lock beside a leftover temporary file; the lock comes to be another writer's while a grant holds it; and a fresh lock takes the place of a crashed writer's between a writer's judgement and its takeover
- **THEN** the second grant changes nothing, the others are `edge-credential-conflict` until the rotation, which takes; all five changes take effect; both writes are `configuration-changed` and the hand's change stands; the live lock is `edge-credentials-busy`, the gone one's lock and temporary file are taken over and removed, and the other writer's lock stands after the grant; and the writer that found a fresh lock puts it back, refuses with `edge-credentials-busy` and writes nothing

#### Scenario: A SIGHUP while the runtime starts
- **WHEN** a runtime with an edge gets SIGHUP while a module's start is still running
- **THEN** once it is ready it logs one `runtime.edge.reloaded` record with `succeeded`, after `runtime.edge.serving`

### Requirement: Route map of the old Hub

The runtime SHALL keep a route map of every route the old Hub serves in `apps/hub/src/server.ts` and its route modules, each with its 2.0 replacement or recorded drop and the story that delivers it, never a replacement left to no owner. The dashboard's `/`, `/dashboard.js` and `/dashboard.css` are served again (see "Gateway routes"). A request to a route the gateway does not serve SHALL answer 404 with `not-found`, whose detail names the replacement when the map knows the route, and SHALL be logged as `runtime.edge.refused` with `bunny.route` `other`, the route's template in `http.route` and its method in `http.request.method`, never the path's values. The old Hub's session label command SHALL map to the core's `session-label-set` command and its dashboard control, owned by #1006, its playback routes to the playback module's `GET /api/v2/families/playback`, `sync playback` and `bunny.cmd.playback-control.<id>`, and its lighting routes to the LIFX module's `GET /api/v2/families/device`, `sync device and lifx-light` and `bunny.cmd.<family>.<bulb>`.

#### Scenario: Every route mapped
- **WHEN** a test parses the old Hub's server and automation routes
- **THEN** it finds at least 30 routes, every one is in the map, and requests to a lifecycle, a controller, an automation route and the old Hub's health answer `not-found` and are logged with their templates, with no device ID from the path in a record

### Requirement: Operator approval recovery

The core SHALL answer the `approval-recover` command on `bunny.cmd.approval-recover.<session>` through its session logic, carrying the old Hub's `recover-approval`. It SHALL retire the one approval marker without an attention ID that the session holds on `turnId`, only while a core restart left the session's running work unconfirmed, the only marking the core keeps (Hub #1947), so silence alone SHALL never allow it; commit before it replies `accepted`; and publish `attention-cleared` with cause `recovered` and the session at its new revision in the command's trace, with no outcome. It SHALL refuse an unknown session with `not-found`, an `expectedRevision` other than the session record's revision with `revision-conflict`, and a session with no such marker or confirmed work with `invalid-state`, changing nothing. The gateway SHALL send it as the caller's source from `POST /api/v2/commands/approval-recover` to a caller with `control`, and from the MCP tool `core_recover_approval`; a remote part with `control` MAY request it through the SDK edge. The core's manifest SHALL contribute the MCP read tool `core_sessions`.

#### Scenario: Recovery only while evidence is uncertain
- **WHEN** an approval without an ID is raised on a turn, an operator recovers it while work is confirmed, for an unknown session, after five minutes of silence, then after a core restart with a stale revision, for another turn, with the current revision, and again
- **THEN** the answers are `invalid-state`, `not-found`, `invalid-state`, `revision-conflict`, `invalid-state`, `accepted` and `invalid-state`; the accepted recovery clears the marker with an `attention-cleared` occurrence of cause `recovered` in the command's trace, and the core publishes no outcome

#### Scenario: The sessions tool
- **WHEN** `core_sessions` is read before the core starts, and then with no filter, `q`, `provider` and a session ID
- **THEN** it answers `unavailable` first, then the `session/3.0` records at the core's revision, filtered by label, title, project or session ID ignoring case, and by provider

### Requirement: Offline tools hold the runtime's lease

`holdRuntimeLease(stateDir)` in `apps/runtime` SHALL take the core's lease on a state directory, the exclusive transaction on `modules/core.sqlite-owner` that the core holds from its start until it stops, without waiting, and SHALL hold it until `release`. It SHALL refuse with `runtime-running` while a runtime or another tool holds it, and with `lease-unavailable` when the lock file is not a regular file private to the user. It SHALL create `modules/` and the lock file, owner-only, when they are missing, as the core does, and SHALL write nothing to the lock file. An offline tool that changes a module's files, such as the Pixoo library migration, SHALL hold the lease for as long as it runs.

#### Scenario: A tool and a runtime on one state directory
- **WHEN** a runtime runs on a state directory and a tool asks for the lease
- **THEN** the tool is refused `runtime-running`; and when a tool holds the lease and a runtime starts, the runtime's core fails to take it and the runtime exits 1 with `core-failed`

### Requirement: A disposable run on a migrated Pixoo library

The runtime verification adapter SHALL offer the run scenario `pixoo-migrated`: its seed SHALL write a synthetic Pixoo library of the installed schema version 3 to `<data>/pixoo-library`, run the Pixoo library migration's `migrate` and `verify` into the run's state directory, keep each one's JSON line in `<data>/migration/`, and fail the start unless both exit 0. The run SHALL then start the shipped runtime, with each module's simulated section, on that state directory, so a reviewer reads the migrated library through the gateway and runs the tool by hand against the run's library.

#### Scenario: The shipped runtime on a migrated library
- **WHEN** a run starts with `pixoo-migrated`
- **THEN** both kept lines report zero mismatches, the Pixoo module is running, the gateway's `pixoo-playlist` and `pixoo-rendition` families hold the migrated playlists, with their items in order, and renditions, and the tool asked to verify the run's state directory while the runtime runs is refused `runtime-running`

### Requirement: Action dispatcher and tracker

The core SHALL dispatch every device command, moment and mode change through one dispatcher, and track each as one operation (ADR 0012, "High-impact messages"; Hub #782). The gateway's action routes and MCP's `core_send_command` SHALL call it through the core module's `actions`, and core parts, such as automation, moments and the Hub mode, through `CoreHandle.dispatch`. An action SHALL be a command on `bunny.cmd.<family>.<target>` whose subject is the target, a type `org.bunny.<entity>.<verb>.requested`, a schema and an object payload, with who asks for it and an optional request ID, which one is generated without. The dispatcher SHALL refuse, before anything is recorded or sent, a malformed key, type, payload or request ID with `invalid-request`, a subject that is not its key's target with `invalid-message`, and the core's own operator commands, `approval-recover` and `notice-acknowledge` (`DIRECT_COMMANDS`), with `invalid-request`.

It SHALL record the action as `sent` in the core store before it sends anything, so a full disk refuses it with `unavailable` and the detail `storage-full` before any reply could say accepted, and nothing is sent. It SHALL send the command once, as `bunny/core`, with its kind's reply deadline as its expiry, inside a server span `bunny.command.request` that the command's request continues, record the owner's reply, and answer the caller with it: `accepted`, the owner's or the bus's refusal, or `uncertain-result`. The kinds and their deadlines, from the moment the action was recorded sent, SHALL be:

| Kind | Families | Reply deadline | Outcome deadline |
| --- | --- | --- | --- |
| device | every command to one device, a module's own families included | 5 s | 30 s |
| moment | `moment-play` | 5 s | 150 s |
| mode | `mode-set` | 5 s | 60 s |

The operation's state machine SHALL be: `sent`, then `accepted` on the owner's `accepted`, then `completed` with the outcome's result and evidence; `rejected` on a refusal, failed with evidence `none`, since a rejection proves no effect; `expired` when the command was still queued at its reply deadline, failed with evidence `none`; and `uncertain` when the handler had it at its reply deadline or no outcome arrived by the outcome deadline, with evidence `none` and `uncertain-result`. A late outcome SHALL complete the record: a definitive one, `succeeded` or `failed`, SHALL replace an uncertain result, history keeping both; an uncertain one SHALL add only its evidence to a definitive result; and a `succeeded` and a `failed` outcome for one operation, in either order, SHALL keep both, with the operation in `conflict` for a person, arrival order never picking a winner. A reply after an outcome SHALL only record what the owner said. A request ID SHALL name one action, ever: the same caller asking for the same action again SHALL get what that action got (`accepted`, its refusal, or `uncertain-result` while its reply is unknown) and nothing SHALL be sent; another action or another caller under that ID SHALL be refused with `duplicate-conflict`. Nothing SHALL ever send a command again: not a timed-out or uncertain one, not after a restart, which SHALL only let each pending operation's deadline pass, ending it `uncertain`. A clean stop closes the core's participant before the core stops, which settles the dispatcher's own requests: an action whose owner's handler has it with no reply SHALL end `uncertain` at once, with `uncertain-result` and the detail `the requester closed before the reply`, not at its deadline, and one still queued SHALL end `rejected` with `cancelled`, failed, never having run. Each step SHALL commit with its history row and each part's rows for it in one transaction, and SHALL be logged once, in the action's trace: `command.queued`, `command.admitted`, `command.rejected` at its code's level and `command.completed` (INFO for success, WARN for a failed, uncertain or conflicting result, and `bunny.reason` `timeout` at a deadline). The tracker's rows with a failed, expired, uncertain or conflicting result SHALL be the rows #923 turns into inbox items.

The exact ONN focused-text family SHALL omit plaintext from durable operations and retain an omitted-payload marker plus a domain-separated private HMAC over canonical caller, request ID, target/key, type, schema, guards and input. Transport time and trace SHALL be excluded. One independently stored private key SHALL have a pinned identity; a missing, replaced or unsafe key SHALL refuse sensitive effects without erasing prior fences. Private identity storage exhaustion SHALL refuse with `capacity` before sending. This exception SHALL preserve normal action tracking and outcome/history semantics for all other commands.

The exact `art-stage` family SHALL omit its payload from durable operations in the same way, under its own digest domain, so a stage's bytes never grow the tracker or enter history. The bytes SHALL still reach the command's responder. Any stored omitted payload SHALL forbid creating a replacement private key, and the core SHALL look for one only when no key is pinned. The dispatcher SHALL refuse, with `forbidden` and no operation, `art-request/2.0` unless `requestedBy` is `bunny/parts/dashboard`, `art-auto` unless it is `bunny/core`, and `art-stage` and `art-ambient-set` unless it is `bunny/modules/art`.

#### Scenario: Sent, accepted, completed
- **WHEN** an operator's action reaches a module that accepts it and reports its outcome
- **THEN** the operation is `completed` with the outcome's result and evidence, its owner and command kept, and its payload kept except for the defined request versions with omitted payloads; history holds the steps `sent`, `reply accepted` and `outcome completed` with the outcome itself; each change reached the parts; the module got the command once, from `bunny/core`; and the core logged `command.queued`, `command.admitted` and `command.completed` in one trace with the outcome

#### Scenario: A refusal, a stopped module and an expiry
- **WHEN** a module refuses an action, an action's family has no running module, and an action waits behind one the module's handler holds past the reply deadline
- **THEN** the first two are `rejected`, failed with evidence `none` and their codes, the queued one is `expired` and never reached the module, and the held one is `uncertain`; once released its outcome completes it, and history keeps the uncertain step and the outcome

#### Scenario: An outcome deadline
- **WHEN** an accepted action has no outcome by its kind's outcome deadline, on the runtime's clock, and its outcome arrives later
- **THEN** a millisecond earlier it is still `accepted`, at the deadline it is `uncertain` with a WARN record, and the late `failed` outcome completes it while history keeps both; nothing was sent again

#### Scenario: A restart while an action is pending
- **WHEN** the runtime stops while an accepted action waits for its outcome and starts again on the same state directory
- **THEN** the action is still pending, ends `uncertain` at its deadline, is never sent again, and the same request ID answers what it got without sending

#### Scenario: A clean stop while an action is unanswered
- **WHEN** the runtime stops cleanly while the owner's handler holds one action with no reply and a second waits queued behind it, and starts again on the same state directory
- **THEN** the held one answers `uncertain-result`, `the requester closed before the reply`, and is `uncertain` at the stop, not at its deadline, which later adds nothing; the queued one answers `cancelled` and is failed, never having reached the module; and the restart sends neither

#### Scenario: Late and conflicting outcomes
- **WHEN** an action's module reports `succeeded` and later `failed` for it, another reports `failed` and later `succeeded`, and each sends its last outcome again unchanged
- **THEN** each operation is in `conflict` with both outcomes kept, the parts hear of the conflict, and each retransmission is acknowledged again and changes nothing

#### Scenario: One request ID, one action
- **WHEN** the same caller sends the same action twice under one request ID, then another payload under it, another caller uses it, and a refused action is sent again
- **THEN** the second answers `accepted` and sends nothing, the next two are `duplicate-conflict`, the refused one answers its refusal again, and each was sent once

#### Scenario: What is no tracked action
- **WHEN** the dispatcher gets a state key, a subject that is not its key's target, an approval recovery, a malformed request ID, a moment and a mode change nobody answers
- **THEN** the first four are refused before anything is recorded, and the moment and the mode change are tracked as kinds `moment` and `mode` with their deadlines, failed `unavailable`

#### Scenario: A full disk
- **WHEN** the core store is full and an operator sends an ordinary action
- **THEN** it is refused with `unavailable` and the detail `storage-full`, nothing is recorded, and the module never gets the command

#### Scenario: Sensitive semantic duplicates
- **WHEN** an ONN text request repeats with the same semantic content but a different transport timestamp/trace, or repeats after restart
- **THEN** its retained reply is returned without transmission and no plaintext is retained
- **WHEN** caller, target, schema, guards or input differs under the same request ID
- **THEN** duplicate-conflict is returned without an effect

#### Scenario: A stage's bytes are omitted
- **WHEN** a stage is dispatched, repeated, repeated with other bytes, and repeated after a restart
- **THEN** its responder got the whole bytes once; the operation has an empty payload and an omitted marker; neither the core store, its write-ahead log nor the logs hold the bytes; the repeats answer what the first got and send nothing; and other bytes are `duplicate-conflict`

#### Scenario: An art command from another requester
- **WHEN** any source other than a family's one requester asks for that art family
- **THEN** the dispatcher answers `forbidden`, records no operation and delivers nothing

### Requirement: Outcome intake and acknowledgment

The core SHALL take every state, removal, occurrence and outcome another participant publishes, on one subscription to every published key, so history keeps each participant's messages in order; it SHALL leave a hook's lifecycle observation to its reducer and keep no acknowledgment. The intake SHALL commit in bounded groups, at most 100 messages or about 50 ms of its own work each, with a turn of the event loop between groups, so a burst never holds the runtime for one commit per message; within a group each message SHALL keep its own verdict, as below, and a full disk SHALL refuse the whole group. A message delivered to the intake but not yet committed is lost when the intake queue overflows, when the runtime crashes or stops before the message's group commits, or when a full disk refuses that group. On an overflow the bus drops what the subscription's bounded queue cannot hold, and the core SHALL record each such gap as `operation.failed` with `capacity` and the dropped count. An outcome is never lost in these ways, since it stays unacknowledged in its module's outbox until the core commits it and comes again at the module's next start; an occurrence or removal is lost, and a lost state's change shows in its entity's next state. It SHALL drop a duplicate removal, occurrence or outcome by `(source, id)` durably, since history keeps each whole message once, across restarts. It SHALL refuse the same `(source, id)` with other content as `duplicate-conflict`, record it at WARN, keep the message apart for diagnosis, the latest 1,000, and change no operation, open no inbox item and send no acknowledgment. An outcome SHALL advance the operation whose request ID it names, when its subject is the operation's target, its type the command's outcome type and, once the owner replied, its source the owner; any other outcome SHALL be kept in history only.

Once a new outcome commits with its history rows and its operation's change, the core SHALL acknowledge it to its module with `outcome-recorded` (`bunny-message-profile`, "Outcome acknowledgment"), added in that transaction so it goes out after the commit. It SHALL acknowledge an exact duplicate again, with no durable work and no second change, so a lost acknowledgment recovers at the module's next start. A commit the store refuses SHALL send no acknowledgment, so the module keeps the outcome and sends it again. Every intake record SHALL be `message.received`, carrying the incoming message's trace and span: INFO for an outcome, occurrence or removal taken and for a duplicate outcome, which recovers an acknowledgment, DEBUG for any other duplicate, WARN for a conflict, and, for one the store refused, its code at that code's level, so a full disk's `unavailable` is WARN. Each module shipped with the runtime SHALL forget an acknowledged outcome through its outbox (`bunny-sdk`, "Per-module outbox").

#### Scenario: A module's crash between saving and reporting
- **WHEN** a module saves an outcome and the runtime stops before it goes out, and the runtime starts again
- **THEN** the module reports it at its start, history takes it once, the operation completes, the module is acknowledged, and no command is sent again

#### Scenario: A resent outcome
- **WHEN** the core's acknowledgment of an outcome is lost and the module restarts
- **THEN** the module sends the outcome again, the core records it as a duplicate at INFO, acknowledges it again and keeps one history row, and the next start sends it no more

#### Scenario: A reused (source, id)
- **WHEN** a module sends an outcome again with its message ID and other content
- **THEN** it is refused with `duplicate-conflict` at WARN in the message's trace, kept for diagnosis, the stored outcome stands, no part hears a change and no acknowledgment is sent

#### Scenario: A full disk
- **WHEN** an outcome arrives while the core store is full, and is sent again once there is room
- **THEN** the first is refused at WARN with `unavailable` and not acknowledged, its operation stays pending, and the second completes it and is acknowledged

#### Scenario: A burst
- **WHEN** a module publishes 600 occurrences in one turn
- **THEN** history takes all 600 in a few grouped commits, a timer set after the burst runs between two of them, and a service process at the default lag limit stays up

#### Scenario: Verdicts within a group
- **WHEN** one group holds a copy of a message history holds, the same `(source, id)` with other content, a new occurrence with its copy and a conflicting one, a duplicate outcome and a new outcome with its copy
- **THEN** each copy is a duplicate, each conflict is refused and kept, the duplicate outcome is acknowledged again, the new outcome completes its action and is acknowledged once, and the group commits once

#### Scenario: An intake queue overflow
- **WHEN** a module publishes more messages in one turn than the intake's queue holds
- **THEN** the core records one `operation.failed` with `capacity` and the dropped count, and history takes every message that was not dropped

#### Scenario: Trace context on the intake record
- **WHEN** the core takes an outcome, and a disposable run's follow query asks for that outcome's trace
- **THEN** the core's `message.received` carries the outcome's trace and span, and the trace query finds it with the outcome's publication

### Requirement: Core history

The core SHALL keep history in private rows of the core store, with no time limit, each written in the transaction that commits what it records: every removal, occurrence and outcome whole, the core's own and every other participant's; each state change, the core's own and every module's, as a compact change event, what changed since the record of that entity's last row (`previous`, its revision, or null for a new entity, whose every member changed), each changed top-level member with its new value and each removed member, never a whole snapshot, a state that is stale adding nothing; and each step of every tracked action, as its event, status, result, evidence, error and the outcome that caused it. A removal SHALL leave a tombstone at its revision, so a late state at or below it adds nothing. History SHALL keep no hook's raw lifecycle observation, whose changes it keeps, and no acknowledgment. Viewing history SHALL never trigger a device or automation; its read API with filters and the timeline are Hub #923's (owner decision, 2026-10-07).

History SHALL keep changes, and repeated readings as spans (#1772, owner decisions 1, 2 and 4 on #1768). A state whose record holds the same state as the record of its entity's last row, as the contracts package's `sameState` decides with the family's bookkeeping members (the requirement "Bookkeeping members of state families" of the message profile), SHALL write no row: it SHALL update the entity's open span, which keeps when the stretch started, its last confirmation, how many readings history took in it, and the last revision, message ID and type a reading carried, in a table outside the rows, in the same transaction. For the `session` family, history SHALL also set aside the record's `observedAtMs` and `lastEvidenceAtMs` and its work, attention and outcome claims' `evidenceAtMs`, by its own rule rather than a bookkeeping declaration (Hub #1947, owner decision of 2026-11-21, which revises #1768 decision 6 for session evidence instants only): a session state whose only changes are those instants SHALL write no row and SHALL confirm the open span. At such a confirmation the record rebuilt from the rows SHALL equal the published record but for its revision and those instants, which keep the last row's values; the span SHALL hold the published revision, message ID and type, and the confirmation's instant, history's commit time on the core's clock. That instant matches the record's `lastEvidenceAtMs` while the clock runs forward; after the clock steps back the record keeps its later instant, since a session change's instant never goes back, and the two differ. A state that differs SHALL write a change row whose `changed` holds every top-level member that differs from the last row's record, bookkeeping values included, so a record rebuilt from the rows equals the published record at each change row; the row SHALL carry the span it closes as `span` (`sinceAtMs`, `lastConfirmedAtMs`, `confirmations`) when history took more readings in the stretch than the row that opened it. For a family that a module's registration declares as published on a poll, a confirmation that comes more than four polling intervals, and more than two minutes, after the last one SHALL write one gap row: a change row with the moved values, the silence as `gapMs` and the span it closes. A family published only when something happens SHALL have no gap rule. A removal of an entity whose open span holds readings beyond its row SHALL first write a change row that changes no member, carries the last row's revision as both `revision` and `previous` and no message ID, closes the span with the last confirmation's time and count, and carries `closedBy: 'removal'`, so a record rebuilt at it equals the published record at that revision; then the removal whole. A state below the last confirmation's revision, and the last confirmation's message again with the same state, SHALL add nothing; a state that reuses that message ID with another state SHALL be a change. Each confirmation SHALL keep its own instant, and a silence that is negative because the clock stepped back SHALL be no gap; a clock that steps back and then forward by more than the gap therefore writes one gap row for a silence that did not happen. A verified core owner settings edit SHALL use the narrow retention exception in “Core history fact log” when ordinary compaction would omit it. Fact contents SHALL never be updated or deleted. The fact log SHALL stay gapless, and a read after a sequence SHALL return rows only. The latest-record table SHALL keep its five columns, so the release before this change still opens and writes the store. Each span SHALL keep the revision of the entity's last row it was written against; a span whose kept revision differs from the latest-record table's, because such a release took a reading of its entity at a revision other than the span's row, SHALL be reset to an unknown start (`sinceAtMs` null), and a span of an entity that release took no reading of SHALL be kept. A row that release wrote at the revision of the entity's last row, with no higher revision after it, is not detected; then only the `span` member of the next row this release writes for that entity is wrong, when that row carries one. The span migration SHALL leave stored rows as they are.

#### Scenario: What changed
- **WHEN** a module publishes a record, a change of one member, the same record again, an older one, a record without a member, an occurrence twice with one ID, a removal and a later state at the removal's revision
- **THEN** history holds three change events, the first with `previous` null and every member, the second with the one member, the third with the member removed, then the occurrence once and whole, and the removal, and nothing else

#### Scenario: The core's own changes
- **WHEN** a hook observes a session start and an approval prompt
- **THEN** history holds the two session states as change events, the second holding only what changed, and `attention.raised` whole, in the commits that published them

#### Scenario: Repeated readings are a span
- **WHEN** a Wemo plug publishes ten readings every 5 s whose only change is the reading time
- **THEN** history holds one change row, and the plug's span starts at the first reading, was last confirmed at the tenth and counts ten readings

#### Scenario: A change closes the span
- **WHEN** the plug then reports its power off
- **THEN** history writes one change row with the desired and observed members, the moved reading time included, `previous` the first row's revision, and the span it closes, and a new span opens

#### Scenario: A busy agent session
- **WHEN** a working session publishes only a moved evidence time once a minute for three minutes, then its turn ends, then a new turn publishes twice more and the session expires
- **THEN** the three publications write no row and the session's span counts four readings, the turn's end writes one change row with the moved instants and the span it closes, so the record rebuilt there equals the published record, and the expiry writes a closing row at the new turn's revision with three readings, then the removal

#### Scenario: A gap
- **WHEN** the plug, polled every 5 s, falls silent for two minutes and then for two minutes and one millisecond, a vacuum polled every 60 s falls silent for four minutes and then for longer, and a Nanoleaf device record falls silent for an hour
- **THEN** only the plug's second silence and the vacuum's longer one each write one gap row with its silence and closed span, and the Nanoleaf record writes none

#### Scenario: A removal closes the span
- **WHEN** an entity with confirmations beyond its row is removed, and its last confirmation and a state at the removal's revision arrive later
- **THEN** history writes a change row with no changed member, the last row's revision, no message ID, the closed span and `closedBy: 'removal'`, then the removal whole; a record rebuilt at the closing row equals the record published at its revision, and the late states add nothing

#### Scenario: A confirmation at the last row's revision
- **WHEN** a publisher repeats the revision of its last row seven times, and another entity's confirmation at its row's revision is followed by a reading ten minutes later
- **THEN** the first span counts seven readings from its known start, and the second reading writes one gap row whose span keeps its known start

#### Scenario: Stale and resent states
- **WHEN** a state below the last row's revision, a state below the last confirmation's revision and the last confirmation again arrive
- **THEN** none writes a row and the span counts the confirmation once

#### Scenario: A reused message ID or a clock stepping back
- **WHEN** a state reuses the last confirmation's message ID with another state; the clock steps back three hours, readings go on for ten minutes and then stop for thirty; and, on another entity, the clock steps back a minute and then forward again
- **THEN** the first writes a change row; the backward step writes no gap row and the outage writes one; and the step back and forward writes one gap row for a silence that did not happen, the rule's known wrong case

#### Scenario: The previous release in between
- **WHEN** a store this release wrote is opened and written by the release before it, then by this release again
- **THEN** the previous release starts, writes a row per reading and leaves the span table alone, and this release resets the span of each entity it took a reading of to an unknown start, keeps the others, carries a reset span on its next change row and keeps one gapless order

### Requirement: Action routes

With an edge, the gateway SHALL serve `POST /api/v2/commands/<family>` to a caller with `control`: `{target, data, requestId?}`, the device's routing ID, the command's payload without a request ID and an optional request ID, sent through the core's dispatcher as `bunny.cmd.<family>.<target>` for the caller's source, with the type `org.bunny.<entity>.<verb>.requested` and the schema `<family>/2.0` that follow from the family. The route SHALL check the command against its family's schema, as the edge checks a remote message, before the dispatcher has it: a body or target that is malformed, a payload that names a request ID or fails the schema, a family that is no command family, and the core's own operator commands SHALL be `invalid-request`, a family whose schema the runtime does not know `not-found`, and nothing SHALL be tracked or sent. A known family that no running module answers passes the check: the dispatcher SHALL track it, and the bus's refusal SHALL answer it, 503 `unavailable`, recorded failed. It SHALL answer `{"schema": "command-reply/2.0", "status": "accepted", requestId}`, or the dispatcher's refusal or `uncertain-result` in the shared error body at its status, and `unavailable` when the runtime hosts no core or the core is not running. MCP SHALL offer `core_send_command`, `{family, target, data, requestId?}`, to a credential with `control`, which sends the same action. At the SDK edge, a remote grant SHALL request only the core's operator commands directly (`DIRECT_COMMANDS`): a device's command, a moment, a mode change and a module's own family, module-internal ones included, SHALL be `forbidden`, so no action bypasses tracking.

#### Scenario: An operator's action
- **WHEN** an operator sends a lamp switch on the action route, sends it again under its request ID, sends another under that ID, and sends one without a request ID
- **THEN** the first answers `accepted` with its request ID and is tracked to its outcome as the operator's; the second answers the same and sends nothing; the third is `duplicate-conflict`; the fourth gets a generated request ID; and the lamp switched once for the first

#### Scenario: Registry codes for invalid input
- **WHEN** the route gets a body that is not JSON, an extra member, a target that is not a routing ID, a payload with a request ID or outside its schema, a malformed request ID, a family whose schema the runtime does not know, a family that is no command, a state family, the core's notice acknowledgment, a reader's and a hook's action, a query and no token
- **THEN** they answer 400 `invalid-request` for the malformed ones, 404 `not-found` for the unknown family, 403 `forbidden` for the reader and the hook, and 401 `unauthenticated` without a token, nothing reaches the lamp, and the refusals are logged by route template, never what the caller sent

#### Scenario: A known family with no running module
- **WHEN** an operator sends an action of a known command family that no module in the runtime answers
- **THEN** it answers 503 `unavailable`, not `not-found`, and the operation is tracked, `rejected`, failed with `unavailable`

#### Scenario: Direct requests at the edge
- **WHEN** an operator's remote part requests a lamp switch, a mode change and a notice acknowledgment directly through the SDK edge
- **THEN** the first two are `forbidden`, and the third reaches the core, which answers it

#### Scenario: MCP's action
- **WHEN** an operator calls `core_send_command` with a valid and an invalid payload, and a reader calls it
- **THEN** the first answers `accepted` and is tracked as the operator's, the second answers `invalid-request` in the shared error body, and the reader's never reaches the core

#### Scenario: Without the core
- **WHEN** the runtime hosts no core and an operator sends an action
- **THEN** it answers 503 `unavailable` and nothing is sent

### Requirement: Agent hooks and Codex Desktop in the catalog and disposable runs

The harness contract SHALL include a `hook` call that runs the 2.0 hook script (`runtime-agent-hooks`) once, as a client's hook command does, with an unchanged lifecycle 1.x producer file naming the runtime's port and a payload on stdin, and that, asked with `runtime: 'stopped'`, runs it while the runtime is stopped and starts the runtime again on the same state directory and port afterwards. Each execution adapter SHALL grant the agent hooks' converted producer credential (`PRODUCER`, with `ingest` alone, under a run-generated token in the Hub's form with the synthetic prefix `tok_SYNTHETIC835`) beside the parts' credentials, and its `gateway` call SHALL also act as that producer. The hook's environment SHALL carry no Claude Code variable and no `CODEX_HOME` of the process that runs it. The catalog SHALL also cover the agent hooks through the 2.0 hook script and the Codex Desktop module with a simulated marker (`runtime-codex-desktop`). In a disposable run the supervisor SHALL write the producer file once it knows the runtime's port, at `<data>/config/producer/producer.json`, owner-only; its harness API SHALL drive the simulated marker, and its restart SHALL take an optional `holdMs`, a whole number of milliseconds up to 10,000, for which it keeps the runtime stopped before it starts it again; the runtime's child SHALL reach the simulated marker over its IPC channel without a path; and the served candidate SHALL include the hook script and the module's build, whose sources `build-current` watches.

#### Scenario: Agent hooks on both transports and in a run
- **WHEN** `agent-hooks` runs in process, through the edge and in a disposable run: the hook script reports a Claude Code session's start, a prompt with a private canary, a permission dialog, a concurrent tool completion and the turn's end; the producer's credential sends a command and reads; a hook runs while the runtime is stopped; and the next hook runs after the restart
- **THEN** each hook exits 0 within 3 s and writes nothing; the session appears quiet with its project, holds the turn, keeps the approval pending through the completion and clears it with cause `turn-ended` at Stop with a finished notice; the producer's command and read are `forbidden` and its authority is `ingest`; the hook while the runtime is stopped is lost, so after the restart the session keeps its turn and its finished status, with no work to mark unconfirmed, until the next hook starts a new turn and confirms work on it; and no record, message or answer holds the canary or a token

#### Scenario: Codex Desktop's marker on both transports and in a run
- **WHEN** `codex-desktop-read` runs in process, through the edge and in a disposable run
- **THEN** it passes as `runtime-codex-desktop` "Simulated marker and acceptance tiers" requires, and every message the parts see follows profile 2.0

### Requirement: Core save cost

The core store SHALL measure each save that commits: one transition's commit, from before it serializes the changed session rows until the outbox's transaction has committed, before any of its messages is published. A save's time SHALL be read from a monotonic clock. The store SHALL log `storage.cost.high` at WARN as one save takes longer than 100 ms, carrying its time in whole milliseconds rounded up in `bunny.save.duration_ms`; the condition SHALL be recorded once per run, and the first save back within its limit SHALL log `storage.cost.normal` at INFO with that save's time. The size condition and its `bunny.state.bytes` record SHALL be retired with the state block, since one row per session and at most 128 sessions keep every save far below the old limit. Both records SHALL carry `bunny.operation` `storage` and no other field, never a session's content. A save that does not commit SHALL change neither condition, the runs SHALL be kept in memory only, and a logger that throws SHALL lose only its record: the save SHALL stand. Part transactions that write no session row SHALL NOT be measured.

#### Scenario: A state block past its limit
- **WHEN** the core holds 128 sessions with the largest notices and attention its limits allow, and saves change each of them
- **THEN** no save logs a size record, because no state block exists, and only the time condition can record a costly save

#### Scenario: A slow save
- **WHEN** saves take 5 ms, exactly 100 ms, 100.25 ms, 250 ms, 5 ms and 5 ms of work in their transactions, and each message's publication after its commit takes a second
- **THEN** the store logs one `storage.cost.high` WARN with 101 ms and one `storage.cost.normal` INFO with 5 ms, publication counts toward no save, and every save commits

#### Scenario: A save that does not commit
- **WHEN** a slow save commits, a quick one is rolled back by a part that throws, and then a quick save commits
- **THEN** the store logs the WARN, nothing for the refused save, and the INFO only for the save that committed

#### Scenario: A logger that throws
- **WHEN** a slow save and then a quick one commit while the logger throws on every record
- **THEN** both observations are accepted at two consecutive revisions, and the session rows hold the second

### Requirement: Observe the verification child's private home without inspecting process environments

Disposable runtime verification SHALL obtain HOME as one bounded, child-observed field over the directly forked child's private IPC channel, for both fixture and shipped runtimes (Hub #1015). It SHALL NOT read process-environment files or serialize an environment object. Only the current child and generation may supply the observation; every spawn SHALL reset prior evidence. Missing or malformed evidence SHALL leave the existing private-state check failing, and an observed path outside the run SHALL fail it. Startup SHALL wait at most one second after runtime readiness for the observation, without inferring a value or resending. The observation SHALL remain in the existing private boundary report, with no new log or diagnostic payload. Open-file, default-state, credential-file, network guard, restart and cleanup checks SHALL retain their existing behavior.

#### Scenario: Both entry points report their own home
- **WHEN** a disposable fixture or shipped runtime starts with a private run HOME
- **THEN** verification observes that child's HOME through IPC and the existing private-state check passes when its other conditions hold, without reading a process-environment file

#### Scenario: Missing or invalid home evidence
- **WHEN** the current child reports no HOME, a malformed or oversized report, or an absolute HOME outside the run
- **THEN** private-state verification fails, no environment object is serialized, and no intended launch path substitutes for missing evidence

#### Scenario: A restart replaces the observation
- **WHEN** a runtime restarts and an old child or generation reports a HOME
- **THEN** that report cannot qualify the new child, which starts with missing evidence and qualifies only through its own valid report

#### Scenario: Process-environment inspection is reintroduced
- **WHEN** a runtime verification source adds a process-environment-file path
- **THEN** the source regression check fails without executing the read

### Requirement: The shipped list from module registrations

The runtime's build SHALL write a registry with one static import of the `registration` of each package in a folder under `modules/`, in folder order, so the runtime loads no module at run time and the shipped set is fixed when it is built (Hub #999). The shipped list SHALL hold the agent-session core first, by construction, then every registration that ships, each after the modules its `after` names, and otherwise by `order`, then by name. The list SHALL NOT assemble when a registration is named `core`, two registrations share a name, an `order` is not a finite number, an `after` names a module that does not ship, or registrations wait on each other. The shipped order SHALL be the one before registration: the core, then the playback, LIFX, Tidbyt, Pixoo, Nanoleaf and Codex Desktop modules.

#### Scenario: The core first, then each shipped registration
- **WHEN** the shipped list is built from registrations with orders, ties and an `after` that names a module with a higher order
- **THEN** the core is first, a lower order starts first, a tie starts by name, the `after` module starts before the one that names it, and a module that does not ship is left out

#### Scenario: A list that breaks a rule
- **WHEN** a registration is named `core`, two share a name, one names an unknown or an unshipped module in `after`, two wait on each other, or one's order is not a number
- **THEN** the shipped list does not assemble, and the error names the rule

#### Scenario: A module added in its own folder
- **WHEN** a throwaway module is written only under its own folder in a scratch checkout, with its registration, its simulated device and its scenario file
- **THEN** the registry the build writes imports it, the shipped list places it by its order when it declares itself shipped and leaves it out when it does not, the catalog's collection takes its scenario file, and its scenario passes in the in-memory harness on both transports

### Requirement: Harnesses drive registered modules through their registrations

The in-memory harness and a disposable run SHALL build and simulate each registered module through its registration's `simulation`, and SHALL keep code of their own only for the core and the fixture modules (Hub #999). The in-memory harness SHALL create each registered module's simulated device once, on its own clock and scheduler, so the device outlives the runtime's restarts and crashes. A disposable run's supervisor SHALL hold each registered module's `run` half, which outlives the runtime child, and SHALL answer each call the child's module makes over the IPC channel; a call the module abandons SHALL abort the supervisor's call, a runtime that ends SHALL abort its calls, and an answer that comes after SHALL be dropped. The supervisor SHALL hand each new child what the last one left, and SHALL push a simulation to the child's module when its registration asks. Both harnesses SHALL refuse a simulation whose device, action or other field the registration does not take, and the supervisor's state document SHALL key each registered device by its module's name. Both harnesses SHALL take one list of payload schemas, the fixture families' and every registration's, and one validator that registers each registration's families with its checks. The catalog SHALL hold the core's and the fixture modules' scenarios, and SHALL collect each registered module's scenarios and disposable runs from its own file under `tests/scenarios/modules/`, after the core's, in file-name order. A workflow check SHALL fail when a shared file of the runtime or the harnesses names a device module.

#### Scenario: The same catalog through registrations
- **WHEN** `npm run test:runtime:scenarios` and the disposable runs' tests run after the refactor
- **THEN** the catalog lists the same scenarios by name, each passes in process and through the edge, and the disposable runs keep the same run scenarios, capture steps and results

#### Scenario: A disposable run's link
- **WHEN** a module built over the link calls its device, a simulation is pushed, a call is abandoned, and the runtime that made a call ends
- **THEN** the call reaches the supervisor's device and the answer comes back, the push reaches the module's process, the abandoned call and the ended runtime's call abort the supervisor's own call, a call aborted before it is sent is never sent, and a device that refuses a call answers `failed`

#### Scenario: A shared file names a module
- **WHEN** a module's name, in any letter case and with its hyphens as hyphens, spaces or nothing, is added to a shared file
- **THEN** `npm run test:workflow` fails, naming the file, the line and the module, while the core's and a fixture module's names pass

### Requirement: Core storage classifies wrapped full-disk errors
The core store SHALL use the SDK full-disk classifier for errors raised while opening its tables and committing a transaction. A wrapped SQLite `SQLITE_FULL` or filesystem `ENOSPC` SHALL follow the existing full-disk path, preserving durable admission, no-publication-before-commit, and recovery behavior. The core's separate lease `SQLITE_BUSY` retry SHALL remain unchanged.

#### Scenario: Wrapped ENOSPC while opening the core store
- **WHEN** creating the core store tables fails with an error caused by `ENOSPC`
- **THEN** startup reports storage unavailable and the core records the existing full-disk failure state

#### Scenario: Wrapped ENOSPC during a core transaction
- **WHEN** a core transaction fails with an error caused by `ENOSPC`
- **THEN** the change is refused as full, no observation is published or committed, and the core retains its existing recovery behavior

### Requirement: Core storage readiness and recovery

The core SHALL admit public access to retained state only after the store opens and required startup recovery succeeds. Initial open and retry SHALL share one serialized recovery path under the same owner. A failure to commit an ordinary write SHALL NOT by itself make previously committed readable state unavailable.

#### Scenario: Incomplete startup

- **WHEN** the store cannot open, or startup recovery fails after statements or records load
- **THEN** retained history, inbox and session tools refuse with `unavailable`, even if storage now has room
- **AND** reads, inbox-only sync, inbox handling and notice acknowledgment neither initiate recovery nor dispatch commands

#### Scenario: Retrying incomplete recovery

- **WHEN** concurrent eligible requests or a scheduled startup retry arrive after backoff
- **THEN** only one recovery runs at a time, completed steps are retained, and a second capacity failure keeps the core unavailable
- **AND** after success the core serves the retained records, retires stale capture state, restores configured display targets and resumes pending deadlines without resending a command

#### Scenario: Stopping while storage opens

- **WHEN** the core stops during open or recovery
- **THEN** a late completion cannot admit work, resume timers or start another recovery step, and the owner releases the lease after work in flight finishes

### Requirement: The core publishes its operation records

The core SHALL serve the `operation` family through its sync and SHALL keep one record per tracked action, its tracker row's copy without the command's payload, as its own first core part. Each change of a tracked action SHALL save the action's record at the core's revision and add its state message to the core's outbox in the transaction that commits the tracker's change, so the record is published after that commit and never apart from it. The tracker's row SHALL stay the authority, and no record SHALL send or resend a command. After every tracked change, including settlement and late outcomes, the core SHALL remove the oldest settled projections by `sent_at_ms, id` until at most `MAX_OPERATION_RECORDS` (256) records remain or all remaining records are pending, publishing a removal with reason `retired` for each in the change's transaction. Pending records SHALL survive even above the limit. Projection retirement SHALL never delete tracker or history rows. State and removal messages SHALL retain the incoming outcome's trace when present, or the stored action's trace otherwise. The records SHALL outlive a restart, and a pending action's record SHALL turn uncertain at its deadline as its row does. The inbox (#923) SHALL reuse the family by request ID rather than keep another copy of the tracker.

#### Scenario: Requested, accepted and completed
- **WHEN** an action is dispatched, accepted and completed by its outcome, and a reader syncs the `operation` family alone
- **THEN** the core publishes the record `sent`, `accepted`, then `completed` with the outcome's result and evidence, each at a higher revision, a pending record carries no result, and the sync serves the latest record

#### Scenario: Refusals and deadlines
- **WHEN** an action is refused, and another reaches its outcome deadline with no outcome and later completes
- **THEN** the first record is `rejected`, failed with evidence `none` and the owner's code, and the second turns `uncertain` and then `completed` with the late outcome's evidence, and nothing is sent again

#### Scenario: The bound
- **WHEN** the bound is two, one action is pending, and three more complete
- **THEN** the two oldest settled records are removed as `retired`, the pending one stays though it is the oldest, and a sync serves the pending one and the newest

#### Scenario: Settlement after pending excess
- **WHEN** three actions are pending with a limit of two, the oldest settles without a new dispatch, and a later outcome advances its retired tracker row
- **THEN** all pending rows initially survive, settlement restores two projections, the old late update is retired again, and tracker/history rows and command counts remain unchanged by projection retirement

#### Scenario: Atomic failure and delayed publication
- **WHEN** a full disk or a later core part refuses a tracked transaction, or publication is refused after commit and the runtime restarts
- **THEN** a refused transaction changes no tracker, projection, history or outbox row and publishes no state or acknowledgment; a committed projection is readable through sync, and its stored messages publish after restart with unchanged identity, time and trace, without resending any command

#### Scenario: Expired and conflicting outcomes
- **WHEN** a command expires while queued, or succeeded and failed outcomes arrive in either order and one outcome is retransmitted unchanged
- **THEN** the queued action is expired and failed with no effect evidence, conflicting results publish conflict with the strongest evidence, and an exact duplicate changes no operation record or revision and sends no command

#### Scenario: A restart
- **WHEN** the runtime restarts with one completed action and one pending, and the pending action's deadline passes
- **THEN** a sync after the restart serves both records, and the pending one turns `uncertain` with nothing sent again

#### Scenario: Tier 1
- **WHEN** the catalog's `operation-records` scenario runs over both transports
- **THEN** a lamp switch the lamp holds shows `sent` with no result in the reader's copy, completes with the lamp's observation once released, the core published it `sent` first and `completed` last, and a failed switch says nothing reached the lamp

### Requirement: The module list names what each module serves

`GET /api/v2/modules` SHALL list for each module `serves`, the families it serves through sync now, as health lists them, when it serves any, so a browser, which cannot read health, learns the owners of a family that several modules serve (Hub #922).

#### Scenario: The same families as health
- **WHEN** a reader lists the modules of a runtime with the core and the configured sign
- **THEN** each module's `serves` equals its health entry's, the core's includes `operation` and the sign's `device`

#### Scenario: Modules without a current sync registration
- **WHEN** a module is refused at admission, fails before serving, runs without serving a family, or fails after it served one
- **THEN** the module's state remains listed, `serves` is omitted while it has no current sync registration, and its served-family description matches health

#### Scenario: Authenticated operation reads
- **WHEN** a read credential or a signed-in browser reads the operation family and a reader requests its snapshot
- **THEN** the routes serve the latest records without dispatching an action, and an unauthenticated family read is refused

### Requirement: Authenticated tracked session labels

The runtime SHALL admit `session-label-set` through its authenticated gateway using existing `control` authority over HTTP and MCP. The action SHALL pass through the tracker with caller attribution. Ordinary module/core dispatch and SDK command grants SHALL NOT admit this operator action, including attempts with copied identifiers or claimed authority in JSON. Existing direct operator commands SHALL retain their behavior.

#### Scenario: HTTP and MCP control admission
- **WHEN** a current authenticated control caller requests a session label through HTTP or MCP
- **THEN** the gateway admits one tracked action attributed to that caller

#### Scenario: Unqualified admission
- **WHEN** a read/ingest caller, ordinary module dispatch or raw SDK command attempts a label, or a caller's credential is no longer current
- **THEN** the runtime refuses it without changing the label or recording a successful outcome

#### Scenario: Copied or mutated request facts
- **WHEN** a second command copies an admitted request ID or the caller mutates its original payload while admission waits
- **THEN** only the command bound to the originally admitted immutable action can change the session

### Requirement: Guarded durable label completion

The core SHALL set a label with user provenance or clear it through its session logic, retaining explicit-user precedence and title/native neutral fallback. It SHALL refuse an unknown session with `not-found` and an unequal session-record revision with `revision-conflict`, including an intervening due transition. The session save, tracker completion, history, outcome and participating tracked projections SHALL commit atomically before a successful reply. A same-user-label or already-clear request SHALL complete without inventing a session revision. Metadata completion SHALL NOT claim physical-device evidence.

#### Scenario: Set, clear and restart
- **WHEN** a control caller sets and then clears a session label using its current revision and the core restarts
- **THEN** each completed change is reflected in the session record and retained history, user precedence holds when set, and the fallback is restored when cleared

#### Scenario: Revision and existence refusals
- **WHEN** the session is unknown or its revision changes before the label mutation, including a due transition queued ahead of it
- **THEN** the core returns `not-found` or `revision-conflict` respectively and leaves the current session unchanged

#### Scenario: No-op
- **WHEN** the current user label already equals the request or the session already has no label and clearing is requested
- **THEN** the tracked action completes durably and the session record retains its revision

#### Scenario: Live operation projection
- **WHEN** a label action completes, including a no-op or a result arriving after transport uncertainty
- **THEN** the real operation projection is published in the outcome's transaction and its live copy agrees with a fresh snapshot of the completed operation

#### Scenario: Transaction failure
- **WHEN** state saving, outcome validation, a tracked projection or storage capacity prevents the transaction from committing
- **THEN** the session, completion, history and outcome roll back together, no success is reported, and the core preserves its existing recovery behavior

### Requirement: Label identity and deadline recovery

The tracker SHALL preserve request deduplication and never resend an already recorded label action after retry or restart. A repeated request identity SHALL match the original caller, target, family, schema and payload and SHALL NOT replace its admission context. A request deadline SHALL retain uncertainty while admitted work can complete later. Committed outcomes pending publication SHALL be published after recovery without rerunning the label command; unrelated maintenance SHALL NOT complete that action.

#### Scenario: Concurrent and restarted duplicates
- **WHEN** the same action is dispatched concurrently or repeated after restart with the same request ID
- **THEN** it is sent at most once and the duplicate observes the durable operation without replacing the active admission

#### Scenario: Late completion
- **WHEN** an admitted label waits beyond the transport deadline before its owner save completes
- **THEN** the operation first records uncertainty and later records the durable completion without re-admission or a new command

#### Scenario: Publication failure
- **WHEN** the atomic save commits and publication fails before the core restarts
- **THEN** recovery retains the changed label and completed operation, publishes pending state/outcome through the existing duplicate-safe outbox rules, and sends no label command again

### Requirement: Tracked atomic operator notice override
The runtime SHALL admit `notice-clear` only through authenticated operator dispatch. It SHALL acknowledge the selected current notice for every configured consumer through the state owner and atomically commit that save with matching tracker completion, history, outcome and operation projection. Unknown sessions SHALL be `not-found`; changed session revision or notice selection SHALL be `revision-conflict`, checked again at save time. A null selection for a session with no notice SHALL complete without changing the session. The existing consumer self-acknowledgment SHALL remain unchanged. Diagnostics SHALL retain caller attribution and existing request/trace continuity. No command SHALL automatically retry or replay.

#### Scenario: Atomic completion and passive consumers
- **WHEN** the operator clears the current notice
- **THEN** all configured acknowledgments and observed metadata completion commit together, and Nanoleaf and Pixoo records reflect the acknowledged session

#### Scenario: Save-time conflict or failed projection
- **WHEN** the record changes before save or a participating completion projection fails
- **THEN** the acknowledgment and completion do not commit; the shared refusal identifies the failed action

#### Scenario: Authorization and no-op boundaries
- **WHEN** a non-operator asks, the session is unknown, or a known session has no notice
- **THEN** the non-operator is `forbidden`, the unknown session is `not-found`, and a correctly guarded null selection changes no session state

#### Scenario: Restart and duplicate
- **WHEN** an acknowledged action's request is repeated or the runtime restarts
- **THEN** stored acknowledgments and completion remain, and the command is never resent

### Requirement: Bounded queried content reads
The existing authenticated content route SHALL pass query values to API 1.3 modules, allowing at most 16 distinct keys of at most 64 characters and values of at most 512 characters. Older modules SHALL continue to reject queries. The module SHALL validate its own closed query set. Expected content refusals SHALL preserve only a valid shared error code with fixed gateway detail; invalid or secret-bearing replies SHALL remain `internal`. The supplied abort signal SHALL end when the read finishes or exceeds the existing contribution deadline. Existing content MIME, response-size, Origin, running-module and secret-exclusion checks SHALL remain in force.

#### Scenario: Bounded paging parameters and safe refusals
- **WHEN** a reader requests a modern content reference with valid parameters, repeated or excessive query keys, or a query on a legacy module
- **THEN** valid parameters reach the running owner and the other inputs are refused before calling it; a returned domain error does not fail the module or expose its supplied detail

### Requirement: Trusted frontend serving and browser build
The runtime SHALL compile explicitly declared browser frontend entries from the fixed shipped modules into the shared dashboard without importing Node-side module registrations, storage or device transports. The authenticated catalog SHALL identify each declared page's presentation. Component-page URLs SHALL lead to the canonical same-origin shell page without running a renderer or command. Trusted editor HTML and finite declared assets SHALL require read authority and retain Origin, running-module, deadline, bounded response, secret exclusion, no-store and nosniff protections. Executable assets SHALL be resolved by declaration identity, never a client-selected filesystem path. User content SHALL remain on the non-executable content route.

A trusted editor's policy SHALL allow its reviewed same-origin scripts, styles and authenticated reads, and framing by the shell. It SHALL refuse external scripts, eval, inline script handlers, forms, base URLs and nested frames. Its frame SHALL be treated as trusted application code. Passive page and shell framing protections SHALL remain distinct. Unknown assets SHALL be `not-found`, unavailable modules `unavailable`, and invalid or secret-bearing asset responses `internal`, using fixed shared error text. Reads SHALL cause no device or library mutation.

#### Scenario: A trusted editor loads its declared bundle
- **WHEN** an authenticated reader opens a declared trusted editor and its declared assets
- **THEN** the bundle can run within the shell under its declared policy, while a passive page still cannot run scripts and an undeclared executable reference is refused

#### Scenario: Browser build excludes server code
- **WHEN** the shipped frontend entries are bundled for the browser
- **THEN** no Node module registration, database or device transport implementation is included, and a negative control that imports a Node-side entry fails the browser check

#### Scenario: Existing command authority remains decisive
- **WHEN** a read-only or ended session attempts an edit from a trusted page
- **THEN** the authenticated command boundary refuses it before effects; executable page access grants no control authority

### Requirement: Authenticated upload dispatch
The runtime SHALL accept a bounded binary upload only for a running module with a declared upload contribution, control authority and existing unsafe-request protections. Its closed query SHALL contain family, target, requestId and name. It SHALL recheck authority before dispatch, preserve the JSON command limit, and send the prepared command once through the existing core dispatcher. It SHALL preserve the dispatcher reply even if temporary-input cleanup fails, invoke the preparation finish callback, and never retry an uncertain command.

#### Scenario: Upload admission and command outcome
- **WHEN** an authorized upload is prepared, or a read-only, invalid or oversized upload is attempted
- **THEN** only the admitted upload reaches the existing tracked command path, refused uploads cause no import, and acceptance remains distinct from the owner's terminal outcome

### Requirement: Core event automation

The core SHALL own fresh event rules, interrupt sets, quiet hours and budgets in its private database, retaining the legacy rule and settings shapes without transferring legacy data. Rules SHALL evaluate only new live attention-raised, attention-cleared, turn-ended and session-ended occurrences. Sync, restart, stored outbox republication, duplicate occurrences, the restart's work marking and the one-time session reset SHALL start no moment. Arbitration SHALL retain no-flourishes, quiet hours, per-agent/task and global budgets, device spacing, the Work interrupt set, mode and alert precedence; the active alert SHALL be any session whose status needs the owner. Each matching enabled rule SHALL hand at most one moment per target to the tracked dispatcher, with a shared runtime-clock start instant and no retry. Acceptance SHALL remain distinct from terminal completion, failure or uncertainty; the Automation log SHALL link to the current tracked operation and SHALL NOT infer readership or physical success.

#### Scenario: A matching live occurrence
- **WHEN** a new live occurrence matches an enabled rule and policy permits its target
- **THEN** one tracked moment is dispatched for that rule and target and its acceptance and eventual outcome are separately inspectable

#### Scenario: Restart, sync and duplicate delivery
- **WHEN** the core restarts, synchronizes or republishes an older occurrence, or receives another copy of a live occurrence
- **THEN** no second moment starts, including when a rule was created after the original occurrence

#### Scenario: A policy blocks a moment
- **WHEN** quiet hours, a budget, device spacing, Quiet mode or an active alert forbids the moment
- **THEN** the log records the policy reason and no moment command is sent

#### Scenario: The cutover reset
- **WHEN** the core first starts on a store holding old session data and pending session publications, with rules enabled for every agent occurrence
- **THEN** no occurrence is published, no rule is evaluated and no moment is dispatched

### Requirement: Automation controls

The dashboard SHALL provide one Automation page for event rules, weekly routines, interrupt set, budgets, quiet hours, art policy and logs through the authenticated gateway. Read calls SHALL require read scope; mutations SHALL require control scope and bunny-request:1. Rules created without explicit owner enabling SHALL remain disabled. Weekly routines SHALL use the Hub-owned scheduling path and operating limits in bunny-power-schedules; event rules SHALL retain their existing behavior. The browser and generic event-rule paths SHALL make no model call. Optional art generation SHALL use only the Art owner's existing automatic admission and spending protections. No device-specific browser scheduler or personal-content publication SHALL be introduced.

#### Scenario: Owner creates a rule
- **WHEN** the owner creates and enables a valid event rule through the authenticated page
- **THEN** its targets and shape are checked before storage and the core can evaluate it independently of the page

#### Scenario: A pending write loses authority
- **WHEN** an Automation mutation lacks control scope or bunny-request:1, or its original credential is revoked or rotated while its body is being read
- **THEN** the gateway returns the shared refusal code without changing rules or settings, records the refusal without request data, and leaves the core running

#### Scenario: Rule and log controls
- **WHEN** the owner reads or edits rules, the interrupt set or settings and inspects the Automation log
- **THEN** bounded authenticated routes preserve the existing shapes under automation/2.0, rules remain disabled unless explicitly enabled, and log entries identify admission separately from any tracked terminal outcome

### Requirement: Narrow BB-8 transport principal
The runtime SHALL grant a configured BB-8 helper credential only respond, serve, publish and subscribe on its internal command, link/result/outcome and core acknowledgment keys. Its source SHALL be bound to the configured Windows helper and ordinary read/control/ingest/browser grants SHALL remain unchanged. The helper SHALL have no public command request, session-content subscription or core-fact publication authority. Grants SHALL be checked on every call and revoked streams SHALL end.

#### Scenario: Helper and ordinary callers
- **WHEN** the selected helper serves its receipts and an ordinary reader or browser attempts to respond or serve, and the helper attempts a public request or session subscription
- **THEN** only the allowed helper operations succeed; all others are forbidden

### Requirement: BB-8 excluded from MCP execution
Generic MCP execution SHALL refuse BB-8 command families, including internal families, before dispatch. Saved-command resend SHALL not bypass this restriction.

#### Scenario: MCP LED request
- **WHEN** a control credential invokes generic MCP execution for BB-8 LED or an internal helper command
- **THEN** it receives a registered unsupported refusal and no BB-8 command is dispatched

### Requirement: Dormant modules are excluded from active composition
The build SHALL exclude packages explicitly marked hibernated from runtime and browser registrations. Normal verification SHALL exclude their module scenarios and feature-specific checks while retaining checks for active modules and required storage metadata.

#### Scenario: Build with a retained dormant package
- **WHEN** a package declares hibernation
- **THEN** its registration and frontend are absent from generated active lists and its feature tests are not scheduled

### Requirement: Tracked browser speech boundary
The runtime SHALL authorize the selected browser speech endpoint narrowly and invalidate its reservation on connection loss. Companion speech effects SHALL use the existing core tracked dispatcher and the companions module's durable outcome owner. Commands, receipts, errors, expiry and traces SHALL use profile 2.0 and ADR 0012. Ordinary browser action routes SHALL refuse internal speech dispatch and endpoint transport commands. Playback status SHALL remain distinct from succeeded, failed or uncertain command outcomes.

#### Scenario: Unprivileged speech attempt
- **WHEN** a read-only client or ordinary action route attempts to impersonate an endpoint or issue an internal speech command
- **THEN** the runtime refuses the request before any speech effect

#### Scenario: Lost output receipt
- **WHEN** a speech command was handed to the endpoint but no definitive receipt arrives before its deadline
- **THEN** the tracked operation becomes uncertain and neither the core nor the module retries playback

#### Scenario: Durable receipt and restart
- **WHEN** the companions owner commits a speech outcome but publication is interrupted
- **THEN** its existing outbox can republish the outcome after restart without resending the command or restoring browser availability

### Requirement: Producer identity admission

For a lifecycle observation through the configured private HTTPS ingress from a
helper-derived `bunny/parts/hub-<digest>` producer source, the runtime SHALL compare
that source with the existing
credential derivation from the observation's provider, client, hostId and
sourceId. A mismatch SHALL be refused with `forbidden` before bus publication.
The session identifier SHALL NOT participate in credential identity. Header and
envelope source binding, module-source contracts and ordinary scope checks
SHALL remain unchanged. Released loopback producers SHALL retain their complete
configuration-derived credential identity, including ignored extension members.
The private-entry check SHALL run after ordinary SDK validation and scope checks
and before bus publication. Refusal SHALL retain the existing edge diagnostic
code, authenticated source and route without credentials or private payloads.
Server refusal records SHALL NOT claim message-trace correlation; the publisher
SHALL retain its own prepared-message trace in its returned error. Accepted core
intake SHALL retain its existing message-trace correlation.

#### Scenario: Payload impersonation
- **WHEN** a private-ingress producer token names its own source but puts another host, provider, client or sourceId in its lifecycle identity
- **THEN** the gateway refuses with `forbidden` before the core sees the observation, and the same credential still publishes its own feed

#### Scenario: Four source identities
- **WHEN** two hosts each publish normalizer-produced Codex and Claude observations through the private HTTPS ingress with the same session identifier
- **THEN** all four records remain independent, exact duplicates change no state and a revoked token cannot update any feed

#### Scenario: Released local configuration extensions
- **WHEN** a granted local producer includes an ignored source configuration member accepted by the released normalizer and setup
- **THEN** its complete source-derived credential remains valid and its observation reaches the same core without inheriting private remote qualification

#### Scenario: Refusal correlation boundary
- **WHEN** private-entry identity admission refuses an authenticated publication
- **THEN** the server records forbidden with its authenticated source and publish route without claiming a message trace, the publisher error retains its prepared trace ID, and a subsequent accepted observation retains the core's normal trace

### Requirement: Log floors

The log SHALL keep INFO and above by default. The configuration file's optional `diagnostics` section, `{"level"?: "debug"|"info"|"warn"|"error", "modules"?: {<module name>: <level>}}`, SHALL set the floors: `level` SHALL be the floor of the runtime's own records and of every module without an entry of its own, taking precedence over `--log-level`, which SHALL remain the process's default; a module's entry SHALL raise or lower the floor of that module's records only. A record below its floor SHALL not be written and SHALL not be counted as dropped. The floors SHALL filter log records only: every log sink the runtime writes to, the journal and any export, SHALL see the same floor, spans SHALL be recorded whatever the floor, and the runtime's own records about a module SHALL follow `level`. The section SHALL be refused with `config-invalid` for a member other than `level` and `modules`, a level outside the four, a name that is not a module name or more than 32 module entries, before any state effect, and for a module this runtime does not host, at startup before any module starts; no refusal SHALL quote a value. A floor SHALL change no result, outcome, retry, queue or permission, and lowering a floor SHALL affect only the records written after the runtime reads the file.

#### Scenario: INFO and above by default
- **WHEN** two modules each write a DEBUG, an INFO and a WARN record and the file has no diagnostics section
- **THEN** each module's INFO and WARN records are written and neither DEBUG record is, and the writer counts no dropped record

#### Scenario: DEBUG for one module
- **WHEN** the section gives one module `debug` and the other module nothing
- **THEN** the first module's DEBUG, INFO and WARN records are written, the second module's INFO and WARN records only, and no DEBUG record of the runtime's own scope

#### Scenario: A raised floor with one module below it
- **WHEN** the section sets `level` to `warn` and gives one module `debug`, and the process was started with `--log-level info`
- **THEN** the runtime's INFO records, `runtime.module.started` and `runtime.stopped` among them, are not written, the other module writes WARN only, the named module writes DEBUG, INFO and WARN, and health is `ok`

#### Scenario: The file's level over the command line
- **WHEN** the process was started with `--log-level warn` and the section sets `level` to `debug`
- **THEN** a module's DEBUG records are written

### Requirement: Collector export

The configuration file's `diagnostics` section MAY name an export, `"export": {"collector": <origin>}` (Hub #813). The origin SHALL be an exact owned Collector origin, `http://127.0.0.1:<port>`, `http://[::1]:<port>` or `http://host.docker.internal:<port>`, with an explicit port and no path, query or user information; any other value, a member beside `collector`, or an `export` that is not an object SHALL refuse the file with `config-invalid` before any state effect, without quoting the value. With an export, each record the writer lets through SHALL go to the journal first and then to the observability host adapter's bounded OTLP log queue, without being attached to the active span its trace names, and each span the adapter records SHALL go to the same Collector after the local span sink, so each signal has one ingestion path, the log floors apply once and a span keeps the attributes its owner gave it; the adapter's own severity filter SHALL be set below every level. The export SHALL never be acknowledged to the work that wrote the record: a Collector that refuses, stalls or is absent SHALL change no result, reply, retry or health, and the queue SHALL drop what the Collector does not take within the contract's bound and count it. While the export's drops and failures grow, the runtime SHALL write one `telemetry.dropped` record at WARN under `bunny.runtime` with the totals so far, at most once a minute; the summary itself is exported, so an outage keeps one summary a minute until the Collector takes records again. `runtime.stopped` SHALL carry the complete totals after the adapter's final flush, as the journal's last word; the export ends before it. Without the member nothing SHALL leave the process, and the journal SHALL never be scraped into the same backend.

#### Scenario: An owned origin and the rest
- **WHEN** the section names `http://127.0.0.1:4318`, `http://[::1]:4318` or `http://host.docker.internal:4318`, and then `https://127.0.0.1:4318`, `http://127.0.0.1:4318/v1/logs`, `http://localhost:4318`, `http://collector:4318`, a LAN address, an origin with user information, an `export` with another member or one without `collector`
- **THEN** the first three are accepted and each of the rest refuses the file with `config-invalid`

#### Scenario: Every record and span once, with its trace
- **WHEN** a module's request to another module is accepted while a loopback Collector accepts every request
- **THEN** every record the journal holds but its last, `runtime.stopped`, reaches the Collector once, in the journal's order and with the same trace identity, the request's four spans reach it with the attributes their owners gave them and a module's traced record arrives as itself, each exported record names its profile, and `runtime.stopped` counts nothing lost

#### Scenario: A Collector that refuses, stalls or is absent
- **WHEN** the Collector answers 500, then holds every request open, and a second runtime names a loopback port nothing listens on
- **THEN** each request is still accepted and health stays `ok`, the first summary minute writes one `telemetry.dropped` record with the failures so far, a minute without growth once the Collector accepts again writes none, stop completes within five seconds with `runtime.stopped` carrying the totals as the last record, the summary timer is cancelled, and the refused connections are counted in `runtime.stopped`

#### Scenario: No export section
- **WHEN** the file has no `export` member and a Collector listens on loopback
- **THEN** no request reaches it

### Requirement: Qualified explicit read receipts commit against the displayed target

The runtime SHALL explicitly adopt lifecycle/2.1 for a qualified authenticated producer. It SHALL require full identity, generation, known lifecycle turn, exact finished notice and eligible root activity to match inside its serialized owner operation. An owned-UI view revision SHALL match the exact session record used to bind the displayed target. Qualified producers SHALL include the Claude Code read plugin on its `terminal` and `desktop` surfaces at any Claude Code version, enrolled under the persisted feed `claude-terminal-read-2.1.292` and its unchanged receipt source ([Hub #2122](https://github.com/jimmie-potts/agent-device-hub/issues/2122)), and the protocol-qualified Codex Desktop observer for the unchanged `codex/local` identity. The Claude plugin and helper SHALL refuse the `vscode` and `mobile` surfaces with no read action and SHALL require no Claude Code version; a version passed for information SHALL NOT be compared. Unqualified clients SHALL produce no positive read. A provider-client receipt SHALL carry the observed native revision and the matching accepted revision, with duplicate protection for the same accepted action.

Receipt evidence SHALL commit with the session revision, history and outbox. It SHALL NOT create a session, acknowledge a consumer, clear attention or count as work evidence. Subsequent transitions SHALL retain the receipt only for its eligible generation, turn and notice. An admitted native read update SHALL replace the receipt evidence. A removed session SHALL retain no active receipt.

#### Scenario: Matching explicit action
- **WHEN** a qualified Claude receipt matches the completed target and displayed revision
- **THEN** the core publishes read state with its receipt provenance at a new revision
- **AND** the work claim, attention and consumer acknowledgments remain unchanged

#### Scenario: Desktop surface and unpinned version
- **WHEN** a Claude Code session on the `desktop` surface, at a version other than 2.1.292 or with no version reported, completes a reply and the user opens `/bunny-read` and presses **I read this reply**
- **THEN** the helper binds and commits the same receipt under the unchanged feed and source as a terminal press, and opening or rendering the panel sends no read

#### Scenario: Unchecked Claude surface
- **WHEN** `/bunny-read` runs or renders on the `vscode` or `mobile` surface, or the helper receives either surface
- **THEN** the panel says read receipts are unavailable, no read action is offered and the helper refuses the input with the invalid-request code

#### Scenario: Matching provider-client action
- **WHEN** a qualified Codex receipt carries an accepted native action and matches its frozen owner generation, completed turn and notice
- **THEN** the core commits and publishes that target's read provenance through the existing transaction and outbox
- **AND** the session remains `codex/local` with no added title or archive evidence

#### Scenario: Late or repeated action
- **WHEN** an older pane is clicked after any intervening session revision, including a new turn or unread observation, or the same receipt arrives again
- **THEN** it makes no new read transition and cannot clear a newer notice

#### Scenario: Obsolete provider target
- **WHEN** a Codex action arrives after its generation, turn or finished notice changed, or its accepted-action message is replayed after restart
- **THEN** it makes no new read transition and cannot clear a newer notice

#### Scenario: Failed commit and restart
- **WHEN** a receipt commit fails
- **THEN** neither the active record nor its publication changes
- **WHEN** a committed receipt is followed by a runtime restart
- **THEN** its matching read evidence survives the restart and the outbox republishes without another user action

#### Scenario: Missing qualification
- **WHEN** an ordinary lifecycle credential, mismatched feed, unsupported client or invalid receipt reaches intake
- **THEN** the runtime refuses it under the existing shared error and diagnostic conventions without changing session state

#### Scenario: Existing enrollment after a compatible Codex update
- **WHEN** the enrolled Codex producer observes the same qualified native action after an application update
- **THEN** the existing credential and full feed identity still qualify the receipt without re-enrollment
- **AND** all generation, turn, notice, replay and source checks still apply

### Requirement: Core forwarding of art commands

A core part SHALL answer `bunny.cmd.art-dispatch.art`. It SHALL refuse any source other than `bunny/modules/art` with `forbidden`, refuse an invalid or expired command with its validator's error, and forward a valid one through the tracked dispatcher as `art-stage` or `art-ambient-set` to the named target, with `requestedBy` the command's source and the dispatch's request ID. It SHALL never forward `moment-play`, so the art module cannot start a takeover. A module SHALL learn a stage's result by following the `operation` record for its request ID.

#### Scenario: Forwarded once and tracked
- **WHEN** the art module dispatches a stage, and another module sends the same dispatch
- **THEN** the first is one tracked operation requested by the art module and delivered once from `bunny/core`, and the second is `forbidden` with no operation and no delivery

#### Scenario: A lost answer
- **WHEN** a display's handler fails after it took a stage, and the art module repeats the dispatch
- **THEN** each answer is `uncertain-result`, the operation is uncertain, and the stage is delivered once

#### Scenario: A lapsed copy through the tracker
- **WHEN** a display refuses a moment because its copy lapsed
- **THEN** the operation is `rejected` with reply `not-found`, failed with evidence `none`, and is not `expired`

#### Scenario: A cancel admits no work
- **WHEN** a dashboard session cancels a job through `art-request`, including an automatic one, and a control credential sends the same cancel
- **THEN** the session's reaches the art owner, admits no new job and causes no display command, and the credential's is `forbidden` with no operation

#### Scenario: A module follows its stage
- **WHEN** the art module syncs `operation`, dispatches a stage, and the display reports its outcome
- **THEN** the record for the request ID moves from `accepted` with no result to `succeeded`, with no payload

### Requirement: Gateway refusal of core-only art commands

The gateway SHALL refuse `art-auto`, `art-dispatch`, `art-stage` and `art-ambient-set` from any client with `forbidden` before any dispatch. A client's `art-request` SHALL reach the tracker, which admits only a dashboard session's. A client's `moment-play` SHALL be built as version 2.0, which refuses `art`.

#### Scenario: A client asks directly
- **WHEN** a control credential and a dashboard session send each core-only art family, and each sends `art-request`
- **THEN** every core-only family is `forbidden`, the credential's `art-request` is `forbidden`, the session's is accepted, and only that one reaches a responder

### Requirement: Narrow music producer principal

A host music-producer credential SHALL have a fixed producer source, no ordinary scopes and only the capture endpoint families it needs. Read, control, ingest and browser authority SHALL NOT imply music-producer authority. Endpoint closure SHALL notify the capture owner and retire capture authority. Reconnection SHALL restore no capture endpoint or session.

#### Scenario: Producer cannot control devices
- **WHEN** the producer attempts a device command, unrelated publication or general state read
- **THEN** the gateway refuses it without dispatching the call

#### Scenario: Lost endpoint
- **WHEN** the producer endpoint or its authenticated connection closes
- **THEN** the gateway notifies the capture owner, queued endpoint requests retire and the producer cancels local capture

### Requirement: Capture state is a core responsibility

The runtime SHALL publish and sync one authoritative current music-capture record through its core, using `/2.2` while accepting supported `/2.0` and `/2.1` inputs. It SHALL apply existing durable operator admission, command outcome, history and safe-error rules. Configured microphone capability SHALL describe selection support only. The core SHALL bind a microphone start to the advertised alias, endpoint and generation, and refuse another input's features. Capture state SHALL NOT change device modes, send speaker commands or establish light participation.

#### Scenario: Explicit capture without lights
- **WHEN** an admitted operator starts a supported Music or configured microphone input
- **THEN** the core records the selected input before dispatch, reports the resulting capture lifecycle and leaves every device's mode and presentation unchanged

#### Scenario: Another input's frame
- **WHEN** a feature names the current generation but another input or microphone alias
- **THEN** it cannot make the session active or refresh its validity

#### Scenario: Changed capability
- **WHEN** a producer attempts to replace the configured microphone on an existing endpoint
- **THEN** the core refuses the replacement without refreshing its clock qualification; a changed selection requires an explicit new producer invocation

#### Scenario: Old durable state and restart
- **WHEN** the upgraded runtime reads a prior Music-only state or restarts after microphone capture
- **THEN** it can serve its single current record, retires old endpoint capability and unfinished authority truthfully, and sends no prior start again

#### Scenario: Configured microphone in shared controls
- **WHEN** the shared controls receive a supported state record with a configured microphone alias
- **THEN** they offer that alias for explicit selection without claiming device presence or permission; Start names the selection and an unavailable or refused input is reported honestly

### Requirement: ONN hibernation governs active availability

The system SHALL keep ONN dormant until a new owner decision and restored verification. Hibernation SHALL override the active ONN behavior described by this capability. It SHALL expose no ONN controls, observations, title-history pages, MCP tools or runtime registration. Dedicated ONN default checks SHALL be dormant. Retained source, private history, stored-command privacy and backup/upgrade compatibility SHALL remain intact without data migration or deletion. Shared dashboard authentication, keyboard and reconnect checks SHALL remain active.

#### Scenario: Start and browse after hibernation
- **WHEN** a hibernated release starts or a client opens a saved ONN page
- **THEN** no ONN writer starts or command is replayed, no ONN page/control is advertised, and the shared shell handles the unavailable route

#### Scenario: Preserve historical state
- **WHEN** an upgrade encounters retained ONN stores or historical omitted-text commands
- **THEN** those files and private identities remain preserved, without reactivating ONN or exposing text

### Requirement: One owner-controlled daily art policy
The runtime SHALL keep one private, revision-checked art policy under its existing automation owner. The policy SHALL select configured surfaces, host-local waking hours, six, seven or eight appearance opportunities, ambient updates, generation, weather use and explicit permission to cover status. New policy SHALL be disabled until explicitly enabled, with generation off until explicitly selected. Existing event rules, routines, quiet hours and budget settings SHALL retain their shapes and behavior; writing them SHALL NOT reset art settings. Art scheduling SHALL work without an open browser.

#### Scenario: Owner saves and enables a policy
- **WHEN** an authenticated control user saves a valid waking interval and seven appearances, then enables the policy
- **THEN** the saved revision survives restart, configured targets read back, and future opportunities are planned independently of the browser
- **AND** a stale revision, read-only caller or authority revoked while the request body is read causes a typed refusal without a partial write

#### Scenario: A legacy settings client edits quiet hours
- **WHEN** a client writes the existing automation settings without any art policy fields
- **THEN** quiet hours change while the saved art policy and its enabled state remain intact

### Requirement: A varied waking-day rhythm without catch-up
The runtime SHALL plan bounded morning, daytime and evening appearance opportunities within the selected waking interval when space permits, with at least 45 elapsed minutes between appearances. One owning admission/planning rule SHALL require a new appearance's earliest start to be at least 45 minutes after the preceding claim's latest permitted start, startAtMs plus toleranceMs. This conservative bound SHALL persist across targets, restart and day boundaries without claiming an observed physical start. The final permit SHALL exclude its matching reservation's own bound when checking other claims. Choice and clock inputs SHALL be controllable in tests. Quiet hours, insufficient waking time and missed windows SHALL reduce delivered opportunities rather than compress spacing or create catch-up work. Restart, re-enabling, forward clock jumps and repeated local hours SHALL schedule only future unclaimed opportunities. Crossing midnight SHALL NOT reset spacing or allow a repeated claim. Policy edits and disable/re-enable SHALL retain already claimed counts for that waking day; a clock rollback SHALL NOT reopen an older admitted interval.

#### Scenario: An ordinary waking day
- **WHEN** a fixed clock and choice input exercise a waking interval that can fit the selected count
- **THEN** planned opportunities include early, middle and late parts of that interval, are not less than 45 minutes apart, and use only waking times outside quiet hours

#### Scenario: Short intervals and local-clock changes
- **WHEN** the interval cannot fit the count, daylight-saving time skips or repeats an hour, or a restart occurs after several opportunities
- **THEN** the runtime explains skipped opportunities and plans only eligible future ones, with no repeated slot or compressed spacing

#### Scenario: A late start cannot shorten the next gap
- **WHEN** A permits a start at 09:00 with 60 seconds of tolerance and B would otherwise start at 09:45
- **THEN** B's earliest permitted start is at least 09:46, preserving 45 minutes after A's latest permitted start
- **AND** restart retains this bound, A's own reserved targets do not block one another, and no physical-start observation is inferred

#### Scenario: Policy edits cannot refill the day
- **WHEN** some opportunities are already claimed and the owner changes waking hours/count or disables and re-enables the policy
- **THEN** only eligible future opportunities are replanned within the remaining allowance, and the original claims and cross-midnight spacing remain effective
- **AND** setting the clock back into an older admitted interval authorizes no replacement appearance

### Requirement: Durable claims precede art effects
The runtime SHALL durably identify each art opportunity, generation request and per-target attempt before sending it. One appearance SHALL count once across its surfaces, and uncertain or lost answers SHALL remain counted. A committed budget reservation SHALL bind its opportunity, immutable plan, policy revision, budget window and selected target attempts. Shared admission for ordinary flourishes and scheduled art SHALL include pending reservations, and only the matching reserved attempt may use one. Scheduled art SHALL honor shared global/device limits even when event priority permits status coverage; decorative appearances SHALL also honor noFlourishes. Per-agent/task limits SHALL retain their existing meaning without a fabricated scheduled-art identity. Final checks SHALL NOT charge the same appearance again or reject it solely because its own reservation filled the count or spacing allowance. Other claims and current restrictions SHALL still apply. The daily count, 45-minute spacing, existing moment budgets and provider dollar limits SHALL be independent protections. Concurrent triggers, duplicate occurrences, crashes and late outcomes SHALL NOT resend an automatic generation request or a presentation attempt. Storage failure before a claim SHALL cause no effect.

#### Scenario: A crash follows a durable claim
- **WHEN** the runtime claims an appearance and crashes before learning whether its first target accepted it
- **THEN** restart retains the reservation, sends no replacement and keeps the unresolved result distinct from success

#### Scenario: Concurrent triggers share a budget
- **WHEN** an hourly tick, a new weather observation and a scheduled appearance arrive together
- **THEN** bounded arbitration coalesces related work, reserves at most the allowed appearance and does not multiply the paid request or target attempt

#### Scenario: A reserved appearance uses the last budget unit
- **WHEN** an appearance reserves the last allowed unit and its preparations finish while other policy conditions remain valid
- **THEN** its matching per-target attempts pass the final budget check once without a second charge or rejection caused by their own count or spacing markers
- **AND** concurrent unrelated automation or art cannot use that reservation, exceed the shared limit or resend an already handed attempt

#### Scenario: Current restrictions revoke a reserved attempt
- **WHEN** the policy is disabled or its revision changes while a reserved target is preparing, even though its budget unit remains counted
- **THEN** that target's final permit refuses the unsent handoff, the reservation remains counted, and no replacement attempt borrows it

#### Scenario: Changed timing cannot reuse a plan identity
- **WHEN** late preparation completes and a caller tries to move the start or cutoff under the same admitted plan ID, including after restart
- **THEN** the shared presentation path reports duplicate-conflict before any new phase, and the scheduler neither resends that opportunity nor treats its receipt as permission for another one

### Requirement: Ambient reuse and generation have separate authority
Ambient updates SHALL be noninterrupting, at most hourly from the timer and additionally on eligible live weather changes. The runtime SHALL keep a bounded coalesced opportunity rather than an event backlog. Automatic generation SHALL NOT itself grant presentation permission. Generation-disabled, unavailable-provider, exhausted-budget or late-job conditions SHALL permit one bounded saved-art fallback, with no model call for reuse and no new presentation when no usable saved art exists. An ambient authorization SHALL be limited to its exact live opportunity, target, composition and one initial selection attempt, and SHALL be revoked on stop, expiry or policy change. That revocation SHALL NOT clear or revoke Art's existing maintenance of an already-issued accepted or uncertain intent; maintenance SHALL retain its exact composition and configured target without replaying the grant or treating a pending or refused replacement as issued.

#### Scenario: Generation finishes after the window
- **WHEN** a job is admitted but finishes after its scheduled appearance has selected a saved fallback or expired
- **THEN** its new catalog entry causes no late appearance or ambient selection for that opportunity

#### Scenario: Old weather occurrences return after restart
- **WHEN** a synced snapshot or replayed weather occurrence describes a previously observed change
- **THEN** it causes no catch-up ambient update, while fresh state can inform a later future opportunity

### Requirement: Fresh forecast evidence remains separate from decorative art
The runtime SHALL derive a factual rain notice only from an enabled, qualified, fresh weather record covering the selected future forecast hour within the next two hours. A notice SHALL distinguish likely rain from a chance and carry its forecast interval, provider forecast-update time, observation/stale times and source revision, using bounded typed values. The notice SHALL remain valid through the latest permitted start and each target's intended hold, with time checks at admission and before a delayed first write. The source's current-hour forecast SHALL NOT be described as an observed measurement. Each required factual presentation SHALL carry its deterministic label; unsupported targets SHALL skip. Missing, disabled, stale, unrelated or superseded evidence SHALL authorize no factual notice. Generated artwork SHALL remain decorative with factual provenance false.

#### Scenario: Fresh approaching rain
- **WHEN** an enabled weather owner publishes a fresh forecast with a chance of rain in the next two hours and an eligible appearance is selected
- **THEN** the notice names that forecast interval and chance, each admitted target receives the same source meaning, and generated image prompts contain no notice payload or private source facts

#### Scenario: Source is disabled or becomes stale
- **WHEN** schedule weather use is disabled, or its record becomes stale while a factual opportunity waits
- **THEN** disabled scheduling opens no source subscription or read, stale evidence is not dispatched as fact, and no invented rain or meeting substitutes for it

#### Scenario: Meeting presentation is deferred
- **WHEN** this release starts or an agent turn ends
- **THEN** no calendar reader, subscription or meeting control is composed and no meeting, milestone or successful-task claim is inferred

#### Scenario: A notice would expire during its hold
- **WHEN** staging or the device queue delays a factual appearance until its evidence cannot cover the latest start and full target duration
- **THEN** that target refuses the notice without silently dropping its factual label or showing expired facts
- **AND** another target with sufficient remaining validity keeps its independent result

### Requirement: Art results report the evidence actually held
The core SHALL publish a bounded art-schedule record through existing transaction/outbox and SDK sync/live paths, carrying policy, upcoming opportunity, suppression reason, current notice and separate generation, preparation, browser-selection and display operation references. The existing Automation workspace SHALL consume that record without polling or creating another catalog owner. A tracked dispatch SHALL NOT be presented as completion. A browser selection completion SHALL NOT establish decoding or visibility, and transport evidence SHALL NOT establish a physical observation. Failed, expired, uncertain, conflicting and unsupported results SHALL remain distinguishable without automatic resend.

#### Scenario: Only some surfaces complete
- **WHEN** the browser selection commits, one display reports transmission and another loses its reply
- **THEN** the workspace identifies those separate facts, shows uncertainty for the lost reply and claims neither all-surface delivery nor physical visibility

### Requirement: Atomic calibration and tuning responsibility

The core SHALL commit calibration responsibility, response changes, evidence and command outcomes through its existing transaction/history owner. Cancellation SHALL leave capture and committed settings unchanged. Stop SHALL remain independent. Conflicting revision/source bindings SHALL produce no partial application. Restart SHALL retain settings/evidence, retire qualification and settle pending measurement without replay.

#### Scenario: Apply conflict and storage refusal
- **WHEN** Apply has an obsolete revision/binding or its transaction cannot commit
- **THEN** it reports the existing refusal or failed/uncertain outcome, no partial settings become active, and existing storage recovery fences capture

#### Scenario: Cancel or Stop during measurement
- **WHEN** the operator cancels measurement or independently stops capture
- **THEN** cancellation leaves capture unchanged; Stop retires capture and qualification, and neither path can later accept the old candidate

#### Scenario: Restart and lost reply
- **WHEN** calibration is unfinished at restart or an Apply reply is lost
- **THEN** recovery exposes retained committed evidence truthfully and no request or measurement is automatically repeated

#### Scenario: Clock loss after Apply or candidate completion
- **WHEN** source, observed-wall or receipt elapsed time loses bounded coherence after Apply with no measurement running, or after a candidate completes
- **THEN** the core atomically retires application and candidate eligibility while preserving raw capture activity, preferences, evidence and already completed outcomes; later coherent input cannot revive qualification

#### Scenario: Refused clock-retirement transaction
- **WHEN** storage refuses the retirement caused by incoherent response clocks
- **THEN** the existing fault path disconnects capture, recovery exposes retained settings without active qualification, and no source work is replayed

### Requirement: Current art policy gates each surface independently of device mode
Before each scheduled browser, moment or initial ambient selection dispatch, the runtime SHALL recheck the current enabled policy, opportunity validity, quiet hours, its exact reservation under current budgets and spacing, and attention/owner protections. Configured target identity, current owner membership, availability, holds, capability, generation and successful preparation SHALL be checked through the existing presentation path. Each target SHALL have its own duration and result under a fixed common start and cutoff. Default appearances SHALL request 30 seconds on Tidbyt and 10 seconds on Pixoo, within current declared capabilities. Tidbyt appearances SHALL stay within the owner's 30-to-60-second range; a target unable to accept its selected duration SHALL be skipped rather than sent an unsupported request. A slow, missing or unsupported target SHALL NOT delay another or move the start. No schedule SHALL change a device mode or restore an old base snapshot.

#### Scenario: Policy changes during preparation
- **WHEN** quiet hours start, attention arrives, the owner disables the policy or the opportunity expires while preparation waits
- **THEN** the affected unsent presentation is refused with its reason even if preparation later succeeds
- **AND** ready permitted surfaces retain independent outcomes without a retry

#### Scenario: Mixed display capabilities
- **WHEN** one configured display can play exact art, another lacks art or required notice support, and the browser is enabled
- **THEN** only supported permitted dispatches occur, each uses its configured ID and allowed duration, and the unsupported target is explicitly skipped

#### Scenario: Each display receives its supported default duration
- **WHEN** both configured displays declare support for their default appearance and the opportunity is permitted
- **THEN** the Tidbyt request has durationMs 30000, the Pixoo request has durationMs 10000, and both retain the fixed common start with independent outcomes
- **AND** if either target cannot accept its selected duration, it is skipped without shortening Tidbyt below 30 seconds or delaying the other target

#### Scenario: Owner presentation takes precedence
- **WHEN** a device has attention, an owner pin, a paused item or a Now Playing takeover, or the owner is browsing a saved Gallery choice
- **THEN** art cannot displace the protected presentation and no mode command is sent to make it eligible
- **AND** an admitted device moment yields and returns through that device's current-base behavior

#### Scenario: The status base remains eligible without a mode write
- **WHEN** the configured Pixoo shows its status base with the player holding no item and its owner declares the exact-art request eligible
- **THEN** an otherwise permitted appearance may be requested without a mode write
- **AND** attention, an owner pin, uncertain writer state, a stale playback generation, a Now Playing takeover, or Work without permission to cover status still blocks replacement

### Requirement: The owner shows saved art on demand
The core SHALL answer `art-show/2.0` on `bunny.cmd.art-show.hub` only for a command the tracked dispatcher admitted, as it admits the Hub mode, from any caller with `control`; any other sender SHALL be refused with `forbidden`, and the gateway SHALL refuse a target other than `hub` with `not-found` before dispatch. The command SHALL name one saved artwork, one to three targets among the configured art displays and `browser`, and an optional `coversStatus`, default true. Before replying, the core SHALL look the artwork up in the art owner's current published record and, when it is not there, in the art owner's retained catalog, read once for that command, newest first, with a wait that ends before the command's reply deadline, until the artwork or the last page. It SHALL refuse an artwork in neither with `not-found`, a catalog that cannot be read within the bound or that returns a malformed or non-advancing page with `unavailable`, a target that is not a configured art display with `not-found`, a target whose artwork has no usable composition for its kind with `unsupported-capability`, and a show while another owner show is still preparing with `capacity`; a refused target SHALL be skipped while the others proceed, and when no target remains the command SHALL be refused with the first target's code and nothing sent. An accepted show SHALL run the existing art plan path with a common start 20 seconds after acceptance, the schedule's tolerance and preparation cutoff, `priorityClass` `event`, the request's `coversStatus`, 10 seconds on a Pixoo and 30 seconds on a Tidbyt, preparation through the existing art-stage forwarding, one `moment-play/2.1` with the exact composition per display and one browser present, each surface independently tracked under the show's trace. It SHALL start no generation and change no device mode. The show's own operation SHALL complete `succeeded` with `observed` once each surface was handed off or skipped and at least one was sent, and `failed` with the skipped surface's code when none was; it SHALL never be retried, and a restart before completion SHALL leave unfinished operations to their deadlines.

#### Scenario: A show reaches every surface
- **WHEN** the owner shows a saved artwork with Pixoo, Tidbyt and browser compositions on the configured Pixoo, the configured Tidbyt and `browser`
- **THEN** each display gets one preparation and one moment operation and the browser one present, each tracked separately
- **AND** the Pixoo moment carries the exact composition and 10000 ms, the Tidbyt moment 30000 ms, both at the common start 20 seconds after acceptance

#### Scenario: Retained art past the published record is shown
- **WHEN** the owner shows an artwork that the art owner retains but that is not among the published record's most recent artworks
- **THEN** the core reads it from the art owner's catalog and runs the same plan with that artwork's exact compositions
- **AND** an artwork in the published record is shown without reading the catalog

#### Scenario: An unreadable catalog sends nothing
- **WHEN** a show names an artwork outside the published record and the art owner's catalog refuses the read, returns a malformed page or does not answer before the read's bound
- **THEN** the show is refused with `unavailable` before the command's reply deadline, recorded as a refusal rather than an uncertain result, and no preparation, moment or present is sent

#### Scenario: Refusals send nothing
- **WHEN** a show names an artwork the art owner does not retain, names only a target without a composition, arrives while another show prepares, or reaches the core without dispatcher admission or from a caller without `control`
- **THEN** it is refused with `not-found`, `unsupported-capability`, `capacity` or `forbidden` and no preparation, moment or present is sent

#### Scenario: A display refusal fails that surface alone
- **WHEN** a display refuses the moment because a paused item or attention holds it, or a display is offline or held
- **THEN** that surface reports its own failure or `unavailable` and the other surfaces keep their independent outcomes

### Requirement: Owner shows bypass schedule policy without using it up
An owner show SHALL pass quiet hours, the global budget, device spacing, `noFlourishes` and the art schedule's enabled targets and browser setting, and SHALL still be refused for every unsent surface while attention is raised. Holds, availability, external control, pins, Now Playing and each device's admission SHALL still decide through the existing presentation path. A show SHALL claim no schedule opportunity, reserve no moment, and leave the schedule's daily claimed count, spacing watermark, latest attempt and next appearance unchanged. Each surface SHALL be appended to the automation log as an `art-show` attempt with origin `owner` and `priorityClass` `event`, naming its tracked request ID when one was sent or its refusal code when not, so Recent attempts lists it beside rule and routine attempts and no flourish budget or spacing counts it. The art input SHALL read the art owner's record for a show even while the schedule is disabled.

#### Scenario: A show inside quiet hours after the day's appearances
- **WHEN** the owner shows saved art during quiet hours after the schedule has claimed all of the day's appearances
- **THEN** the show runs and each surface is logged with origin `owner`
- **AND** the schedule's claimed count, spacing watermark, latest attempt and next appearance are what they were before, and its next appearance still runs as planned

#### Scenario: Attention holds a show
- **WHEN** attention is raised before a show's surfaces are sent
- **THEN** each unsent surface is refused and logged with its code, and nothing retries it

### Requirement: Owner shows are available to MCP and authenticated reads
The gateway SHALL contribute the control-scope MCP tool `core_art_show`, which sends the same `art-show` command with the same payload and answers with the dispatcher's refusal or `accepted`, the request ID and each surface's tracked request identities, derived as the core derives them; those operation records hold each surface's outcome. A read-scope `GET /api/v2/automation/art/targets` SHALL list each configured art display's routing ID and kind, without availability or device state.

#### Scenario: An agent shows art through MCP
- **WHEN** a control credential calls `core_art_show` for a saved artwork and two surfaces
- **THEN** the result names the show's request ID and each surface's preparation and moment or present request IDs, whose operation records hold the outcomes
- **AND** a reader credential cannot list or call the tool

### Requirement: Core history fact log

Each core history row SHALL name its origin, the installation that wrote it, and its place in that origin's order (#1740, owner decisions on #1729). The origin SHALL be a random UUID that the core store creates once, in the transaction that opens history, and keeps in the store; it SHALL need no configuration and SHALL never be derived from a host name, user name, address or path. A new row SHALL take the store's origin and the next sequence of that origin, counting from 1 with no gaps or repeats. A store written before this change SHALL gain the origin and both columns at its first open, with every existing row given the store's origin and a sequence in the order the rows were written, in one transaction that preserves all existing fact contents; a failure SHALL change nothing, and opening a migrated store again SHALL change nothing. A row without an origin, as a release before this change writes one, SHALL be given the store's origin and the next sequences at the next open. The core SHALL return, for an origin and a sequence N, that origin's rows after N in order, at most 500 a call; the reader SHALL keep its own cursor and the core SHALL store no reader position. An origin the store does not hold SHALL return nothing. Reading SHALL write nothing, publish nothing and trigger nothing. History's duplicate check SHALL look only at the store's own origin's rows. The message envelope and every message contract SHALL stay unchanged: the origin lives in the history row only.

On stores with historical replication metadata, the runtime SHALL preserve
existing history rows and metadata and stop writing replication metadata.

#### Scenario: A store written by the previous release
- **WHEN** a store whose history the release before this change wrote, with every kind of row, an operation step without a message ID and a gap in `seq`, opens
- **THEN** every row has the store's origin and the sequences 1 to n in `seq` order, original fact contents stay unchanged, and opening it again changes nothing

#### Scenario: The origin
- **WHEN** a core store opens, restarts, and a second store opens
- **THEN** the first store's origin is a version 4 UUID that names no host, user or path, the same after the restart and kept in one row, and the second store's origin differs

#### Scenario: Read after N
- **WHEN** a reader reads an origin after a sequence N with a limit, pages through with its own cursor, reads after its last sequence, and reads an unknown origin
- **THEN** it gets exactly that origin's rows after N in order, at most the limit, the whole log once, then nothing new, and nothing for the unknown origin, and no table changes and nothing is published

#### Scenario: Another origin's copy of a fact
- **WHEN** history holds another origin's row for an outcome's `(source, id)` and the same outcome arrives locally
- **THEN** the local check answers `new`, history keeps the local copy, and a resend of it is a duplicate that adds nothing

#### Scenario: Opening a store written by the settings reader release

- **WHEN** a store with retained settings replication metadata opens and writes a new history row
- **THEN** previous rows and metadata retain their values and the new row records only ordinary history
- **AND** a fresh store opens without the retired metadata columns

### Requirement: A test clock only in a disposable verification run

The runtime process SHALL take a test clock (a wall clock, a scheduler and a monotonic clock) only as a programmatic input to `runMain` or `runProcess`, which a disposable verification run's child SHALL pass when, and only when, its run is on virtual time (see "A disposable run on virtual time"), and SHALL run on that clock's wall clock and scheduler when it takes one. The runtime SHALL not use the test clock's monotonic clock itself: it is for the module options the run's child builds, such as the fixture core's, to which the child SHALL pass the same monotonic clock. No runtime argument or environment variable SHALL select a clock: the argument parser SHALL stay strict and refuse any clock argument with a usage error. The installed entry points, `src/main.ts` with `launch.ts` and the shipped module factories, and the container's `deploy/container/entrypoint.mjs`, SHALL construct and pass no clock, scheduler or monotonic clock. With a test clock, the process SHALL require `--simulate`, `--environment test`, `--edge`, an IPC channel and a state directory other than the default one. The verification supervisor's fork gives its child an IPC channel and the run's own state directory; the service manager and the container entry give the process no IPC channel. An IPC channel alone does not prove the supervisor, since Node also opens one for a process whose environment names an open descriptor, so the default state directory is refused too; an explicitly named state directory is not refused by that condition alone. Without any one of them it SHALL fail before any module starts or any port is bound, through its existing failure path: exit 1 and exactly one `runtime.failed` record, with `error.type` `RuntimeError`, `error.code` `invalid-state` and fixed text. Without a test clock the runtime SHALL keep the real clock and its default scheduler.

#### Scenario: No argument selects a clock
- **WHEN** the runtime is started with `--clock`, `--clock virtual`, `--test-clock`, `--scheduler` or `--monotonic`
- **THEN** the argument parser refuses each with a usage error, and the shipped entry point exits 2 with its usage line, no record and no ready line

#### Scenario: The installed entry points pass no clock
- **WHEN** the installed entry points' sources are checked
- **THEN** none of `src/main.ts`, `src/launch.ts`, `src/modules.ts` and `deploy/container/entrypoint.mjs` names a clock, a scheduler or a monotonic clock

#### Scenario: A test clock outside a disposable run
- **WHEN** a process is given a test clock with the production environment, without `--simulate`, without `--edge`, without an IPC channel, or with the default state directory, each alone
- **THEN** it exits 1 with exactly one record, `runtime.failed` with `invalid-state`, no module record, no `runtime.started` and no ready line, and nothing is created under the default state directory

#### Scenario: A test clock in a disposable run
- **WHEN** a process with an IPC channel is given a test clock that stands still, with `--simulate`, `--environment test` and `--edge`
- **THEN** it starts and serves, its `runtime.started` record carries the test clock's time, and a module timer on its scheduler does not fire before the process stops

#### Scenario: No clock given
- **WHEN** a process is given no test clock and a module sets a short timer on its scheduler
- **THEN** the timer fires in real time

### Requirement: A disposable run on virtual time

A disposable run of the fixture runtime SHALL run on virtual time when its run file names `clock: "virtual"`, which its seed SHALL write for the run of every catalog scenario, with no per-scenario choice; every other run, such as the `fixtures` and `mac-codex-local` runs, a module's own runs and the negative controls, and every run of the shipped runtime, SHALL stay on the real clock. In a run on virtual time the supervisor SHALL be the authority for the run's time: it SHALL start at the real time when the run starts, hold the run's simulated devices on a manual clock, start each runtime child at the run's current virtual time with that time as the child's own argument (never a runtime argument), and move time only when its loopback harness API asks. `GET /clock` SHALL answer the run's virtual time, when the next timer of its devices or its runtime is due, and whether work is still in flight; `POST /clock/advance` SHALL take only `ms`, a whole number of milliseconds from 0 to 3600000, refuse any other body with 400 and `invalid-request`, and answer as `GET /clock` once the advance is settled. A run on the real clock SHALL refuse both routes with 409 and `invalid-state`, and the runtime's gateway SHALL serve no clock route. An advance SHALL move time in the in-memory harness's steps, each step stopping at the earliest timer due in the devices or the runtime: the devices' clock first, then the child's, which SHALL wait for its modules' worker calls (at most 10 s of real time each), move its clock, give real work its turn and answer with its next due time, whether work is in flight and how many lines it has written to stderr. The supervisor SHALL answer only once its journal has read those lines. Advances, starts and restarts SHALL run one after another; a child that ends during an advance SHALL end it early, at the time reached. A restart's hold SHALL advance virtual time by the hold instead of waiting in real time. The child SHALL pass its clock to `runMain` as its test clock and the same clock's monotonic reading to the fixture core's options. The run adapter SHALL learn the run's clock from the harness API; on virtual time its `now` SHALL be the virtual time, its `wait` SHALL advance the run, and its parts SHALL run on a manual clock that moves with it and stamps their messages. A wait in which no timer is due in the run or the parts, after an advance that found nothing in flight and changed nothing the scenario can read, with no call waiting for an answer and no part reconnecting, MAY pass without a call to the run, provided the run gets that time before anything else reaches it. `POST /restart` SHALL take `holdMs` and `untilReleased`, `true` or `false`, and refuse any other field or value with 400 and `invalid-request`. With `untilReleased` the runtime SHALL stay stopped until `POST /release`, or at most 10 s of real time, before its hold begins, and the wait SHALL exist before the runtime stops. `POST /release` SHALL take an empty object, refuse a body with a field with 400 and `invalid-request`, answer 409 and `invalid-state` when no restart waits for a release, and otherwise end the wait. A run on the real clock SHALL refuse a restart with `untilReleased` `true`, and `POST /release`, with 409 and `invalid-state`, and restart nothing. On virtual time the run adapter SHALL run a hook against a stopped runtime by asking for a restart that waits for a release, running the hook once the runtime refuses connections, then releasing it; once the restart answers, its own clock SHALL follow the run's time. On virtual time the child SHALL give each registered module it builds over a link the run's wall clock, scheduler and monotonic clock as `run.remote`'s options, and the supervisor SHALL give its simulated devices the run's monotonic clock with `run.create`'s options; on the real clock neither SHALL be given, and a module or device without them SHALL keep the clocks it had before virtual time. On virtual time a capture's browser journey SHALL start with the page's clock at the run's time, and the run SHALL not move during the journey unless the capture moves it. On virtual time a restart's wait for the reader to come back SHALL advance the run while the reader's stream is away, until its bound has passed in the run's time; once the stream is back, the run's time SHALL stand still while the reader resyncs, and the wait SHALL fail only once the bound has passed in real time. A wait SHALL end only once a reader whose lost stream is back has synced every copy again, for a stream the scenario dropped on either clock and for any lost stream on virtual time, and SHALL fail after 15 s of real time with fixed text naming the copies that did not. During an ordinary wait on virtual time, the parts' clock SHALL stand still once the reader's stream has returned and its copies are resyncing. The wait SHALL finish advancing its requested interval after the copies resync. On virtual time a wait SHALL also end only once the reader accounts for what was published with a matching subscription on its current stream. Every occurrence and outcome SHALL be matched by source and ID. In each copy that has synced and has not stopped, the SDK copy's applied state, removal tombstone or snapshot revision SHALL account for the owner's latest state or removal of each entity. The verification fixture SHALL record stream eligibility at publication so that the first state refresh after reconnect includes live deliveries without requiring replay of the lost interval. Once the reader resyncs, the adapter SHALL refresh publication eligibility for the returned stream. A counted overflow SHALL NOT waive outstanding live publications. A later snapshot may account for lost state or removal. A missing occurrence or outcome SHALL remain outstanding until received or until the stream is lost. The delivery wait SHALL fail after 15 s of real time with fixed text naming every missing publication. On virtual time the adapter SHALL settle clock catch-up before starting a raw SDK call. A scenario whose raw SDK call depends on a simulation control SHALL await that control before making the call. A zero advance SHALL observe current work and due timers without moving either clock, waiting for held worker calls or firing virtual timers. If no child is live, the observation SHALL report only the simulated devices' current work and timers. If a live child cannot provide a fresh observation, the harness SHALL answer 503 with `unavailable`. At a virtual expectation's bound, including a bound of zero, the adapter SHALL settle any already owed time, advance by zero for fresh evidence of the run's own work, and refresh state before the bound check. It SHALL capture real work pending before the first bound check: an answer, a reconnect for a part the scenario has released, the reader's resync, a batch of eligible publications or the run's own work as reported by the child. Each captured completion SHALL justify at most one recheck. A completion SHALL include its own observable result, such as the returned reader's resync or publications linked to an action by its existing trace. The adapter SHALL finalize each named action's trace evidence at its answer refresh and preserve any trace already established for that action. An HTTP refusal before admission SHALL have no trace evidence. The adapter SHALL NOT infer that a request was admitted from an earlier refusal returned to a duplicate or from an ambiguous admission shared by competing calls. A later request with the same ID SHALL NOT change the completed action's evidence. Other publications SHALL NOT hold a completed read. Work started by a check and its logs SHALL NOT enter the pending set. The adapter SHALL hold virtual time at the bound. A single monotonic 15 s deadline SHALL include catch-up, zero advances, state refreshes, predicate evaluation and waits for work to change. With no recorded work left to justify a retry, the expectation SHALL fail with the check's own text. At the deadline it SHALL report what is still pending and preserve the last failed check's text when available. Timers that guard real I/O SHALL stay real: socket liveness, the lag watchdog, launcher probes and device and media I/O deadlines. A capture's `scenario-result.json` SHALL record `clock` as `virtual` or `real`, and every catalog scenario's capture SHALL record `virtual`. The control SHALL add no message, event, record or error shape to the bus: the supervisor and child exchange it on their existing IPC channel.

#### Scenario: A run on the real clock
- **WHEN** a run of the fixture runtime on the real clock, or a run of the shipped runtime, is asked for `GET /clock`, `POST /clock/advance`, `POST /release` or `POST /restart` with `untilReleased` `true`
- **THEN** each answers 409 with `invalid-state` in the shared error body, and the runtime's generation does not change

#### Scenario: The gateway serves no clock
- **WHEN** the runtime's gateway is asked for `/clock`, `/clock/advance` or the harness's clock paths, with GET or POST, in a run on either clock
- **THEN** each answers 404, while the same path on the harness of a run on virtual time answers 200

#### Scenario: Time moves only on an advance
- **WHEN** a run on virtual time is read twice without an advance, then advanced by two minutes, and a remote part's action then reaches the runtime
- **THEN** both reads name the same time, the advance answers that time plus two minutes, and the runtime's record of the action carries a time at least two minutes after the start, which the real clock has not reached

#### Scenario: A restart's hold on virtual time
- **WHEN** a run on virtual time restarts with a hold of four seconds
- **THEN** the run's virtual time is four seconds later, and the next runtime's `runtime.started` record carries at least that time

#### Scenario: A malformed advance
- **WHEN** an advance names a negative, fractional, too large or non-numeric `ms`, another field, or a body that is not an object
- **THEN** it is refused with 400 and `invalid-request`, and the run's time does not move

#### Scenario: The child's monotonic clock
- **WHEN** the verification child builds its clock for a run on virtual time
- **THEN** the fixture core's options and the test clock it gives `runMain` carry the same monotonic clock, which moves with the wall clock

#### Scenario: A converted capture
- **WHEN** any catalog scenario, each now converted to virtual time, runs as a capture step on a fresh run
- **THEN** every step passes, and its `scenario-result.json` records `clock` `virtual`

#### Scenario: A release with nothing to release
- **WHEN** a run on virtual time is asked for `POST /release` with no restart waiting, or with a body that has a field, or for `POST /restart` with `untilReleased` that is not `true` or `false`
- **THEN** the first answers 409 with `invalid-state`, and the others 400 with `invalid-request`

#### Scenario: A hook against a stopped runtime on virtual time
- **WHEN** the run adapter of a run on virtual time runs a hook against a stopped runtime with a four-second hold
- **THEN** the hook exits quietly, the runtime starts again as the next generation, and the run's time and the adapter's are four seconds later

#### Scenario: A remote module without the run's clocks
- **WHEN** Playback's remote module is built over a link without options, and its monotonic clock and its wall clock move apart
- **THEN** it judges freshness on `performance.now()`; given the run's clocks, it judges freshness on the run's monotonic clock instead

#### Scenario: MicroDuck's simulation on the real clock
- **WHEN** a run on the real clock creates MicroDuck's device without a monotonic clock and builds its remote module without options
- **THEN** the device stamps its sensor with `process.hrtime`, and the module judges that stamp fresh and polls on `setInterval`; on virtual time both follow the run's clock

#### Scenario: A reader held past the run's bound
- **WHEN** after a restart on virtual time the reader's re-registration is held until the run's time has passed the 15 s bound and stopped moving, then let through
- **THEN** the restart resolves with the reader resynced, rather than failing at the bound of the run's time

#### Scenario: A delivery still on its way
- **WHEN** on virtual time the run publishes events and a state while the reader's stream holds every frame until the wait's last refresh has answered, then lets them through
- **THEN** the wait ends only once the reader has heard them and its copy shows the state

#### Scenario: A delivery that never arrives
- **WHEN** on virtual time what the run published does not reach the open stream of the reader within 15 s of real time
- **THEN** the wait fails with fixed text that names each missing occurrence or outcome by type, source and ID, and each missing state or removal by copy, entity and revision

#### Scenario: An expectation past its bound with real work in flight
- **WHEN** on virtual time an expectation's bound passes in the run's time while a disconnected reader's reconnect, or an action's answer, is held, and is then let through without the run's time moving
- **THEN** the expectation passes once the work has ended, and the run's time has not moved past the bound

#### Scenario: An expectation past its bound with nothing in flight
- **WHEN** on virtual time the bound check fails without independently pending work, even if the check completed a request that wrote a log
- **THEN** the check runs once and the expectation fails with its text

#### Scenario: A restart's resync held after the stream is back
- **WHEN** after a restart on virtual time the reader's stream is back and its resync is held, then let through
- **THEN** the run's time does not move while the resync is held, the copies' sync deadlines do not pass, and the restart resolves with the reader resynced

### Requirement: Hourly history change warning

The core SHALL count committed history rows of kind `change` for each writer, family and designated neutral entity ID in each UTC hour of core intake time. Initial, gap and span-closing change rows SHALL count. Separate removals, occurrences, outcomes and operation rows, uncommitted rows and observations that insert no change row SHALL contribute zero. The core SHALL record one diagnostic at row 121 through the SDK, naming the writer, family, neutral entity ID, hour start, count and threshold. Diagnostic failure SHALL leave commit and publication behavior intact.

The counter SHALL hold the latest observed hour and its predecessor in memory. A backward step earlier than both buckets SHALL reset the window to the corrected hour. A discarded hour may warn again after 121 newly counted rows if revisited. Restart SHALL start fresh counts. The alarm SHALL preserve every history row and the fact log's order, with no storage change, scan or timer.

#### Scenario: A committed entity exceeds its threshold
- **WHEN** one entity commits its 121st change row in one UTC hour, including any gap or span-closing change rows
- **THEN** the core attempts one WARN diagnostic naming the entity and its count, and later rows in that retained hour produce no second warning for it
- **AND** a different writer, family or entity has an independent count, and so does the next UTC hour

#### Scenario: An attempted write rolls back or diagnostics fail
- **WHEN** a change row is rolled back or the diagnostic sink fails
- **THEN** the rollback contributes zero and the diagnostic failure leaves the committed rows and publication behavior intact

#### Scenario: The clock moves backward or the core restarts
- **WHEN** the clock revisits a retained hour, lands earlier than both buckets, or the core restarts
- **THEN** a retained hour keeps its counts and warning suppression, an older hour starts a fresh window, and a restart starts empty

### Requirement: Saved automation definitions in sync and history

The core SHALL serve current saved event rules, weekly routines, automation settings and interrupt kinds through SDK sync, including definitions already present in its store and seeded defaults. The existing owner write paths SHALL commit an effective edit and its definition fact together through the core transaction and outbox. Rule and routine deletion SHALL retain a removal at the same ID. Before staging a definition fact, the owner SHALL verify the route, type, subject and entity identity agree and SHALL refuse protected data in the outgoing route, subject or payload. An effective edit SHALL require both its pending outbox row and its retained history fact and metadata before committing. Failed writes SHALL leave the saved definition, evaluator, history and outbox unchanged. Repeated identical definitions, occurrence watermarks, budget use and automation log entries SHALL add no definition history.

#### Scenario: First sync on a populated store

- **WHEN** the core opens a store with rules, routines or legacy power windows, and edited settings
- **THEN** SDK sync serves the current owner values, including routines produced by the existing split
- **AND** the open and sync add no definition history

#### Scenario: Effective owner edits and refused saves

- **WHEN** an authorized owner creates, edits, enables, disables or deletes a rule or routine, or changes settings or interrupt kinds
- **THEN** history and sync reflect the committed definition edit or removal
- **WHEN** the transaction is refused
- **THEN** the previous definition is still current and governs evaluation, and there is no new fact or outbox message

#### Scenario: A queued definition becomes protected

- **GIVEN** a committed automation definition state or rule or routine removal awaits publication
- **WHEN** the live registry learns a protected value in the outgoing route, subject or payload before a later delivery
- **THEN** the outbox SHALL discard the message in its own settlement transaction, without delivering it or counting it as sent
- **AND** later admissible messages SHALL retain their order and identities, and the committed owner data and private history SHALL stay intact
- **AND** after a discarded removal, a fresh sync SHALL omit the deleted entity and the gateway SHALL refuse a cached value that contains the protected identity

#### Scenario: A public history read includes a newly protected definition

- **WHEN** the selected history rows include an automation definition carrying a value now protected by the live registry
- **THEN** HTTP and MCP SHALL refuse the read without exposing the value or changing retained history
- **AND** a filter that excludes the protected rows SHALL still serve its result

### Requirement: Retired settings peer configuration is refused

A startup input that supplies a core settings peer SHALL be refused before it
opens a store, starts a module or contacts the peer.

#### Scenario: A former peer configuration is present

- **WHEN** startup is given a configuration with `modules.core.peer`
- **THEN** startup returns `config-invalid` before those effects

### Requirement: Track prepared show commands through the Music lighting owner

The core SHALL accept an explicit operator start of a saved revision for one light and dispatch one tracked work request to that light's Nanoleaf module. It SHALL fence prepared transport controls by expected core revision and active generation. Prepared standalone playback SHALL use its runtime clock independently of Music capture and playback observations. Existing live Music requests SHALL retain their behavior.

#### Scenario: Concurrent and expired controls

- **WHEN** a transport request is stale, a duplicate request arrives, or queued work expires
- **THEN** no new device frame is authorized by that work and the established tracked outcome rules apply

#### Scenario: Standalone without a Music position

- **WHEN** a valid decorative show is started while Music capture and the Music.app position source are unavailable
- **THEN** it may run on the standalone runtime clock and its state does not imply synchronization to a recording

#### Scenario: Stop expires without effect

- **WHEN** the tracker proves the latest Stop expired before admission or records the device owner's expired outcome with no effect, and a fresh device record still reports that generation playing or paused
- **THEN** the core leaves the show in the reported transport state and retains the Stop's expiry. Losing an acknowledgment or outcome by itself leaves transport fenced.

### Requirement: Session claims, status and aging

Each stored session SHALL hold separately evidenced claims: work (`active`, `idle`, `interrupted` or `unknown`), attention, outcome (notices, per-consumer acknowledgments and read evidence) and relationships (working and unconfirmed children), each with its evidence time and confidence. The core SHALL compute the session's status from its claims with the contracts package's status function. The core SHALL own every time-driven change of meaning. Silence SHALL NOT change any claim (Hub #1947): a session SHALL keep the work state its evidence gave it until new evidence, a core restart, its end or its expiry after 24 hours without lifecycle evidence. Only a core restart SHALL make running work unconfirmed without explicit evidence saying so, with reason `restart`. Explicit lost or conflicting evidence SHALL change the affected claim and publish at once. Only qualifying evidence for the current turn, `turn-started`, `activity-observed` or `attention-resolved` on that turn, SHALL confirm work. A child SHALL count as working on its parent only while its own work claim is active and confirmed.

#### Scenario: A quiet question
- **WHEN** a session whose turn ended on a question is silent for ten minutes, and a session whose turn still runs under its question is too
- **THEN** both still need the owner, the core publishes neither, and the second's running work and attention stay confirmed

#### Scenario: Late evidence for another turn
- **WHEN** a restart left a session's work unconfirmed and a tool result arrives for an ended turn
- **THEN** work stays unconfirmed and nothing is published for it

#### Scenario: A working child
- **WHEN** a root is idle, one child's work is confirmed and a restart left another child's work unconfirmed
- **THEN** the root's status is `working` with detail `subagent`, and its children count one working and one unconfirmed

#### Scenario: Silent work
- **WHEN** a working session sends no evidence for an hour
- **THEN** its work stays active and confirmed, the core publishes nothing for it, and its record's evidence time shows when the hub last heard from it

### Requirement: Session transitions commit as one result

The core's session logic SHALL be one pure transition from the stored sessions, one input and the core's instant to a result: every changed session, including affected parents and descendants; every removal with its reason and retirement guards; the occurrences in order; and the next instant a session expires or a guard lapses. The store SHALL commit the whole result in one transaction or nothing, and SHALL NOT reconstruct a change's cause or derive occurrences by comparing states. A record's evidence time SHALL be part of its public meaning at a coarse resolution, one named constant of one minute (`SESSION_LIMITS.evidenceResolutionMs`, Hub #1947): a work observation that changes no other public member SHALL write the session row and publish nothing until its `lastEvidenceAtMs` is at least that resolution past the published record's, and SHALL then publish at a new revision, which history keeps as a confirmation of the session's open span with no row (see "Core history"). A busy session SHALL therefore publish for its evidence alone at most once per resolution, its published evidence time SHALL lag the hub's last evidence by less than the resolution, and a silent session SHALL publish nothing. Every change of public meaning, confirmation changes included, SHALL publish at a new revision that history keeps. Transport duplicates by `(source, id)`, semantic duplicates and collisions, ordering watermarks and retired-turn guards SHALL remain four distinct protections.

#### Scenario: Progress without a revision
- **WHEN** a working session receives eleven qualifying work observations for its current turn within a minute of its published evidence time, and one more a minute after it
- **THEN** the first confirmed change publishes once, the eleven publish nothing and add no history row, and the last publishes the new evidence time at a new revision, which confirms the session's history span and adds no row

#### Scenario: A runtime end with a subagent
- **WHEN** a runtime end arrives for a root with one child
- **THEN** one transaction removes both with reason `retired`, keeps their guards, and publishes `session.ended` before both removals

#### Scenario: A result that cannot commit
- **WHEN** a part's deriver throws while a transition's result commits
- **THEN** no session, removal, occurrence, history row or intake record changes

#### Scenario: A busy session's hour
- **WHEN** a working session sends qualifying work evidence every 1 s, 5 s, 30 s, 59 s, 61 s, 90 s or 5 minutes for an hour, and another is silent for an hour
- **THEN** the first publishes 60, 60, 60, 30, 59, 40 and 12 revisions, each confirming its history span with no history row, its published evidence time lags its last evidence by less than a minute, and the silent session publishes none

### Requirement: Root starts do not claim work

A `session-started` observation for a root the core does not hold SHALL create the session with idle work and no work turn, whatever turn it carries. For a root the core holds, it SHALL keep the work state and current turn. A child start SHALL keep its meaning as evidenced child work under its known parent. `turn-started` and qualifying activity SHALL remain work evidence. The rule SHALL apply in the core to every provider's root start, including observations from older hook releases.

#### Scenario: Launch, clear and resume
- **WHEN** a Claude root starts, starts again after `/clear` under a new ID, and starts after `/resume` with the command's prompt ID, each with no prompt submitted
- **THEN** each session's status is `quiet` with detail `idle`, its turn is unknown, and nothing reads it as working

#### Scenario: Compaction in a turn
- **WHEN** a session-start observation with another prompt ID arrives while a root's turn is active
- **THEN** the root keeps its active turn and confirmed work, and no turn or ordering becomes ambiguous

#### Scenario: A prompt after the start
- **WHEN** a quiet root receives `turn-started` and then a matching `turn-ended`
- **THEN** it is working and then finished with a notice for that turn

### Requirement: Session capacity

The core SHALL hold at most 128 sessions, roots and children from any source together. At the limit it SHALL refuse a new child. A new root SHALL displace one child subtree whose every member is finished and holds no attention, the subtree whose newest evidence is oldest first, ties to the lower identity key, through the ordinary retirement path; without one, the new root SHALL be refused. Roots SHALL never be displaced. A refusal SHALL change nothing, SHALL be recorded as `message.received` refused with `capacity`, and SHALL be silent to the reporting producer.

A session SHALL hold at most 128 notices and 256 ordering watermarks (Hub #2021), so a session can keep taking turns. When an observation would leave a session with more than 128 notices, the session logic SHALL retire superseded notices, oldest first, until the session holds 128. A notice is superseded when it no longer counts under `noticeCounts`, that is, when its turn and the session's turn are both known and differ. A notice that still counts, the current turn's, one without a known turn, or any while the session's own turn is unknown, SHALL never be retired, and the observation SHALL be refused with `capacity` when the notices that still count alone exceed 128. A session at 128 notices SHALL therefore refuse a turn end that would make its own turn ambiguous, such as a hook Stop for a prompt whose start the core never saw; its next known start and end SHALL apply as usual. Below the limit, no notice SHALL be retired. Only the observation transition SHALL retire notices; acknowledgments, the notice override, read receipts, titles, labels, expiry and the core's start SHALL retire none. A retired notice's turn end SHALL stay in history.

When an ordered observation would leave a session with more than 256 watermarks, the session logic SHALL drop the watermarks of attention dimensions whose item the session no longer holds, lowest sequence first, until it holds 256. For each epoch it drops a watermark in, it SHALL keep one floor, the highest sequence it dropped in that epoch, stored as a watermark under the reserved dimension `floor`, which no observation's dimension uses. An ordered observation whose sequence is at or below its epoch's floor, in a dimension without its own watermark, SHALL be `stale`. The watermarks of activity, read and unavailability dimensions, and of attention the session holds, SHALL never be dropped.

The bounds SHALL need no migration and no change at the core's start: a session that a release before them stored at 128 notices SHALL take its next turn end, retiring its oldest superseded notice. A floor SHALL be inert to a release before it.

#### Scenario: Roots from two sources at the limit
- **WHEN** the core holds 128 sessions from two sources, among them one finished child subtree, and two new roots and a new child arrive
- **THEN** the first root displaces the finished subtree, the second root and the child are refused with `capacity`, and no root is removed

#### Scenario: A session that ends more turns than the notice limit
- **WHEN** a Claude-shaped session and a native conversation each end 136 turns, each on its own known turn
- **THEN** every observation applies, each session holds the notices of its newest 128 turns, and the notice of the current turn stays unacknowledged and counts for every reader

#### Scenario: Superseded notices retire oldest first
- **WHEN** a session holds 128 notices, the dashboard acknowledges an earlier turn's notice that Nanoleaf and Pixoo acknowledged at the next turn, and the session then ends two more turns
- **THEN** the acknowledgment and the next turn start retire nothing, and each turn end retires the oldest superseded notice, whatever its acknowledgments

#### Scenario: A notice without a known turn among superseded ones
- **WHEN** a session on known turns holds an early notice without a known turn and then ends more than 128 known turns
- **THEN** the notice without a known turn is kept, because it still counts, and the oldest known-turn notices retire around it

#### Scenario: Only counting notices past the limit
- **WHEN** a root whose provider names no turn ends 129 turns, so every notice still counts
- **THEN** the first 128 apply and the 129th is refused with `capacity`, and no notice is retired

#### Scenario: A turn end that would make the turn ambiguous at the limit
- **WHEN** a hook-shaped session holds 128 notices and a Stop arrives for a prompt whose start the core never saw
- **THEN** it is refused with `capacity` and changes nothing, and the session's next known start and end apply, the end retiring the oldest superseded notice

#### Scenario: A session stored at the limit by an earlier release
- **WHEN** a session holds 128 notices and works on a turn whose end an earlier release refused, and the core restarts
- **THEN** the start changes no notice, and the turn's end applies, shows the session finished and retires the oldest superseded notice

#### Scenario: A native conversation that asks more questions than the watermark limit
- **WHEN** one native task asks and answers 268 questions, with one more question still open after the first 264
- **THEN** every observation applies, the session holds at most 256 watermarks, the activity watermark and the open question's are kept, and the epoch has one floor

#### Scenario: Evidence at or below the floor
- **WHEN** after the floor is set, new questions arrive at the floor's sequence, below it and above it
- **THEN** the two at or below the floor are `stale` and raise nothing, and the one above applies as a new dimension always did

#### Scenario: A late duplicate after its retry key and watermark are gone
- **WHEN** a question that was asked and answered is redelivered after the session's retry keys have rotated and its watermark was dropped
- **THEN** it is `stale` and raises no attention

### Requirement: One-time session reset at the first start after the cutover

When the core store opens and finds the old agent-state `state` table, it SHALL, in one transaction before the core serves a sync or republishes, drop that table, empty the core's own session and retirement-guard tables, and delete the session family's published records, the session family's latest-history and span rows, and pending outbox messages of session states, session removals and agent occurrences. The reset SHALL raise the core's revision by one, SHALL publish nothing and SHALL write no history row, so the next sync serves the empty session family at a revision no earlier payload carried. It SHALL keep every other part's tables and rows, history fact rows and the taken `(source, id)` records. A start that finds no `state` table SHALL change nothing. The reset SHALL record one existing `operation.completed` storage record and no session content.

#### Scenario: A store shaped like an installed one
- **WHEN** the core first starts on a synthetic store holding an old `state` row, session records, rows in the core's session and guard tables, session latest-history and span rows, pending session and occurrence outbox rows, and another part's records and outbox rows
- **THEN** the core serves an empty session family at the stored revision plus one, the other part's rows and messages are intact, no session message goes out, and a second start changes nothing

#### Scenario: A release before the reset in between
- **WHEN** a release that predates the reset runs on a reset store and writes a `state` row, and the core then starts again
- **THEN** the reset runs again and empties the core's session and guard tables too, so no session from before it returns

#### Scenario: A crash during the reset
- **WHEN** the process dies while the reset's transaction is open
- **THEN** the next start finds the store unchanged and runs the reset again

### Requirement: Private Conversation art dispatch

The tracker SHALL admit `art-request/2.1` only from `bunny/modules/companions`. The approved description SHALL reach the Art module in the command and SHALL be omitted from stored core operations and history. The tracker SHALL use a distinct private digest domain for duplicate admission, and the omitted data SHALL NOT be available for resend.

#### Scenario: A Conversation art request is repeated

- **WHEN** the companions module repeats an identical approved request ID
- **THEN** the tracker returns the known reply without forwarding it again, and retained core records omit the approved description

### Requirement: Native conversation observations

The core SHALL take `lifecycle/2.2` observations through the same intake and transition as hook observations. The schemas SHALL refuse, as `invalid-message`, a native identity whose host or source ID is not the native constant and a native identity in any lifecycle version before 2.2. The core SHALL refuse with `forbidden` a native observation whose source is not the definition's producer source, an observation from that producer that names another provider, and a `lifecycle/2.2` observation from any other source, and with `invalid-request` a native runtime end; the gateway SHALL refuse every `lifecycle/2.2` observation from an edge credential. `turn-waiting` SHALL make work idle and add no notice; `turn-uncertain` SHALL make work unknown with activity `lost`; a `turn-ended` with a result SHALL keep the result on its notice and clear every attention item of its turn with cause `turn-ended`, and one with result `cancelled` SHALL add its notice acknowledged by every configured consumer. A native session is a conversation and each turn one task in it. An ordered, newer `turn-started` SHALL recover the turn and activity unavailability that a best-effort start recovers, and an ordered observation of the work on the session's turn, other than `turn-uncertain` and newer in the session's ordering epoch than the observation that made the activity `lost`, SHALL settle that `lost` activity; a session whose ordering was not known in that epoch SHALL settle nothing this way. The core SHALL publish each record and occurrence in the lowest version that expresses it: native records as `session/3.1`, or `session/3.2` once they name their companions, and their occurrences as 2.1, every other record as `session/3.0` and its occurrences as 2.0. Native observations SHALL raise no companion opportunity; that exclusion SHALL be the companion part's alone, so a later `companion-opportunity` version can carry native identities.

#### Scenario: Duplicate and late delivery
- **WHEN** a native `turn-started` for task T arrives again after T's `turn-ended`, a question's raise arrives again after its resolution, and T's `turn-ended` arrives after the next task's `turn-started`
- **THEN** each is `stale`, no work revives and no item returns

#### Scenario: An impersonating producer
- **WHEN** a hook credential publishes an observation naming the native provider, and the companions module publishes one naming Claude
- **THEN** the core refuses both with `forbidden`, the gateway refuses the first before the bus when it comes from an edge credential, and no session changes

#### Scenario: The conversation's next task
- **WHEN** a native conversation's task T1 succeeds and its next task T2 starts on the next ordering sequence
- **THEN** the session works on turn T2, T1's notice no longer counts, and the consumers a new turn acknowledges for have acknowledged it

#### Scenario: A resume in the same turn
- **WHEN** a native task's call is left uncertain and the task is then resumed, with `activity-observed` on its own turn
- **THEN** the session's work is `active` and confirmed, with no `lost` activity left

#### Scenario: A late, older work observation
- **WHEN** an ordered `evidence-unavailable` marks a session's activity `lost` at sequence 5 and an `activity-observed` at sequence 3 of the same turn arrives after it
- **THEN** the activity stays `lost` and the work unconfirmed, and only a later `activity-observed` at sequence 6 settles it

#### Scenario: An owner cancel
- **WHEN** a native task waiting on its question is cancelled
- **THEN** the item clears with cause `turn-ended`, the status is `finished` with detail `cancelled`, and the default, dashboard, Nanoleaf and Pixoo policies each show it `quiet` with detail `acknowledged`

#### Scenario: Expiry and reappearance
- **WHEN** a native conversation's task waits on its question for more than a day, the owner then answers it, and after another day without change the next task starts
- **THEN** the session expires at each day without evidence while the conversation keeps its tasks, the answer creates a new working session with a new generation on the same turn, the next task creates another on its own turn, and the ordering sequence keeps counting across both

### Requirement: Native conversations under the session limit

Each assistant conversation SHALL count as one root session of the native source under the shared limit. At the limit a new native root SHALL displace one finished child subtree without attention, or be refused with `capacity` silently to the producer; a native root SHALL never be displaced. A refused conversation SHALL appear at its next reported change once there is room.

#### Scenario: Native roots at the limit
- **WHEN** the core holds 128 sessions with one finished child subtree, and two native conversations and a Claude root start
- **THEN** the first native conversation displaces the subtree, the second conversation and the Claude root are refused with `capacity`, the module's task changes all commit, and the refused conversation appears at its next change after a session expires

### Requirement: Native conversation titles in the core

The core SHALL take a `metadata-observed` observation from the native producer, `bunny/modules/companions`, as it takes Codex Desktop's: it SHALL change only the known root session's title, SHALL establish no session and refresh no lifecycle or restart evidence, and SHALL publish the changed record ([Hub #2025](https://github.com/jimmie-potts/agent-device-hub/issues/2025)). The core SHALL bind `lifecycle/2.3` to the native producer as it binds `lifecycle/2.2`, refusing it from any other source with `forbidden`, and the gateway SHALL refuse `lifecycle/2.3` from every edge credential. The gateway SHALL send an `assistant-control` action as version 2.1 when it is `rename` and as 2.0 otherwise, and SHALL refuse a rename that does not fit its schema with `invalid-request` before dispatch.

#### Scenario: Title metadata
- **WHEN** the companions module sends a title for a conversation the core does not hold, then a lifecycle observation, then a generated title, then an owner title, and the hook sends a title for the same conversation
- **THEN** the first title creates nothing, the core publishes the session with the generated and then the owner's title without moving its lifecycle evidence, and the hook's title is refused as `forbidden`

#### Scenario: Rename through the gateway
- **WHEN** the operator sends an enable and a rename, and renames with an empty, credential-shaped, 81-character or multi-line title or with a task
- **THEN** the enable is dispatched as `assistant-control/2.0`, the rename as 2.1, and every bad rename is refused with `invalid-request` without dispatch

### Requirement: Admit explicit local artwork display

The runtime SHALL require authenticated control for uploads and Show. Private previews SHALL require read access. Display SHALL use a compatible configured target and the existing command tracker and writers.

#### Scenario: Unavailable display after save

- **WHEN** a selected device becomes unavailable after the save commits
- **THEN** the saved item remains in the library and the display attempt reports its own outcome

### Requirement: Inspect configured art destinations for approval

The art targets read SHALL offer an approval view that associates each configured display with its current identity and eligibility for a guarded action. The default read SHALL continue to provide the configured target inventory to existing Gallery clients.

#### Scenario: Inspect a configured display with insufficient evidence

- **WHEN** a client asks for approval choices and the current owner evidence cannot bind a configured display
- **THEN** the approval view does not supply a usable guard for that display and the client can explain why it cannot approve the show

### Requirement: Native conversation companions in the core

The core SHALL keep a native session's `companions` from the latest `lifecycle/2.4` observation that names them, under the same newer-metadata guard as its title and label, and SHALL publish them on its record ([Hub #2054](https://github.com/jimmie-potts/agent-device-hub/issues/2054)). An observation without companions, title metadata and an owner's rename SHALL leave them. The stored session SHALL keep them across a restart. The core SHALL bind `lifecycle/2.4` to the native producer as it binds `lifecycle/2.2` and `2.3`, refusing it from any other source with `forbidden`, and the gateway SHALL refuse `lifecycle/2.4` from every edge credential.

#### Scenario: Companions through titles
- **WHEN** the companions module reports a task with Reachy as its companion, then a generated title, then the owner's rename, then a `lifecycle/2.2` observation without companions, and a hook starts a Claude session
- **THEN** each native record is `session/3.2` with Reachy and the title the module sent, with no companion name added, and the Claude record is `session/3.0` without companions

#### Scenario: Restart and replacement
- **WHEN** a native session that names Reachy is stored, the core restarts, an observation names the three Apartment companions and a later one names none
- **THEN** Reachy survives the restart, the three companions replace it, and the last observation leaves them

#### Scenario: Binding
- **WHEN** a hook credential or the Codex Desktop module sends `lifecycle/2.4`, or an edge credential publishes it
- **THEN** the core refuses it with `forbidden` and the gateway refuses it before the bus

### Requirement: Message queue controls through the gateway

The gateway SHALL send an `assistant-control` action as version 2.2 when it is `withdraw`, `reorder` or `resume-queue` ([Hub #2030](https://github.com/jimmie-potts/agent-device-hub/issues/2030)), as 2.1 when it is `rename` and as 2.0 otherwise, and SHALL refuse a queue action that does not fit its schema with `invalid-request` before dispatch. The core's state-family classification SHALL list `assistant-state/2.2` with no bookkeeping member.

#### Scenario: Queue controls through the gateway
- **WHEN** the operator sends a cancel, a withdraw, a reorder to the end and a resume-queue, and then a withdraw without a queued message, a reorder without a position, a resume-queue with a task and a withdraw without a profile
- **THEN** the cancel is dispatched as `assistant-control/2.0`, the three queue actions as 2.2, and every malformed one is refused with `invalid-request` without dispatch

### Requirement: Shared device facts and tracked command admission

The runtime SHALL expose the device lookup to read-scoped MCP clients using the current registered owner's SDK state. A named device SHALL include exact identity, declared capabilities and applicable value constraints, availability and observation currentness. MCP and Conversation SHALL use the same tracker admission for new supported device actions and preserve their respective principals, control grants, payload identity and device writer. The qualified device owner SHALL declare command availability in its module manifest. An ordinary command with no declaration SHALL require an available device. The existing guarded hold-release flow retains its own admission rules.

#### Scenario: A device is inspected and controlled across clients

- **WHEN** equally authorized Conversation and MCP callers inspect the same configured device
- **THEN** they receive equivalent identity, capability, availability and observation evidence
- **AND** an invalid, conflicting or held request reaches no device writer, while repeating an admitted request ID retains the previous result without sending another command

#### Scenario: A relative device command supplies the identified observation

- **WHEN** a client sends a brightness or color-temperature change computed from a current reading
- **THEN** the runtime SHALL check the exact observed time and value, target configuration and generation, plus pending and newer effects for the selected target before any send
- **AND** a stale basis causes zero effects and needs a fresh reading and request, while an exact replay retains the original receipt

#### Scenario: A device publishes a bounded catalog preview

- **WHEN** a client supplies an exact playlist ID absent from the Pixoo preview
- **THEN** the designated owner checks its complete catalog before admitting the action

#### Scenario: An owner-local edit targets an offline device

- **WHEN** an authorized client submits a supported library or layout edit for an offline device with no hold
- **THEN** the existing owner SHALL validate and apply its local edit if its declaration assigns the availability decision to the owner. This includes the Pixoo Now Playing and Moments settings
- **AND** commands that require an available device and commands against a hold still follow their existing admission rules

### Requirement: Local USB helper grant
The runtime SHALL restrict the Reachy Mac role to the designated source with no ordinary scopes. Its endpoint SHALL support only registration, observations, program execution, interruption and results. The container SHALL require the physical module configuration and enabled production control.

#### Scenario: Wrong role
- **WHEN** an ordinary client attempts to bind the helper
- **THEN** the gateway refuses it

#### Scenario: Passive profile
- **WHEN** a simulator configuration carries a physical helper credential
- **THEN** container admission refuses it

### Requirement: Explicit preparation of history read indexes

The core SHALL prepare the five history read indexes on existing populated history only during explicit stopped maintenance. It SHALL hold exclusive ownership through verification, preserve committed facts, sequences and open spans, and apply missing definitions atomically.

#### Scenario: A prior store needs preparation

- **WHEN** ordinary startup encounters missing or incompatible definitions on retained history
- **THEN** the core refuses access and no request or recovery retry builds indexes or dispatches retained commands

#### Scenario: A prepared store reopens

- **WHEN** a fresh store initializes or an already prepared store restarts
- **THEN** the core creates indexes on empty history or checks existing definitions without rebuilding them
- **AND** ordinary capacity failures still follow storage recovery

#### Scenario: Maintenance loses its result

- **WHEN** preparation is interrupted before or after commit
- **THEN** a new explicit attempt checks the latest store and WAL under exclusive ownership and completes only missing work
- **AND** a conflicting writer, insufficient resources or a failed verification prevents a successful result

### Requirement: Admit a continuation only on its completed predecessor

The core SHALL verify an observed Codex continuation against its current root and generation before commitment. A start SHALL require the selected completed predecessor and idle work without pending attention. A terminal fallback SHALL match the active continuation. The core SHALL preserve unrelated attention and the normal notice and restart rules.

#### Scenario: Active automatic work

- **WHEN** a valid continuation follows the selected completed turn
- **THEN** the new work is active and the shared readers use the new turn

#### Scenario: Newer evidence wins

- **WHEN** another prompt, a pending wait or a replacement generation makes the start stale, or a terminal observation names different work
- **THEN** the core leaves current work, attention and notices unchanged

### Requirement: Admit fresh goal work without replacing another selection

The core SHALL admit confirmed fresh resume evidence for an absent or unselected idle root without weakening the generation checks for an existing completion. It SHALL preserve pending attention.

#### Scenario: Session start races a resumed turn

- **WHEN** a fresh goal turn starts after retirement and the session hook runs before, after or never
- **THEN** the shared readers agree on active work until the matching terminal event

#### Scenario: Stale or conflicting resume

- **WHEN** a delayed start crosses retirement, restart, terminal evidence, another selection or a conflicting pending wait
- **THEN** it cannot restore work, dismiss the wait or displace the selection

#### Scenario: A routed request arrives before activation succeeds

- **WHEN** the owner receives an identified request for an unretired Codex root turn before its matching start
- **THEN** the request stays visible while the work is unconfirmed and when the matching turn starts

#### Scenario: A missing root ends before a queued start arrives

- **WHEN** an end or matching fallback overtakes an undelivered resume
- **THEN** it prevents that delayed start without displacing ordinary retirement evidence
- **AND** if short-lived markers reach capacity the owner refuses fresh starts and still accepts legitimate requests
