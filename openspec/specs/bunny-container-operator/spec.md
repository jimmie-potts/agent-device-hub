# bunny-container-operator Specification

## Purpose
Define the single-operator Linux container profile, early local state ownership,
private persistent volumes and explicit stopped backup/empty restore. Preserve
manual cross-host device handoff and separate source, architecture and live
acceptance boundaries without an automatic migration or lifecycle framework.

## Requirements

### Requirement: Explicit private container startup

The container profile SHALL use the same runtime/configuration contracts on
Linux amd64 and arm64, with persistent private state/config/secrets outside the
disposable container. It SHALL bind an acquired local data lease to the actual
core before runtime effects, retain ownership until process exit and refuse
pending restore or unsafe inherited coordination. It SHALL default to disabled
device control and SHALL NOT create remote ingress or automatic host handoff.

#### Scenario: Start, health and stop
- **WHEN** an operator starts a new privately provisioned core-only instance
- **THEN** health reports the real core running through container loopback, state persists across clean stop/restart, and process status remains distinct from health

#### Scenario: Competing or interrupted owner
- **WHEN** the local lease is held, its inode is aliased, or a pending restore marker exists
- **THEN** competing startup refuses before store/listener/device effects without clearing that evidence or releasing the held owner's lock

#### Scenario: Decoder child outlives its runtime
- **WHEN** a Pixoo decoder child is slow, cancelled or survives parent exit
- **THEN** it cannot write rendition state; the parent owns staged writes and waits for child close and its outstanding I/O before cleanup

### Requirement: Manual stopped backup and empty restore

The operator SHALL verify the selected stopped container/image and distinct
ordinary local input/archive volumes, acquire the actual state lease and verify
private inventory, config/references, integrity and database/key pairing. It
SHALL retain WAL/assets/internal keys, reference rather than copy external
credentials, refuse held-owner aliases before reads and synchronize successful
output. Restore SHALL require the exact source revision/config/references and
a separate empty target, preserve partial failures behind a durable pending
marker and leave successful restores stopped. Local archive storage SHALL NOT
be described as off-host recovery or cross-host writer exclusion.

#### Scenario: Restore a verified snapshot
- **WHEN** an operator backs up a stopped synthetic instance and restores into a separate empty instance with matching revision/config/references
- **THEN** the snapshot records/assets and internal keys verify, the target stays stopped until an explicit start, and the original instance is preserved

#### Scenario: Invalid or interrupted archive operation
- **WHEN** inventory/integrity/reference/key checks fail, the target is occupied, or restore is interrupted
- **THEN** the operation reports refusal or failure, preserves partial output, never activates a runtime and never clears a pending marker merely to permit startup

#### Scenario: Architecture and live-operation limits
- **WHEN** separate same-architecture synthetic restores pass on amd64 and arm64
- **THEN** evidence names those two container targets and does not claim cross-architecture archive transfer, native Windows/macOS runtime, actual collector/device qualification or live deployment

### Requirement: Explicit trusted-local browser profile

