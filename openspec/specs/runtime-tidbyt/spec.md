# runtime-tidbyt Specification

## Purpose
Define the Tidbyt runtime module under ADR 0012 (Hub #930): its private cloud configuration and the optional legacy conversion of the runner's configuration, the status tile from the core's synced sessions and the now-playing tile from the playback module's record, one writer with its lease, queue, holds and 15-second gate, start, restart, stop and rendering in a worker thread, its device record, refused commands and diagnostics, the golden frames decoded independently in Node, and the simulated cloud that its tests, catalog scenario and disposable runs use. It is source verified with a simulated cloud; installation and the physical check belong to the cutover (#840).

## Requirements

### Requirement: One Tidbyt module with private cloud configuration

The runtime SHALL host one module, `tidbyt` (module API 1.3), that writes the Tidbyt's status and now-playing tiles through the one backend its section selects. Its `configure` SHALL accept a section with an `id`, a routing ID; an optional `backend`, `cloud` by default or `tronbyt`; for the cloud a `cloudDeviceId` of 1 to 128 letters, digits, underscores or hyphens, and for a Tronbyt server a `tronbyt` block as "Selected Tronbyt backend" states, each refused under the other backend; an optional `statusInstallation` of letters and digits, `agentdevicehub` by default; an optional `nowPlaying` of `{playback, installation?}`, the routing ID of the `playback` record to show and the card's own installation, `nowplaying` by default and different from the status tile's; and a `secrets` member that names the selected backend's API key's file as `token`. Any other section SHALL be refused with `invalid-request` and a fixed detail that repeats no value. The module SHALL name `id` as its one device and read the key once, at start. The cloud's device ID, a server's origin and device ID and the key SHALL NOT appear in any message, log record, span, error body or health entry.

#### Scenario: A valid section
- **WHEN** the section names `tidbyt`, a cloud device, both installations, the `living-room` playback record and the key's file
- **THEN** the runtime accepts it and the module's device is `tidbyt`; without `statusInstallation` or `nowPlaying.installation` the runner's defaults apply

#### Scenario: Sections the module refuses
- **WHEN** the section adds a member, gives an ID with capitals, a cloud device with a slash, an installation with a hyphen, a now-playing installation equal to the status one or a playback ID that is not a routing ID, or names no `secrets.token`
- **THEN** the module is refused with `invalid-request`, and the detail repeats no value

#### Scenario: No secret anywhere
- **WHEN** the module shows both tiles on the simulated cloud
- **THEN** no published message, log record or span holds the API key or the cloud's device ID, and the simulated cloud received the key from the secret file

### Requirement: Conversion of the runner's configuration

The module SHALL provide `convertTidbytRunner(runner, credentials)`, an optional utility for the old runner's parsed `tidbyt-status.json` and the text of the credentials file it names. It SHALL check both as the runner did and return the module's section, with device ID `tidbyt`, the cloud's device ID and both installation IDs kept, so no tile is left behind, and the API key separately for a caller to write into a private secret file. The runner's now-playing `sourceId` SHALL become the playback record's routing ID by the playback module's rule, and the result SHALL name a renamed one. The runner's Hub URL, owner and Hub token files SHALL NOT be carried. A configuration or credentials file the runner would refuse SHALL be refused with fixed text that repeats no credential.

#### Scenario: Installation IDs kept
- **WHEN** the runner's credentials name installation `agentstatus` and its now-playing block names `nowplaying2` for source `living-room`
- **THEN** the section keeps `agentstatus` and `nowplaying2` and the cloud's device ID, the key comes back apart from the section, and the runtime admits the section once a caller adds the key's file

#### Scenario: Defaults and a renamed source
- **WHEN** the credentials name no installation and the now-playing source is `HT-A9`
- **THEN** the section uses `agentdevicehub` and `nowplaying`, the playback ID is `ht-a9`, the result names `HT-A9`, and no Hub token file or URL is carried

#### Scenario: A runner configuration the runner refused
- **WHEN** the configuration lacks a member, adds one, or its credentials file lacks the key, repeats a key, has an unknown key or a bad installation ID
- **THEN** the conversion refuses it with `invalid-request`, quoting no credential

### Requirement: Status tile from the synced sessions

The module SHALL keep a synced copy of the core's `session` records, read them through the contracts package's shared session read function, and draw the status tile from it with the runner's layout: up to four rows of root sessions, `ASK` and `CHK` at equal attention priority, then `RUN` and `DONE`, newest evidence first within each priority, `+N MORE` past four, labels by the owner-resolved label, title, project display name, legacy project ID, then the 1.x neutral hashed ID. Any consumer's acknowledgment SHALL retire `DONE`, and read evidence SHALL NOT. A session SHALL be dimmed with a `?` marker only when its status is `unknown` or its work is unconfirmed; a session that waits for the owner or holds a finished turn SHALL NOT be marked by silence. While the copy has not synced, or after a later sync failed, every row SHALL be dimmed, or the tile SHALL read `FEED ?`, and the tile SHALL NOT be removed. When the copy shows nothing to display, the tile SHALL leave the rotation.

#### Scenario: Sessions shown
- **WHEN** the copy holds a session asking, one working, one with an unacknowledged finished turn, an idle one and a child
- **THEN** the tile shows ASK, RUN and DONE rows in that order, without the idle session or the child, and its frame equals the frame the copy calls for

#### Scenario: Local Codex approval with uncertain attention
- **WHEN** a local Codex session has unconfirmed attention consisting only of approvals without request IDs
- **THEN** its row shows amber CHK at ASK priority, and an identified approval in the same session restores ASK

#### Scenario: A quiet question is not uncertain
- **WHEN** a session has waited on a question for ten minutes and another's work turned unconfirmed
- **THEN** the ASK row has no `?` marker and the RUN row has one

#### Scenario: A lost copy
- **WHEN** the copy stops following the core after a sync it refuses
- **THEN** the next push dims every row, the module logs one feed failure, and the tile is never removed while the copy is lost

#### Scenario: No sync at all
- **WHEN** the core refuses every sync of the sessions for 30 s after the start, and comes up later
- **THEN** the tile writes nothing for those 30 s, then reads `FEED ?`, the module syncs again after its backoff and logs one recovery, and the next push, after the 15-second gate, shows the sessions

### Requirement: Now-playing tile from the playback record

With `nowPlaying` configured, the module SHALL keep a synced copy of the playback module's `playback` records and draw the configured record with the runner's text fallback: a green play triangle or amber pause bars, the title and the artist, for a `playing` or `paused` record that is `available` or `stale`. A `stale` record SHALL dim the card with a `?` marker. An `unavailable` record, unknown playback, a stopped track or another input SHALL remove the card. Freshness SHALL come from the record's `availability`, never from the age of `observedAtMs`. While the copy does not follow the playback module, the last card SHALL be dimmed, and it SHALL be removed once the copy has not followed for 30 s. Within 30 s of the module's start, the tile SHALL write nothing while its copy has not synced, or while the configured record is missing or `unavailable`, which the playback module publishes at each start until every speaker's first read has settled; a record still `unavailable` after that window SHALL remove the card. The window SHALL hold nothing else: a record that says the music stopped or another input plays SHALL remove the card within the window too.

The card SHALL accept `playback/2.0` and `playback/2.1`. Eligible ready artwork SHALL be decoded in the existing worker under the declared PNG byte and dimension bounds and shown beside readable text in a static region; stale cards SHALL dim both image and text. Missing, unsupported, corrupt, animated or dimension-mismatched artwork SHALL produce the exact text fallback. A failed or cancelled worker SHALL send nothing and retain the existing failure and recovery policy. The module SHALL fetch no artwork and store no image bytes or history. Pending renders and queued pushes or removals SHALL be admitted only while their selected observation and current eligible target remain current. A discard before any cloud call SHALL neither persist an uncertain write nor consume the transmission gate or report a device failure. A cloud call that began SHALL retain its real outcome and end-based gate even if its target changes.

#### Scenario: Play, pause, stale and the end of playback
- **WHEN** the record plays, pauses, turns stale, then turns unavailable
- **THEN** the tile shows the playing card, the paused card and the dimmed card, each after its gate, then leaves the rotation once, and missing playback never shows as paused

#### Scenario: A playback module that starts late
- **WHEN** a leftover card is in the rotation and the playback module starts serving 5 s after the Tidbyt module
- **THEN** the tile removes nothing and shows the card once its copy syncs; with no playback module at all, the leftover card is removed after 30 s

#### Scenario: The playback module's start-time record
- **WHEN** the runtime restarts while a song plays, the playback module first serves its record `unavailable` with unknown playback, then the same song playing, 5 s later or 1.2 s later as when the Move answers after the HT-A9
- **THEN** the card is neither removed nor pushed again; from a fresh start with a leftover card and a record that stays `unavailable`, nothing is written for 30 s, then the card is removed

#### Scenario: Another input inside the start window
- **WHEN** the runtime restarts while a song's card has stood past its gate, and the playback record turns from `unavailable` to another input, then back to the song
- **THEN** the card is removed, and pushed again once the song plays and its gate opens

#### Scenario: A lost playback copy
- **WHEN** the playback copy stops following its owner while a song plays
- **THEN** the card is dimmed, and removed 30 s after the loss

#### Scenario: Artwork and exact fallback (Hub #285 AC1)
- **WHEN** eligible playing, paused and stale records carry a bounded ready PNG, long or missing text, or missing, unsupported or invalid artwork
- **THEN** independently decoded 64x32 frames contain readable status and text beside the correctly sized image, stale image and text are dimmed, and every absent or refused image uses the existing text frame

#### Scenario: Superseded render and queued write (Hub #285 AC2–AC3)
- **WHEN** A renders or waits behind a cloud call or rate-limit hold, then B or a same-text source handoff replaces it, or an obsolete removal waits while a new card becomes eligible
- **THEN** no obsolete push or removal reaches the cloud, no discarded write is persisted or logged as a failure, and the latest target is evaluated using the existing rotation, hold, gate and refresh rules

### Requirement: One writer, the 15-second gate and no replay

Every cloud call SHALL go through one queue, one call at a time, in order, behind a lease on the cloud device in the module's private folder. Each tile SHALL push only when its frame changes, at most once every 15 s measured from the end of the tile's previous call: its answer, a failure such as a refused connection, or its 10-second deadline when nothing came back. A request reaches the cloud before its call ends, however long it takes on the way, so within one start of the module, while the wall clock does not step forward, the cloud SHALL receive a tile's writes at least 15 s apart. A write the module stops or crashes during keeps the time its request went out, because nothing is stored once the module stops, and its frame is unknown, so the next start pushes the current frame again once the gate allows; that push can reach the cloud less than 15 s after the stopped one, by the stopped request's travel time. Each tile SHALL coalesce changes into one push of the latest state, and SHALL push an unchanged frame again 10 minutes after that frame's push ended. A tile with nothing to show SHALL be removed; when its presence is unknown, the tile SHALL read the installation list first and delete only an installation that is there. A write that failed or may have taken effect SHALL NOT be sent again: a later write SHALL be a fresh one for the current state, after a wait that starts at 15 s and doubles up to 10 minutes, and an uncertain push SHALL make the installation's presence unknown. A 401, a 403 or the cloud's "no UID" 500 SHALL hold every later call without a request until the runtime restarts, and a 429 SHALL hold later calls for its `Retry-After`. A module that cannot take the lease SHALL write nothing and report the Tidbyt `unavailable`.

#### Scenario: A burst inside the gate
- **WHEN** three session changes arrive within 15 s of a push
- **THEN** nothing more is pushed inside the gate, and one push 15 s after the first shows the latest state; nothing follows without a change

#### Scenario: A push that reaches the cloud late
- **WHEN** the first push takes 300 ms to reach the cloud, and a session changes within the gate
- **THEN** the next push reaches the cloud 15 s after the first arrived, not 15 s after it went out

#### Scenario: A push that never answers
- **WHEN** a push takes 9 s to reach the cloud and its answer is lost, so its call ends uncertain at its 10-second deadline, and a session changes
- **THEN** the next push goes out no sooner than 15 s after that deadline, and the cloud receives the two at least 15 s apart

#### Scenario: The refresh
- **WHEN** a frame stays unchanged
- **THEN** it is pushed again only after 10 minutes

#### Scenario: Idle removal
- **WHEN** an idle start finds leftover tiles in the listing, or the last session's finished turn is acknowledged
- **THEN** each tile is deleted once, after a listing when its presence was unknown and without one when it was present, and an absent tile is never deleted

#### Scenario: Failed and uncertain writes
- **WHEN** the cloud refuses a push, keeps refusing removals, or answers a push with a server error
- **THEN** the refused push is followed by a fresh one 15 s later; the removals come at 15, 45, 105, 225 and 465 s and then every 10 minutes, with one record for the run; and after the uncertain push an idle tile reads the list before deleting

#### Scenario: Holds
- **WHEN** the cloud refuses the key, or answers 429 with `Retry-After: 30`
- **THEN** no further request goes out under the authentication hold and one record names it; under the rate limit the next push waits 30 s

#### Scenario: A second writer
- **WHEN** a second instance of the module starts on the same state directory while the first runs and holds the lease
- **THEN** the second's start is refused with `SQLITE_BUSY` at the module's database, which the first keeps to itself, so it takes no lease and reaches no cloud, and a second take of the cloud device's lease is refused as busy

#### Scenario: A lease another holder has
- **WHEN** the module starts while another holder has the cloud device's lease
- **THEN** the start logs one `startup` warning with reason `busy`, the device record is `unavailable`, and nothing reaches the cloud

### Requirement: Start, restart, stop and rendering

Start SHALL open only the database, the private folder with the lease, the key's file and the bus, sync both copies and return; it SHALL NOT wait on the cloud (policy A). Within 30 s of the module's start, a tile SHALL write nothing until its copy has first synced, so a start or a restart writes nothing before the shown state is known; the status tile SHALL read `FEED ?` only when its copy has not synced by then. What each tile last sent, when, and whether its installation is present SHALL survive a restart in the module's database, so a restart pushes nothing while the tile stands, and the gate SHALL hold across it. Before a push or a removal goes out, the tile SHALL store it as uncertain, with the installation's presence unknown, so a stop or a crash before its answer makes the next start read the list before it trusts the presence. The gate and the refresh SHALL run on the runtime's wall clock, and a stored time in the future SHALL count as now, so a clock set back delays a tile's next write by at most its own wait. Frames SHALL render in a worker thread through the runtime's worker call; a stop SHALL end a render in progress, and nothing SHALL be pushed after the stop. A failed render SHALL send nothing, SHALL be no evidence about the device and SHALL be tried again after the wait above.

#### Scenario: A slow core at start
- **WHEN** the core's first sync is held
- **THEN** the module writes and removes nothing until it is answered, then pushes the sessions

#### Scenario: A core that serves a moment after a restart
- **WHEN** the runtime restarts while the status tile shows a session, and the core refuses the module's syncs for 3 s
- **THEN** the tile reads neither `FEED ?` nor anything else: the rows it shows are unchanged, so nothing is pushed

#### Scenario: A stop while a push is in flight
- **WHEN** a push reaches the cloud and its answer is lost, the module stops, the session turns idle, and the module starts again
- **THEN** the start reads the installation list and removes the tile

#### Scenario: A wall clock set back
- **WHEN** the wall clock is set back ten minutes just after a push, and a session changes
- **THEN** the change is pushed 15 s later, and the next refresh 10 minutes after that

#### Scenario: A restart
- **WHEN** the runtime restarts 5 s after a push, and a session changes after the restart
- **THEN** the restart pushes nothing, the change is pushed 15 s after the push before the restart, and the device record's revision keeps rising

#### Scenario: A render cancelled by the stop
- **WHEN** the module stops while its render worker never answers
- **THEN** the stop ends the worker, nothing is pushed, and no failure is logged; a worker that fails is logged once and sends nothing

### Requirement: Device record, commands and diagnostics

The module SHALL serve `device` through sync and publish the Tidbyt's record of kind `tidbyt`, using `device/2.2` when exact art is supported and `device/2.0` otherwise. On the cloud backend every capability SHALL be unsupported, desired, observed, last outcome and external control `unknown`, and `pending` 0, and "Tronbyt display controls" states what a server's record declares. Availability follows the selected backend's answers as this requirement states them for the cloud. Its `availability` SHALL be `unknown` until the cloud first answers, `available` once it accepted a write or listed the installations, `degraded` while it rate limits, refuses a request or answers with a server error, and `unavailable` while it does not answer or refuses the key or the device. `lastTransmission` SHALL record each push or removal the cloud accepted. A new revision SHALL be published only when availability or the last transmission changes, and its revision SHALL rise across restarts. On the cloud backend every general command to the Tidbyt SHALL be refused with `unsupported-capability`; one whose subject is another device never reaches the module, since the bus refuses it with `invalid-message` (`bunny-message-profile`, "A message's subject is its key's routing ID"). Sync SHALL serve the record as last committed, never a revision the database refused. A cloud that does not answer SHALL log one `device.unavailable` warning per outage, later failures as DEBUG summaries, and one `device.available` on recovery; a tile's refused calls and failed renders SHALL log one `operation.failed` per run of failures, and another when the cloud refuses the key or the device inside that run; a database that refuses commits SHALL log one `operation.failed` and one `operation.completed` per run, and the record SHALL be published again once a commit works; a fault of the module's own in a tile's evaluation SHALL log one `operation.failed` at ERROR per run of faults and one `operation.completed` when an evaluation completes again. Each cloud call that goes out SHALL have a `bunny.device.call` span, a call a hold keeps back SHALL have none, and no trace context SHALL reach the cloud.

#### Scenario: A cloud that does not answer at start
- **WHEN** the module starts while the simulated cloud never answers, and the cloud answers again ten minutes later
- **THEN** start finishes at once, the Tidbyt turns `unavailable` once the call's deadline passes, the module keeps trying with backoff and logs one warning and DEBUG summaries, and once the cloud answers it pushes, turns `available` and logs one recovery

#### Scenario: Nothing changes
- **WHEN** five minutes pass after a push with nothing new
- **THEN** no new device revision is published, every capability is unsupported, a power command is refused `unsupported-capability`, and a reader that names `bunny/modules/tidbyt` syncs the one record

#### Scenario: A database that refuses commits
- **WHEN** the module's database refuses its writes while a push changes the record
- **THEN** one `operation.failed` names `storage`, no record is published that did not commit, a reader's sync gets the record last committed, and once the database works the record is published and one `operation.completed` follows

#### Scenario: A fault of the module's own
- **WHEN** the core sends a session record the status view cannot read, for five minutes, and then a valid one
- **THEN** one `operation.failed` at ERROR names `internal`, and one `operation.completed` follows the first evaluation that completes

#### Scenario: A refused key inside a run of failures
- **WHEN** the cloud refuses a push as a bad request, then the next one for its key, and the module stays held for ten minutes
- **THEN** both refusals are logged, no further request goes out, and only the two requests that went out have device call spans

### Requirement: Golden frames decoded independently

The module's golden frames SHALL be byte-for-byte copies of the controller's, and each SHALL render from the module's views to its committed bytes. An independent libwebp decoder in Node (`sharp`) SHALL decode each golden to its recorded frame, pixel by pixel, with every pixel opaque. A corrupted golden SHALL fail the check.

#### Scenario: The goldens decode
- **WHEN** the golden test runs
- **THEN** each of the seven goldens decodes to its recorded 64x32 frame, and the status and now-playing goldens drawn from 2.0 records equal the runner's bytes

#### Scenario: A corrupted golden
- **WHEN** one bit of a golden's pixel data is flipped, a golden is truncated, or an expected frame is changed
- **THEN** the check reports the differing pixel or the failed decode

### Requirement: Simulated cloud

The module SHALL provide `SimulatedCloud`, the transport tests and disposable runs give it, which answers the background push, the removal and the installation list with the cloud's status codes, takes only its key and device, keeps its installations across runtime restarts and shows each installation's last frame as text rows. A test or run SHALL be able to take it offline, refuse connections, or answer the next calls with a status of its choice. The runtime's `--simulate` SHALL build the module with it, and the shipped factory SHALL give a simulated section that names the key's secret.

#### Scenario: Calls answered as the cloud does
- **WHEN** a connection pushes, lists and removes on the simulated cloud, with the right key, another key and another device
- **THEN** it shows what each installation was sent, lists and removes it, answers 401 for the other key and 404 for the other device, and records each call

### Requirement: Tidbyt storage uses SDK full-disk classification
The Tidbyt module SHALL classify storage errors with the SDK full-disk helper while preserving explicit `SdkError` codes. A wrapped SQLite `SQLITE_FULL` or filesystem `ENOSPC` SHALL retain the existing storage-capacity diagnostic and recovery behavior.

#### Scenario: Wrapped ENOSPC while persisting a tile
- **WHEN** tile persistence fails with an error caused by `ENOSPC`
- **THEN** the module records the existing WARN capacity diagnostic and recovers through its existing storage path

### Requirement: Selected Tronbyt backend

A section with `backend: "tronbyt"` SHALL name `tronbyt: {url, deviceId, minIntervalMs?, refreshMs?}`: the server's origin with no credentials, path, query or fragment, over `https`, or over `http` only to a loopback, private or single-label host or a `.local`, `.internal`, `.lan` or `.home.arpa` name; a device ID of 1 to 128 letters, digits, underscores or hyphens; and a gate and refresh of 1 s to a day, which default to the cloud's 15 s and 10 minutes. The module SHALL build exactly one connection in a run, with no failover to the other backend. Each push SHALL state `background` and name its installation, and SHALL never be anonymous. Presence SHALL be read by asking for the installation by name. A 404 `App not found` SHALL count as no such installation, and any other 404 as an unknown device. An all-digit installation SHALL be refused on this backend, because the server resolves its own numeric IDs first. The cloud's gate and refresh SHALL NOT be configurable.

#### Scenario: Identical frames through both backends
- **WHEN** the same sessions and playback reach the module on the simulated cloud and on the simulated server
- **THEN** each installation shows the same picture, the server's took a named background push, and no anonymous push was made

#### Scenario: A section naming both backends
- **WHEN** a section selects one backend and carries the other's settings
- **THEN** it is refused with `invalid-request` and a fixed detail that repeats no value

#### Scenario: A public host over plain http
- **WHEN** a section names `http://` with a public host, since each request carries the key
- **THEN** it is refused

#### Scenario: A tile already gone
- **WHEN** a tile is removed and the server answers 404 `App not found`
- **THEN** the tile counts as removed, while `Device not found` makes the Tidbyt `unavailable`

#### Scenario: A background push the server's device loop may not see
- **WHEN** a background push is answered with success
- **THEN** the connection sends one empty `PATCH` of that installation, so the server's loop for a connected device reloads its installations, and nothing on the device changes; an interrupting push sends none, because it reloads them itself

#### Scenario: A reload that fails
- **WHEN** that `PATCH` fails or goes unanswered
- **THEN** the write is `uncertain` however the `PATCH` ended, since the frame reached the server, so the tile's stored presence becomes unknown and the writer retries at its backoff; a refusal of this `PATCH` sets no hold, and the next push's own refusal does

### Requirement: Tronbyt display controls

The Tronbyt backend's record SHALL declare brightness from 0 to 100, the native modes `rotation`, `interrupt`, `pin-status`, `hide-status` and, with a now-playing tile, `pin-now-playing` and `hide-now-playing`, and moments as "Tronbyt moments" states, and every other capability unsupported. It SHALL answer `brightness-set` and `device-mode-set` as tracked commands: stored before accepted, one write in the queue's turn behind its holds, never sent again, with an outcome stored with the record it changes and at most `transmitted` evidence; `observed` SHALL stay unknown. A repeat of an accepted command SHALL change nothing. Brightness SHALL scale its percent to the server's Gen 1 ceiling. `interrupt` SHALL make a tile's pushes interrupt the display. `hide-<tile>` SHALL remove that tile and write it no frame until another mode. `pin-<tile>` SHALL pin that tile while it stands and leave the rotation when it does not, following the tile across a removal and a new server ID. Mode and brightness SHALL survive a restart. A command a stop or a crash left without a stored outcome SHALL be reported at the next start, `uncertain` when its write may have begun and `failed` with `cancelled` otherwise, and never run again; a mode command whose write may have begun SHALL leave the pin unknown, so it is written again for the current mode. A command whose begun write cannot be stored SHALL end `failed` with no effect and say nothing about the server.

#### Scenario: An unanswered command
- **WHEN** a brightness write goes out and its answer is lost
- **THEN** its outcome is `uncertain` with evidence `none`, and it is not sent again

#### Scenario: A pinned tile that leaves and returns
- **WHEN** a pinned status tile is removed, then pushed again under a new server ID
- **THEN** the pin is cleared with the removal and set on the new ID

#### Scenario: The cloud backend
- **WHEN** a command reaches the module on the cloud backend
- **THEN** it is refused with `unsupported-capability`, and the record declares nothing

### Requirement: Backend handoff

The module SHALL record which backend its stored tiles belong to. When a start selects another, it SHALL drop the tiles' memory and the display's stored state, report a write the old writer left uncertain once, settle commands left without an outcome, and write the current frame fresh on the new backend once its gate allows, reading presence first where a removal needs it. No frame SHALL be stored or replayed, and the old backend SHALL hear nothing more. On a server, the pin SHALL start unknown, so the first evaluation clears any pin it holds, a manual one included. If the database refuses a handoff, that run SHALL write nothing and the next start SHALL hand off again. A refusal when no handoff is needed SHALL leave the tiles writing. A database from before this record SHALL count as the cloud's, so an upgrade on the cloud pushes nothing while a tile stands. Renaming the device SHALL keep the backend and the display's stored state.

#### Scenario: From the cloud to a server with a write under way
- **WHEN** the module stops during a cloud push that never answered, and starts selecting a server
- **THEN** one `uncertain-result` record and one completed `setup` record appear, the server takes a fresh write of the current state, and the cloud hears nothing more

#### Scenario: A return to a server that holds a pin
- **WHEN** a section returns to a server whose tile is still pinned
- **THEN** the first evaluation clears the pin, and the record shows `rotation`

#### Scenario: A handoff the database refuses
- **WHEN** the database refuses a write during a handoff
- **THEN** a `setup` failure is logged, nothing goes out in that run, and the next start hands off

#### Scenario: Back to the cloud
- **WHEN** a section returns to the cloud
- **THEN** the tiles are written fresh, the controls are refused again and the record shows no mode

### Requirement: Simulated Tronbyt server

The module SHALL provide `SimulatedTronbyt` beside `SimulatedCloud`, answering as a disposable real server did: server-generated IDs in the list, by-name lookup and removal, plain-text 404s, `background` defaulting to false, an anonymous-push count, brightness stored unchecked, a device read that names its pin, a pin that outlives its installation and an unpin that clears only that installation's own pin. It SHALL offer the same faults as the simulated cloud. An optional test SHALL run the same calls against a real server named by environment variables, and skip otherwise.

#### Scenario: The list a connected device is served from
- **WHEN** a background push creates an installation while the simulated server's `served` list is empty
- **THEN** that list omits it until a delete, a `PATCH` or an interrupting push reloads it

#### Scenario: The optional check without a server
- **WHEN** the module's tests run with no server named
- **THEN** the real-server test is skipped and nothing leaves the host

#### Scenario: Registered disposable Tronbyt route
- **WHEN** a disposable runtime selects the synthetic Tronbyt section
- **THEN** its registered transport reaches only the simulated server, exposes animated frame and timing evidence, and exercises the real module commands, while the existing cloud section retains its behavior and unknown URLs cannot reach a real transport

### Requirement: Tronbyt moments

The Tronbyt backend's record SHALL declare `moments` with the moods `celebrate`, `setback` and `reminder`, a maximum duration of 60 s and `coversStatus` true, and SHALL answer `moment-play/2.0` and `moment-play/2.1` as tracked commands. Its `moments.art` SHALL declare PNG and GIF staging up to 160 KiB for the bounded art profile below. On the cloud backend `moment-play` SHALL stay refused with `unsupported-capability`, and the capability unsupported.

A moment SHALL be refused before anything is stored or sent when its mood or duration is not declared (`unsupported-capability`), its start window has passed (`invalid-state`), a command or another moment is in hand (`capacity`), an earlier takeover may still stand (`unavailable`), its moment ID was accepted before, or it is blocked (`invalid-state`). A missed start SHALL be recorded as an owner refusal with no effect, with a detail explaining the missed window. A moment SHALL be blocked while any session has attention, while the sessions' copy does not follow its owner, while the display's mode pins a tile, and, when it may not cover status, while a status tile stands in the rotation. It SHALL be checked again when its start comes and whenever the sessions change.

An accepted moment SHALL obtain its frame once, through a replaceable picture function that is a mood card by default; a failure, or 30 s without a frame, SHALL end it `failed` with nothing sent, and the module's stop SHALL NOT wait for it. At its start it SHALL take one turn of the queue: read the server's pin, and if one stands write nothing and end `failed` with `invalid-state`; otherwise push the frame in the foreground to an installation only moments use, then pin that installation. It SHALL hold for its duration, and for 30 s when that is shorter. It SHALL then release in a later turn: an unpin the server applies only if that installation holds the pin, then a deletion. The moment SHALL change no mode, no configuration revision and no stored display state, and no tile's push SHALL interrupt the display once its takeover's turn is queued, until it ends early or its outcome is stored.

Attention, a lost sessions copy or, for a moment that may not cover status, a status tile SHALL end a moment at once, and an accepted brightness or mode command SHALL end it. The outcome SHALL follow the release: `succeeded` with `transmitted` when it held for its time; `failed` with `cancelled` and `transmitted` when it ended early after its frame went out; `failed` with `none` when it ended before anything went out, with `cancelled` for a later command and `invalid-state` for what it yielded to. Evidence SHALL NOT exceed `transmitted`, and `observed` SHALL stay unknown. No write SHALL be sent again. A push or pin without a definite answer, or a release that did not succeed, SHALL be `uncertain`.

The module SHALL store no mood frame or replayable moment; separately staged art remains private media. It SHALL NOT resume or replay a moment after a stop or a crash; its ID SHALL stay spent, and the next start SHALL report it as unfinished commands are reported. A durable mark SHALL be set before the takeover's first request and cleared when a release is answered. While it stands and no moment is in hand, whatever other commands are pending, the module SHALL send a fresh release at a tile's next evaluation, at most once per the pin's 60 s retry wait and behind the queue's holds, log one `operation.failed` per run of failed releases and one `operation.completed` when one works, and refuse new moments.

#### Scenario: A moment on an idle display
- **WHEN** an idle Tronbyt display takes a 45 s `celebrate` moment
- **THEN** a foreground push and a pin go out once, the pin stands for 45 s, then the pin and the installation go, the tiles remain, and the outcome is `succeeded` with `transmitted`

#### Scenario: Attention arrives
- **WHEN** a session raises attention during a hold
- **THEN** the release goes out without waiting for the hold's end, and the outcome is `failed` with `cancelled` and `transmitted`

#### Scenario: A pin the owner set
- **WHEN** the mode pins a tile, or a pin stands on the server, or one is set there during the hold
- **THEN** the mode refuses the moment, the server's pin makes it end with nothing written, and a pin set during the hold survives the release

#### Scenario: A short and a long request
- **WHEN** a moment asks for 3 s, or for 61 s
- **THEN** the first holds for 30 s, and the second is refused with `unsupported-capability`

#### Scenario: A restart during a hold
- **WHEN** the module stops while a takeover stands, and starts again
- **THEN** the first evaluation releases it, the moment is reported `uncertain`, its frame is not pushed again, and its ID is refused if asked for again

#### Scenario: A release that fails
- **WHEN** the release gets a server error
- **THEN** the outcome is `uncertain`, new moments are refused with `unavailable`, and a fresh release goes out after the retry wait, with no second outcome

#### Scenario: A supplied picture
- **WHEN** the module is given a picture function, and it answers a frame or rejects
- **THEN** that exact frame goes out, or the moment ends `failed` with nothing sent

#### Scenario: Exact art survives expiry during an admitted moment
- **WHEN** a core-issued moment names a valid staged composition and that copy expires or is staged again during its hold
- **THEN** the moment uses its originally admitted bytes throughout, follows the existing takeover and release rules, and is never replaced by its mood

#### Scenario: Refused exact art
- **WHEN** a moment names missing or lapsed art, comes from a source other than the core, or targets the cloud backend
- **THEN** it is refused before display effects with the applicable not-found, forbidden or unsupported-capability error and no mood fallback

### Requirement: Private bounded art staging

The Tronbyt-backed module SHALL accept core-issued `art-stage/2.0` for exact 64×32 PNG stills and GIF animations up to 160 KiB. It SHALL accept at most 20 frames, animated delays of 100–800 ms and at most 16 s per loop, validating actual frames and timing against declared metadata. It SHALL encode every composited frame without dropping duplicate frames, as lossless WebP up to 160 KiB, with transparency flattened onto black. Unsupported profiles, malformed data, wrong hashes, metadata mismatches and oversized input or output SHALL be refused before any server write. Staging SHALL have no display effect and SHALL complete only after its private copy and outcome are committed. Playback thumbnail limits SHALL remain unchanged.

The module SHALL keep up to 64 valid copies without evicting a valid one to make space. A composition ID with the same bytes SHALL reuse the copy and renew its lifetime; different bytes under a held ID SHALL be refused. Expired copies SHALL not be admitted for new use. A stage or selection duplicate SHALL return its existing result without a second mutation, including after restart. A stop or failed commit SHALL not produce a successful preparation receipt.

#### Scenario: Still and animation qualification
- **WHEN** accepted fixtures include a still, distinct animation frames, duplicate frames, transparency and disposal changes
- **THEN** independent decoding of the stored WebP confirms every composited pixel, frame count and delay, and staging causes no server push

#### Scenario: Refused media and full storage
- **WHEN** a stage exceeds its bounds, disagrees with its bytes, is malformed, conflicts with an immutable copy or has no free slot
- **THEN** it is refused truthfully without a server effect or deletion of another valid copy

#### Scenario: Private reopen and preview
- **WHEN** the module restarts after staging and an authenticated reader opens the copy's content reference
- **THEN** the exact prepared WebP and declared profile remain inspectable, while private server addresses, native installation IDs and credentials are absent from shared metadata

### Requirement: Ambient art in the background rotation

The Tronbyt-backed module SHALL accept core-issued `art-ambient-set/2.0` to select a valid staged composition or none. Selection SHALL be durable and report observed local state separately from server transmission. The ambient tile SHALL use the existing device queue and cadence and SHALL always push in the background, even in interrupt mode. Attention and stale session evidence SHALL suppress the tile; module pins or an unknown or active server pin SHALL prevent ambient mutations that could replace pinned content. Selection SHALL remain saved while suppressed. Once eligible, only the latest selection SHALL be presented; stale queued work SHALL not resurrect previous art. Expired selection SHALL cease presentation through the same queue. Failed or uncertain writes/removals SHALL preserve their actual presence and effect evidence and existing holds; no receipt SHALL claim optical display observation.

#### Scenario: Background art under interrupt mode
- **WHEN** ambient art is selected while the display's mode is interrupt
- **THEN** its push remains background, neither creates a pin nor interrupts another tile, and selection success is distinct from transmission

#### Scenario: Attention, pins and superseded work
- **WHEN** attention or a manual pin arrives while ambient work waits, and selection changes or clears
- **THEN** the old push does not run later, current pin ownership is preserved, and the latest eligible state is applied through the queue

#### Scenario: Uncertain removal and restart
- **WHEN** attention suppresses ambient art but removal is held or loses its answer, then the runtime restarts
- **THEN** the saved selection remains separate from uncertain installation presence, the current suppression remains effective and only the latest eligible state can be written

### Requirement: Exact Tidbyt art can carry a deterministic forecast notice
A Tidbyt backend SHALL declare rain-notice support only when its art moment renderer can show a fixed readable forecast annotation beside the exact saved art on 64×32. A notice-bearing moment SHALL require the declared capability, valid bounded notice data and evidence valid through its latest permitted start and intended hold, rechecked before a delayed first write. The renderer SHALL reserve enough high-contrast text area to distinguish forecast and chance/likely rain with its hour, fit the unchanged decorative composition separately, and never interpret provider or caller free text as a fact. Existing pin, attention, mode, start-window, one-writer and current-base return protections SHALL apply unchanged.

#### Scenario: A supported forecast appearance
- **WHEN** a qualified art-capable backend accepts the default 30-second exact art moment with chance-of-rain evidence valid through that hold
- **THEN** native-size rendered frames show a readable forecast/chance label outside the fitted image, the staged composition hash remains unchanged and the normal moment release returns to the current base

#### Scenario: The target or evidence cannot support the notice
- **WHEN** the backend lacks notice support, the notice is malformed/stale, or a pin/attention state blocks the moment
- **THEN** it returns the appropriate typed refusal or failed outcome without showing an unlabelled replacement or bypassing the current writer

#### Scenario: Transport consumes the forecast hold
- **WHEN** a slow upload or push consumes the remaining notice validity after effects begin
- **THEN** the existing owner caps its hold at source stale time or forecast end and reports an interrupted/cancelled attempt rather than completion of the full requested duration
- **AND** current-base restoration retains its own failed or uncertain evidence without resend or a claim that physical pixels cleared
