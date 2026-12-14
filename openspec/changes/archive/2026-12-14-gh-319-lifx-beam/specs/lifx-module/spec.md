## MODIFIED Requirements

### Requirement: Configured bulbs and qualified controls

The LIFX module SHALL be a runtime module named `lifx`, written for module API `1.1` and importing only the SDK and the contracts packages. Its `configure` SHALL accept 1 to 32 bulbs, each with a routing ID and a unicast IPv4 address, distinct from the others, optional model evidence, optional status caps (integers 1 to 100, defaults 50 and 20) and an optional `initialMode` of `work`, `quiet` or `free`, plus `timeoutMs` (10 to 5000, default 500), `retries` (0 to 3, default 1) and `maxPending` (1 to 32, default 8), and SHALL name the bulbs' IDs as its devices. It SHALL refuse anything else with `invalid-request` and fixed text that repeats no value from the section. The module SHALL qualify vendor 1 on firmware 2.90 for product 27 (A19) and product 38 (Beam) only. It SHALL reserve native modes and automatic status for the A19. Any other bulb SHALL be listed with no controls and never reached. No message, log record, health entry or error body SHALL carry a bulb's address. The optional legacy conversion SHALL turn the old local controller host's `lifx` block and its `modes/` folder into the module's section: every bulb keeps its address and model evidence, a qualified A19 keeps its mode as `initialMode`, a bulb keeps its status caps only when the block configured the status feed too, the queue bounds carry over, a device ID that is not a routing ID is renamed and reported, and the result passes the module's own `configure`. Reading the old mode files SHALL keep the old controller's fail-closed rules: a linked file, a folder or file others can read, a missing file or invalid JSON reads as Free.

#### Scenario: A valid section
- **WHEN** the runtime's check reads a section with the qualified pendant and the unqualified Beam
- **THEN** it accepts the section, the module's devices are the two IDs, and the defaults apply

#### Scenario: A malformed section
- **WHEN** a section has no bulbs, 33 bulbs, an unknown member, an ID that is not a routing ID, a hostname or broadcast address, a repeated ID or address, a cap of 0, an unknown mode, negative evidence or a bound out of range
- **THEN** each is refused with `invalid-request`, and no refusal's detail holds an address

#### Scenario: The conversion keeps every bulb's address and mode
- **WHEN** the conversion reads an old block with a status feed and four bulbs, and a `modes/` folder holding Work and Quiet for two of them
- **THEN** each bulb keeps its address and evidence, the qualified bulbs start in `work`, `quiet` and `free`, the unqualified Beam has no mode, only the bulb with a status block keeps its caps, `Desk_Lamp` becomes `desk-lamp` and is reported, and the module's `configure` accepts the section

#### Scenario: Unsafe old mode files
- **WHEN** a mode file is a link, holds an unknown mode or invalid JSON, or is missing, or the folder is group-readable
- **THEN** that bulb's mode reads as Free

### Requirement: Device records

For each configured bulb the module SHALL publish a `device/2.0` record of kind `lifx` on `bunny.state.device.<id>` and a versioned `lifx-light` record (2.2 for a qualified Beam, 2.0 otherwise) of its color capabilities and last reading on `bunny.state.lifx-light.<id>`, and serve both families through sync, giving each sync only the families it names. A qualified A19's record SHALL list power, brightness and the native modes `work`, `quiet` and `free`, and its color record color and 1500 to 9000 K; an unqualified bulb's records SHALL list nothing supported. The record SHALL keep `pendingKinds` in step with `pending`, set `lastTransmission` for every acknowledged write, the module's own status paints included, take observed power and brightness only from a LightGet answer, and report a bulb the module cannot reach as `unavailable`. The bulbs' generation SHALL change epoch at every start, and each accepted command SHALL move the bulb's configuration revision.

#### Scenario: Records after start
- **WHEN** the module starts with the qualified pendant and the unqualified Beam
- **THEN** the pendant's record is `available`, in `free`, with an observation from one LightGet, and its color record lists color and temperature; the unqualified Beam's record lists no controls and stays `unknown`, and no message or record carries an address

#### Scenario: A sync of one family
- **WHEN** a part syncs only `device`
- **THEN** the module serves the device records alone

### Requirement: One queue and one writer lease per bulb

Each qualified bulb whose writer lease the module holds SHALL have one queue, the only path to it: one job at a time, at most `maxPending` jobs waiting or running, reservations included, and a LightGet before color, temperature and A19 brightness writes and a complete extended zone read before Beam brightness writes. The module SHALL take each bulb's lease at start as an exclusive transaction on its own file in the module's private folder, refusing a second holder in another process or in the same one, and release it at stop. A bulb whose lease it cannot take SHALL be `unavailable` until the next start, refuse its commands and never be reached, while the module runs on, and the start SHALL log the reason: `busy` for another holder, `unauthorized` for a lease folder or file that is not private, `unavailable` for one that could not be opened. An attempt's deadline and the queue's close SHALL abort the transport's call and wait for the transport to end it. Stopping the module SHALL close each queue: what waits resolves `cancelled` without sending anything, the call in flight is aborted, and the stop SHALL wait for it to end and for the outcomes to commit before the database closes, and only then release the leases.