The container SHALL offer an explicit host-local profile with device control
forced disabled and private persistent state/configuration. Client credentials SHALL
remain empty by default; an explicit source selection MAY admit exactly one
matching ingest-only credential with no read, control, admin, role or robot grant.
The native producer SHALL retain the private bearer and the hub only its digest.
It SHALL retain canonical loopback Host/Origin checks while separating the socket
bind. Docker SHALL expose only host127.0.0.1 TCP18788 to container18788 on a
dedicated ordinary bridge with no other container attached and outbound access
permitted. Effective running port publication SHALL match the configured loopback
binding. Native and isolated
defaults SHALL remain unchanged. No LAN/remote ingress or automatic restart is added.
The profile SHALL admit a configuration section only for a shipped module that
declares no device simulation, or whose registration says of that section that it
reaches no local device or file (`hostLocal`, Hub #567), and only without a `secrets`
member and with a section for each module it starts after. It SHALL start the core and each admitted
module that has a section, in shipped order. Startup SHALL refuse a section for
any other module, and an admitted module whose accepted configuration names a device. Each refusal uses the fixed refusal, which repeats
no configured value.

#### Scenario: Local browser operation
- **WHEN** the approved new profile is privately provisioned and started
- **THEN** the actual Mac-local browser signs in through the existing trusted-local session flow, renders core views and has healthy core-only operation without device modules or a browser API token

#### Scenario: Access or isolation mismatch
- **WHEN** Host/Origin is unwanted, a binding is widened, another network/container is attached, or device control is enabled
- **THEN** admission refuses, unsupported startup has no runtime effects and an isolation failure after startup stops the new owned profile without deleting state

#### Scenario: Fresh private provisioning and maintenance
- **WHEN** the new stopped volumes have the exact seeded config and empty secrets
- **THEN** one-shot preparation publishes only the browser config and empty credentials with private modes; unexpected or partial inputs refuse, and ordinary stopped backup and separate empty restore protections remain in force

#### Scenario: Explicit local lifecycle grant
- **WHEN** an operator selects one source-derived ingest source and its matching credential
- **THEN** only that single ingest grant is admitted, existing browser access remains unchanged, and absent selection or additional/wider/mismatched grants refuse before startup effects

#### Scenario: Admitted non-device module
- **WHEN** the owner adds a section for a shipped module that declares no device simulation to the private configuration
- **THEN** startup runs the core and that module with device control still disabled, and health lists the module

#### Scenario: Admitted remote-only Codex Desktop section
- **WHEN** the owner adds a `codex-desktop` section whose sources are all remote, with no `home`
- **THEN** startup runs the core and the module with device control still disabled and no local file read, and a section with any `home` is refused with the fixed refusal

#### Scenario: Refused module section
- **WHEN** the configuration has a section for a module that declares a device simulation and does not call it host-local, for an unknown module, with a `secrets` member, or for a module that starts after one without a section, or an admitted module's accepted configuration names a device
- **THEN** startup refuses with the fixed refusal before state effects, and the configuration file and volumes are unchanged

#### Scenario: Admitted module that fails to start
- **WHEN** an admitted module refuses its section or fails to start
- **THEN** the core and the other modules keep running, and health shows that module `refused` or `failed`

### Requirement: Explicit production device profile

The container SHALL offer an explicitly selected production profile with device control disabled by default. With control enabled it SHALL admit only explicitly configured shipped modules, in their shipped dependency order, using their existing configuration, private-secret and device contracts. Unknown modules and missing configured dependencies SHALL refuse before state effects. Unconfigured modules SHALL remain inactive. Existing host-local and private-proxy profiles SHALL retain their device-control and named-device refusals.

The production profile SHALL reuse authenticated private-proxy access, host-loopback gateway publication, Host/Origin checks, private state/configuration/secrets volumes and the local writer lease. Secrets SHALL remain canonical references within the existing private secrets directory. Device control SHALL require explicit enablement; disabled production operation SHALL refuse configured devices. Profile admission SHALL NOT qualify physical devices or override existing module refusals, supported models or read-only controls.

The operator SHALL verify the selected profile, control mode, private mounts, gateway binding and dedicated network before and after start. An optional Pixoo hosted-GIF listener SHALL use one explicitly selected private host IPv4 address at TCP 41240, distinct from the gateway. Unexpected listeners, writable dependency mounts and networking privileges SHALL be refused. No ADB server, pairing, account login or automatic cross-host handoff SHALL be created.

#### Scenario: Configured shipped modules start
- **WHEN** the operator explicitly selects production with enabled control and valid sections for shipped household modules
- **THEN** only those modules and the core start in dependency order, existing admitted non-device modules remain available, and invalid or unavailable module dependencies retain their existing honest outcomes

#### Scenario: Safe defaults and retained profiles
- **WHEN** control is omitted, or the host-local/private-proxy profile is selected with enabled control or a named device
- **THEN** device control remains disabled by default and the forbidden configuration refuses without activating a device

#### Scenario: Unsafe production input
- **WHEN** a module is unknown, a required module section is absent, a secret escapes the private secrets directory, mounts or gateway bindings widen, or another state owner holds the lease
- **THEN** startup refuses with the existing fixed refusal family and creates no competing writer or leaked private diagnostic value

#### Scenario: Explicit hosted-GIF access
- **WHEN** the operator selects the optional private IPv4 Pixoo binding matching its configured hosted-GIF origin and listener
- **THEN** only that TCP 41240 binding is added and the dashboard gateway remains host-loopback only, while absent or mismatched listener selection refuses the hosted listener

#### Scenario: Disposable and installed evidence stay separate
- **WHEN** fresh synthetic module state runs with simulated transports in a disposable instance
- **THEN** health reports actual module results without physical requests, while installed image verification keeps control disabled and configures no physical device

### Requirement: Mac-local diagnostics stack
The repository SHALL define one owned Compose project, `bunny-diagnostics` (`deploy/diagnostics/compose.yaml`), with an OpenTelemetry Collector, Loki, Tempo and Grafana pinned by multi-architecture image digests, that runs beside the runtime from a fixed installed copy outside every release and checkout (Hub #813, #1426). One install command SHALL copy `deploy/diagnostics` at one named revision to that folder with a record of the revision, keep the previous copy, leave the stack unchanged when the copy does not validate, and recreate the containers from the copy without touching the data volumes. It SHALL publish only Grafana on `127.0.0.1:3000` and the Collector's OTLP/HTTP receiver on `127.0.0.1:4318`, on its own bridge network that the runtime never joins; the runtime SHALL reach the Collector through `host.docker.internal`. Logs SHALL reach Loki and spans Tempo on one OTLP path each, with the Collector copying the event name to the queryable `event_name` attribute, Loki's stream labels limited to the contract's namespace, service and environment and everything else structured metadata. Grafana SHALL be provisioned with the Loki and Tempo sources, a `trace_id` derived field that opens the trace and a traces-to-logs query that finds the trace's records, and the starter dashboard; it SHALL be reached without a password on the Mac's loopback, as the trusted-loopback dashboard sign-in is, as an anonymous Editor that can use Explore and save dashboards but cannot add a data source, with sign-up, the login form, analytics and plugin fetches off. Loki and Tempo SHALL retain seven days with their compactors and SHALL bound admission (Loki 1 MiB/s with a 4 MiB burst and 16 KB lines; Tempo 2 MiB/s with 5 MiB per trace); the Collector SHALL retry a refusing backend for at most 30 seconds and then drop; every container SHALL have a memory limit, the restart policy `unless-stopped`, a read-only root, dropped capabilities and no new privileges. The three data volumes SHALL hold diagnostic data only, which `down -v` may delete; nothing SHALL back up, restore, spool or replay it, and no Collector or runtime failure SHALL change an application result.

#### Scenario: A synthetic record and span reach the viewer
- **WHEN** a disposable copy of the project starts on alternate loopback ports and one profile 1.7 record and one span with the same trace ID are posted to the Collector
- **THEN** Grafana's health is `ok`, both datasources and the starter dashboard are provisioned, Loki answers the trace-ID query with the record's labels and structured metadata, and Tempo returns the span, and `down -v` leaves no container, network or volume of that project

#### Scenario: The operating procedure
- **WHEN** the operator follows the container guide's "Diagnostics stack" section
- **THEN** one revision is installed, the project is started, inspected and stopped with the documented commands, actual volume usage is read with Docker's accounting, and loss is read from the Collector's log and the runtime's `telemetry.dropped` and `runtime.stopped` records

#### Scenario: The stack returns after sign-in
- **WHEN** Docker Desktop starts at sign-in and the project was running when the engine stopped
- **THEN** the four containers return with their configuration from the fixed copy, and a project stopped deliberately stays stopped

### Requirement: Qualified bounded batch deployment

The selected Mac host operator SHALL consume only matching successful hosted qualification for an exact committed revision and immutable Linux ARM64 production image. It SHALL bind the selected project, previous and target identities, included issues, designated owner, focused storage assessment, required client checks and recovery decision to one private deployment record. It SHALL serialize deployment and manual maintenance, verify stopped writer exit, take and verify a consistent backup, preserve private volumes/configuration/network, select the image once and verify exact running identity, health and the selected read-only client path before success. The verified writer release SHALL be reusable without another conversational acknowledgment.

#### Scenario: Verified batch
- **WHEN** a matching qualified artifact is selected for the established owned target and its bounded checks pass
- **THEN** the private record identifies the installed revision/image, backup, checks and actual writer release without claiming physical acceptance

#### Scenario: Ineligible artifact or overlapping operation
- **WHEN** qualification is absent, failed, incomplete, wrong-revision or wrong-image, or another operation holds the selected project
- **THEN** promotion refuses before stopping or changing the selected runtime and preserves existing evidence

#### Scenario: Retained native Windows manual operation
- **WHEN** an operator invokes existing native Windows manual start, stop, named-volume backup or restore
- **THEN** the existing Docker operator checks remain available without POSIX host coordination or a new qualified-batch claim

### Requirement: Inspectable failed and interrupted deployment

Each deployment SHALL durably record its intended phase before effects. Interruption, failed start or failed client verification SHALL preserve latest state and unfinished evidence, stop only the owned failed replacement where possible and report failed or uncertain outcomes honestly. New maintenance SHALL refuse unfinished deployment until an explicit reconciliation verifies actual state and records the result. Reconciliation SHALL NOT automatically resume replacement, clear a live owner's lock, retry, restore a snapshot or select an image.

#### Scenario: Interrupted or failed replacement
- **WHEN** replacement is interrupted or a selected check fails
- **THEN** the last intended phase remains inspectable, latest data is preserved, another operation refuses, and explicit reconciliation records actual identity and process state before releasing the hold

### Requirement: Explicit latest-state compatible image return

Returning to a previous image SHALL require explicit reader/configuration compatibility evidence bound to the latest stopped state and the exact previous image. Unknown, incompatible or stale evidence SHALL refuse return without deleting current data or restoring an older snapshot. Unknown recovery SHALL NOT by itself prevent an otherwise eligible forward deployment.

#### Scenario: Qualified previous reader
- **WHEN** the previous image has reopened the candidate's newly written disposable state and compatibility matches the latest stopped backup and configuration
- **THEN** explicit image return preserves that latest state and follows the same exclusion, identity, health and client checks

#### Scenario: Incompatible or unknown reader
- **WHEN** previous-reader compatibility is unknown, incompatible or does not match latest state
- **THEN** return refuses before image replacement while a separately eligible forward operation remains possible

### Requirement: Declared external ONN dependencies in complete backups

Stopped backup SHALL preserve the full original runtime configuration bytes and hash. It SHALL classify only the declared `modules.onn.adbSocket`, `hostExecutable` and `hostKeyDirectory` fields of an accepted ONN section as external host dependencies, recording their exact locations and values without inspecting, opening, hashing, copying or activating those dependencies. Other unsupported absolute paths SHALL refuse. Secret references SHALL retain their existing explicit path, byte, hash, ownership and lease-alias verification.

#### Scenario: Complete ONN configuration with unavailable host dependencies
- **WHEN** a stopped synthetic instance has an accepted ONN section whose declared host dependencies do not exist in the worker
- **THEN** backup and verification preserve the exact full configuration and retained ONN state, list those external dependencies and perform no dependency or device access

#### Scenario: Changed or unsupported reference
- **WHEN** configuration bytes, a secret reference, a declared dependency descriptor or an unsupported absolute path differs
- **THEN** verification or backup refuses without claiming completeness or writing a restore target

#### Scenario: Dependency overlaps a secret reference
- **WHEN** a declared host dependency lexically equals, contains or falls beneath an explicit secret reference
- **THEN** the worker refuses before reference I/O, without resolving or inspecting the dependency

### Requirement: Versioned maintenance helper attribution

New backups SHALL use manifest version 2, retaining the old runtime source revision separately from the actual maintenance helper's immutable image and revision. Version 1 archives SHALL retain legacy verification semantics. A newer helper for an older stopped instance SHALL require matching successful authentic hosted qualification and actual image/source/platform verification, with the existing exact-target, stopped-writer, lease, private-volume and no-network protections. Before artifact download or image load, the trusted host SHALL independently prove the candidate is an ancestor of the exact authenticated pinned main revision, refusing unavailable or contradictory comparisons. Candidate workflow assertions, raw image values or local receipt assertions SHALL NOT admit a helper.

#### Scenario: Qualified helper repairs old-image backup
- **WHEN** the selected old stopped image lacks the ONN backup repair and a matching qualified newer helper is explicitly selected
- **THEN** the fixed worker backs up the old full configuration and state with old-source and separate helper attribution, without changing or starting the old instance

#### Scenario: Invalid helper or archive version
- **WHEN** helper qualification or identity is missing or mismatched, or an archive version is unsupported
- **THEN** the operation refuses before backup/restore completion and preserves current state, while valid legacy version 1 verification remains available

#### Scenario: Successful unmerged candidate cannot approve itself
- **WHEN** authentic hosted jobs and artifacts report success but the candidate is not an ancestor of authenticated main, or the comparison is unavailable or contradictory
- **THEN** the host refuses before artifact download, image load or helper admission

### Requirement: Bounded operational refusal reporting

Backup and restore refusals SHALL report the shared canonical error body on stderr, with an allowlisted existing error code, its registry retryability and a fixed bounded detail identifying the operational stage. The host SHALL accept only exact known canonical worker bodies. Success stdout SHALL retain its machine-readable role. Unknown worker/subprocess failures SHALL use a fixed fallback, without exposing exception messages, configured values, private paths, credentials or raw subprocess output.

#### Scenario: Configuration and worker failures remain distinguishable
- **WHEN** configuration-reference validation refuses or a worker fails unexpectedly
- **THEN** the host reports the corresponding fixed code/stage or bounded fallback, preserves partial evidence and does not automatically retry or print private error content

### Requirement: Mac start at sign-in

The Mac host SHALL offer launchd agents, installed by one command and holding no credential or release path, that return the selected core and the private route after sign-in with no pre-login startup. The core agent SHALL run once per sign-in, wait a bounded time for the engine, select the core by its Compose labels, and take the operator from the release named by the core's image revision and the Compose file from its label. It SHALL start the core only through that operator's guarded `start`, so the operation lease, the unfinished-deployment hold and the access checks apply, and it SHALL leave a running core alone. The core SHALL keep no Docker restart policy. It SHALL leave a stopped core stopped when an owner's persistent start hold exists for the project or when the core is the replacement from a failed deployment that was reconciled. A refusal, a missing or ambiguous core, a missing or unusable operator or failed health SHALL be logged and shown as a notification and SHALL NOT be retried or fall back to a direct container start, and the starter itself SHALL NOT stop the core. The private route's two agents SHALL restart their process if it exits.

#### Scenario: Sign-in with a stopped core
- **WHEN** the owner signs in, the engine becomes ready and the selected core is stopped with no unfinished deployment
- **THEN** the core starts through its release's operator and the starter reads its health

#### Scenario: Unfinished deployment at sign-in
- **WHEN** the operator refuses `start` because an operation is unfinished or holds the lease
- **THEN** the core stays stopped, the refusal is logged and notified, and nothing retries it

#### Scenario: A held or failed core at sign-in
- **WHEN** the owner has set the start hold, or the stopped core is a failed deployment's reconciled replacement
- **THEN** the starter does not call the operator, the core stays stopped and a notification says why; a later deployment that replaces the container ends the failed-deployment refusal

#### Scenario: Crash during a session
- **WHEN** the core or the engine stops after the agent has run
- **THEN** the core stays stopped until the next sign-in or a manual start

### Requirement: Retired standby control is refused

The entrypoint and operator SHALL refuse `BUNNY_CONTROL=standby` before
starting a runtime. Normal production and private access retain their existing
control admission.

#### Scenario: A container has stale standby control

- **WHEN** an operator requests a start for a running or stopped container configured for standby
- **THEN** the operator refuses without starting or stopping the container

#### Scenario: Stopped maintenance on a legacy container

- **WHEN** an operator requests backup or restore for a stopped container with valid legacy production or private-proxy standby metadata
- **THEN** the operator uses the existing stopped maintenance checks and isolated worker

### Requirement: Verified history preparation before forward activation

During a forward replacement the Mac operator SHALL run the selected release's offline history preparation after the stopped backup. It SHALL require verified completion and release of the core lease before activation. The operation SHALL check capacity for the indexes, WAL, temporary files and sorting, and retain private timing and identity evidence.

#### Scenario: Stopped preparation succeeds

- **WHEN** the selected candidate verifies the stopped store and releases ownership
- **THEN** the operator records completion before replacing the container and continues the existing identity, health and client checks

#### Scenario: Preparation fails or the outcome is uncertain

- **WHEN** preparation fails, the reply is missing or mismatched, or activation is interrupted
- **THEN** the operator preserves the latest state, records the last known phase and blocks further operations until explicit reconciliation checks the actual target
- **AND** no failed or unverified preparation authorizes activation