#### Scenario: A held lease
- **WHEN** another holder in the same process, or a child process, has the pendant's lease while the module starts
- **THEN** the module runs, logs one startup record with reason `busy`, refuses a command to the pendant with `unavailable` and "another writer holds the bulb", reports it `unavailable` and never reaches it; after the holder releases the lease or its process is killed, the next start takes it

#### Scenario: A second take in the same process
- **WHEN** the module holds a bulb's lease and the same process tries to take it again
- **THEN** that take is refused `busy`, and a child process still cannot take the lease

#### Scenario: A lease that is not private or cannot be opened
- **WHEN** the lease folder is group-readable, or a directory stands in the lease file's place
- **THEN** the bulb is `unavailable`, its commands are refused with "the bulb's lease is not private" or "the module could not open the bulb's lease", and the start logs the reason `unauthorized` or `unavailable`

#### Scenario: A stop with a call in flight
- **WHEN** the module stops while a write is in flight and its transport ends the call only later
- **THEN** the bulb's lease stays held until the call ended, and the write's `uncertain` outcome, stored during the stop, goes out at the next start

#### Scenario: The queue's bounds
- **WHEN** a write is in flight with retries pending, more jobs queue behind it, and the queue closes
- **THEN** one exchange runs at a time, a full queue admits nothing more, and every waiting job resolves `cancelled` with no packet

### Requirement: Automatic agent status

The module SHALL sync the core's `session` family and paint each qualified A19 that has status caps from `highestStatus` over its copy, with no acknowledging-consumer filter, so that any consumer's acknowledgment retires `done`. A paint SHALL be one absolute, zero-duration LightSetColor through the bulb's queue, with no LightGet and no change to power. Work SHALL paint the status at the brightness cap; Quiet SHALL paint only attention, at the quiet cap; Free SHALL never paint. The module SHALL paint only when a bulb's shown key changes, never for an unchanged or newer record of the same status, a read or a timer, and SHALL advance the key whatever the paint's result. Entering a mode SHALL reset the key. While the copy has not synced, or after it fails, the status SHALL be `unknown`, which paints nothing, and the module SHALL sync again after 1 s, doubling to 60 s. The key SHALL be kept in the module's SQLite file, so a restart paints nothing while the status stands.

#### Scenario: Status colors
- **WHEN** a session is working, waits for an approval, has a finished turn nobody acknowledged, or none is outstanding, and the pendant enters Work
- **THEN** it paints the shared status color, or warm white 2700 K at no saturation for idle, at the 50% cap, once

#### Scenario: Transitions only
- **WHEN** the core publishes the same status again, newer evidence of it, or a reader reads the bulb, and the LIFX app changes its color
- **THEN** nothing paints until the status changes, which paints once over what the app left

#### Scenario: Quiet and Free
- **WHEN** the pendant is in Quiet and a session raises attention, then another works, then the first is idle; and when it is in Free while sessions change
- **THEN** Quiet paints attention once at its cap and nothing else, and Free paints nothing; returning to Work paints the current status once

#### Scenario: An unsynced copy
- **WHEN** the core does not serve sessions while the pendant is in Work, and later serves them
- **THEN** nothing paints while the status is unknown, one record marks the lost feed, and once synced the current status paints and one record marks the recovery

#### Scenario: A copy that ends after it synced
- **WHEN** the module's copy of the sessions overflows and the core refuses its new sync, and the pendant then enters Work
- **THEN** nothing paints from the sessions the copy last held, one record marks the lost feed, and once the core serves again the current status paints

#### Scenario: A restart
- **WHEN** the runtime restarts while the status stands, and again after it changed while the module was stopped
- **THEN** the first restart writes nothing to the bulb, and the second paints once

#### Scenario: An offline bulb and a full queue
- **WHEN** one of two status bulbs does not answer, or the pendant's queue is full when the status changes
- **THEN** the other bulb paints, the failed paint is not repeated while the status stands, the next transition paints both, and a paint that found the queue full is never sent

### Requirement: Reaching bulbs under policy A

The module's start SHALL open only local resources and SHALL NOT wait on a bulb. It SHALL then read each qualified bulb once with a LightGet and, for a qualified Beam, a zone count from the extended zone response, and SHALL never write to a bulb at start. A bulb that does not answer SHALL be `unavailable`, never a module failure, and the module SHALL read it again after 30 s, doubling to 5 minutes, until it answers. Each sync of the module's records SHALL start one LightGet for a qualified bulb whose reading is missing or at least 30 s old, an unavailable bulb included, at most one per bulb every 30 s counting the probe's reads, so a bulb that came back shows `available` within 30 s of a reader's sync. Apart from the start's read and the probe of an unavailable bulb, nothing SHALL read a bulb while nothing reads its records. An outage SHALL log one `device.unavailable` warning and one `device.available` recovery, with later failures summarized at DEBUG at most once a minute. A read SHALL publish only the records it changes: the device record when the bulb's availability, power or brightness changed, the color record when its hue, saturation, brightness, kelvin or zone count changed; a read that finds the bulb as it was, or an unanswered read of a bulb already `unavailable`, SHALL publish nothing, and a sync SHALL serve each record as it was last published.

#### Scenario: A bulb unreachable at start
- **WHEN** the module starts while the pendant never answers, and the pendant comes back after half an hour
- **THEN** the start finishes, the record shows `unavailable`, the reads repeat with a doubling wait, one warning and one recovery are logged, and the record shows `available` once the pendant answers

#### Scenario: Reading on demand
- **WHEN** a part syncs the records while the reading is fresh, twice once it is stale, and again after five idle minutes
- **THEN** a fresh reading starts no read, a stale one starts one read however often it is read, nothing reads the pendant while nothing reads its records, and the unqualified Beam is never read

#### Scenario: Reads that change nothing
- **WHEN** three on-demand reads find the pendant as it was, then the LIFX app changes its hue, then it drops off the network and is read on demand and by its probe for ten minutes
- **THEN** the three reads publish nothing and a sync serves the last published record, the hue change republishes only the color record, and after the one record that says the pendant is unavailable no read publishes anything

#### Scenario: A bulb that comes back
- **WHEN** the pendant comes back ten minutes into an outage, and a reader syncs the records every 10 s
- **THEN** the pendant shows `available` within 30 s of the first sync, before its next probe

#### Scenario: The kit's policy A check
- **WHEN** the module test kit starts the module with bulbs that never answer
- **THEN** the start finishes within 1000 ms and the module publishes the pendant's record as `unavailable`

### Requirement: Simulated bulbs and acceptance tiers

`SimulatedLifx` SHALL answer the LightGet, LightSetColor, DeviceSetPower and extended zone packets as bulbs would, keep their state across a runtime restart, and let a test take a bulb off the network, lose its next acknowledgment or change it as the LIFX app would; it SHALL reach no bulb. The module SHALL pass the module test kit with its section, its accepted and refused commands, its served and copied families, and policy A's check. The runtime's scenario catalog SHALL hold `lifx-bulbs`, which the in-memory harness runs on both transports and a disposable run plays with the supervisor's simulated bulbs reached over the runtime child's IPC channel: the pendant follows the core's sessions in Work, painting once per change; a restart writes nothing to it; Free never paints it; a color command reaches it; switched off at the wall it shows `unavailable` and a command to it ends `uncertain` in the inbox; and the unqualified Beam refuses commands with `unsupported-capability` and gets no packet.

#### Scenario: Tier 1
- **WHEN** `npm run test:runtime:scenarios:built` runs the `lifx-bulbs` scenario in process and through the edge
- **THEN** every step passes and every message follows profile 2.0

#### Scenario: Tier 2
- **WHEN** a reviewer starts a disposable run with `--scenario lifx-bulbs` and captures `scenario-lifx-bulbs`
- **THEN** the capture passes every step and the run's boundary checks

## ADDED Requirements

### Requirement: Manual Beam controls

The qualified Beam SHALL offer power, brightness, color and 1500 to 9000 K in the runtime dashboard and MCP device lookup. Its light capabilities SHALL report multizone and the last complete zone count, unknown until read. It SHALL refuse native modes and never paint status. All commands use its existing queue, lease, expiry, admission and outcome rules.

#### Scenario: Manual control only
- **WHEN** the qualified Beam answers with 61 zones and status changes
- **THEN** its light record reports 61 zones, all four manual controls are available and the status change sends no write

#### Scenario: A mixed pattern
- **WHEN** brightness changes
- **THEN** one queue turn reads all zones and applies one immediate extended update scaling each brightness relative to the peak, preserving hue, saturation and kelvin and assigning the requested level to each zone if every zone was dark

#### Scenario: Incomplete reading or lost acknowledgment
- **WHEN** the zone reply is absent, incomplete, malformed or exceeds 82 zones
- **THEN** the command fails before any write, and an extended write sent after a valid read but left unacknowledged instead ends uncertain

#### Scenario: Whole-light control
- **WHEN** the operator selects power, color or temperature
- **THEN** power affects the whole light and a color or temperature command sets a single color across the Beam without turning it on
