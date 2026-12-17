# Shared event contract Specification

## Purpose

Define a language-neutral shared event profile and reference delivery rules without replacing existing runtime contracts or claiming deployed transport guarantees.

## Requirements

### Requirement: Versioned bounded event profile

The contract SHALL define a CloudEvents 1.0 structured JSON profile with required identity, source, event type, profile/schema/content metadata and a registered typed payload. It SHALL reject unknown versions, fields, incompatible type/payload/source-class combinations and inputs exceeding declared byte/depth/node bounds. TypeScript and Python SHALL process the same valid and invalid fixtures with identical outcomes.

#### Scenario: Unsupported or excluded data
- **WHEN** an input has an unsupported schema, an undeclared field or a credential/content field
- **THEN** both validators reject it with a fixed safe error and no side effect

#### Scenario: Cross-language numeric limits
- **WHEN** payload revisions range through the nonnegative safe-integer maximum
- **THEN** both validators preserve that range without representing revisions as CloudEvents integer context attributes

### Requirement: Qualified evidence and stable retry identity

Event identity SHALL be the source-qualified record identity retained across retries. Correlation and causation SHALL distinguish unknown from qualified references. Known occurrence time SHALL remain separate from observation and receipt time; unknown order SHALL remain unknown. Known order SHALL name its authority, epoch and bounded safe-integer sequence. A local record ID SHALL NOT manufacture native provider identity or order.

#### Scenario: Unordered provider observation
- **WHEN** a source adapter assigns a record ID to a hook lacking qualified native identity or order
- **THEN** the reference preserves unknown native identity/order and does not infer occurrence time from receipt

#### Scenario: Retry versus independent event
- **WHEN** an identical record is delivered again with the same source and ID
- **THEN** the reference identifies a duplicate within its declared deduplication scope, while different content for that identity is a conflict

### Requirement: Distinct delivery classes

Current-state delivery SHALL permit coalescing and recover from an authoritative latest snapshot. Recoverable actionable notification delivery SHALL begin only after confirmed durable acceptance, tolerate duplicates and distinguish delivery acknowledgment, human handling and explicit expiry. Live-only effects SHALL require a valid time window and SHALL NOT replay after restart/reconnect. Policies SHALL name finite capacity, saturation, retries, deduplication scope and observable pending/failed outcomes; no rule SHALL promise exactly-once delivery or lossless hook capture.

#### Scenario: Snapshot recovery
- **WHEN** a status cursor is lost or a consumer reconnects
- **THEN** recovery reads current state and neither reconstructs complete history nor replays device effects

#### Scenario: Durable notification boundary
- **WHEN** upstream capture is unconfirmed or an accepting commit has failed or is ambiguous
- **THEN** recoverable delivery is not claimed; a confirmed accepted item remains recoverable until handled or explicitly expired under its owning policy

#### Scenario: Delivery acknowledgment is not human handling
- **WHEN** a notification consumer acknowledges transport delivery
- **THEN** the reference does not mark the notification read or handled and retains its recovery obligation

#### Scenario: Expired effect
- **WHEN** an effect is outside its validity window or encountered during historical recovery
- **THEN** no new effect is authorized

### Requirement: Staged compatibility and ownership

The profile SHALL preserve released lifecycle/controller bytes and distinguish commands, committed state, observations, request outcomes and physical evidence. The interface inventory SHALL identify producer/consumer ownership, schema/version, authority, ordering, bounds, delivery/recovery and adoption classification for every scoped current interface. Hooks SHALL remain bounded and fail open; slow consumers SHALL NOT block intake or healthy consumers. A schema SHALL NOT substitute for authentication, source authorization, the state owner or designated device queues.

#### Scenario: Existing consumer
- **WHEN** an existing lifecycle, snapshot or controller consumer validates its released contract
- **THEN** adding the event profile does not replace that artifact or change its accepted wire input

#### Scenario: Independent outcomes
- **WHEN** one controller reports a transmission and another fails
- **THEN** neither outcome changes the other or establishes visible physical success

### Requirement: Notification recovery assessment

The source definition SHALL assess current retained-notice storage, acknowledgment, capacity, session removal and snapshot recovery. It SHALL return a concrete refinement proposal covering supported sources, retention/expiry, acknowledgment, capacity and recovery, explicitly leaving future policy choices and implementation to their owner.

#### Scenario: Existing notice disappears with session
- **WHEN** current session expiry or accepted runtime retirement removes retained notices
- **THEN** the assessment identifies the limit rather than describing those notices as a general recoverable actionable-notification service

### Requirement: Lighting layout metadata families

Profile 2.0 SHALL define `lighting-layout` state and `lighting-layout-set` command families for the core's private lighting composition. The state SHALL identify its entity and revision and carry bounded room definitions, device-to-room assignments, per-view custom groups and Home selections. The command SHALL identify the request, require an expected revision and carry the complete replacement layout. Version 2.1 SHALL add an optional `plugs` list on a group, naming each member that is a plug with the module that owns it; a group's `devices` SHALL still list every member. Each plug entry SHALL name one of its own group's devices, appear once and belong to a Home group. The 2.0 schema SHALL remain unchanged, the core SHALL publish 2.1, and `lighting-layout-set/2.0` SHALL accept the 2.1 layout as an additive optional field. Closed schemas and semantic validation SHALL reject duplicate identities, invalid references, excessive membership and malformed values. These families SHALL contain no device addresses, credentials or executable behavior.

#### Scenario: Valid saved composition
- **WHEN** a current layout and a correctly guarded replacement command are validated
- **THEN** both use profile 2.0, the core is the single state owner, and the command describes metadata only

#### Scenario: Invalid replacement layout
- **WHEN** a replacement has duplicate room/group identities, invalid room references, overlapping same-view group membership or an undeclared field
- **THEN** validation refuses it before a save or device effect

#### Scenario: A Home group with a plug
- **WHEN** a layout names a plug member of a Home group in its `plugs`
- **THEN** 2.1 and the set command accept it, 2.0 rejects it, and a plug entry outside its group's devices, listed twice, owned by a non-module source or on a brand group is refused

### Requirement: Playback layout metadata families

Profile 2.0 SHALL define core-owned playback-layout state and playback-layout-set command families for bounded explicit music-card placements. State SHALL identify the playback layout and its revision and carry bounded logical playback IDs and room IDs. The command SHALL identify its request, require an expected revision and carry the complete replacement placement metadata. Closed schemas and semantic validation SHALL reject duplicate identities, duplicate room membership, malformed IDs and excessive membership. These families SHALL contain no room names, speaker addresses, credentials, media or executable behavior. Saves SHALL use operator authority, expiry and revision guards and commit private state with its tracked outcome before publication. Layout outcomes SHALL establish metadata effects only, never audio routing or playback effects, and an uncertain command SHALL never be replayed.

#### Scenario: Valid placement and conflicting replacement
- **WHEN** an authorized current-revision replacement is admitted, followed by an obsolete-revision replacement
- **THEN** only the first layout commits with its outcome, the obsolete request is refused revision-conflict, and neither sends a playback command

#### Scenario: Invalid or interrupted placement
- **WHEN** a request contains invalid or duplicate membership, lacks operator admission, expires before saving or fails storage before commit
- **THEN** the existing typed refusal leaves committed state unchanged; a lost reply retains uncertainty until reconciled and never causes automatic resend

### Requirement: Claude question dialog observations

The lifecycle family SHALL carry the Claude question discriminator in version 2.5 on a question without a request ID or a root resolution with a known turn and tool-use ID. Only the matching Claude producer SHALL publish these through the gateway. Older versions SHALL keep their existing closed payloads.

#### Scenario: Closed evidence
- **WHEN** a producer publishes a question dialog under another provider, another producer's identity or an older version, supplies an unknown resolution ID, or includes a tool input
- **THEN** the edge refuses the observation. A qualified matching observation reaches the core through the existing SDK.

### Requirement: Desktop metadata family

The contract SHALL register the `desktop-metadata` occurrence family (Hub #567): type `org.bunny.desktop-metadata.observed`, dataschema `https://bunny.invalid/events/desktop-metadata/2.0`, on `bunny.event.desktop-metadata.<feed ID>`, where the feed ID is the lowercase hex SHA-256 of the feed's sorted `client`, `hostId`, `provider` and `sourceId` in UTF-8 JSON and the envelope's subject SHALL be that ID. Its payload SHALL be exactly `feed` (`provider: codex`, `client: desktop`, `hostId`, `sourceId`), `observedAtMs` (the collector's clock at its read), `stamp` (1 to 64 letters, digits, dots, colons, underscores or hyphens), `unread` (at most 4096 distinct IDs, or null), `archived` (at most 2048 distinct IDs, or null) and `titles` (at most 512 entries with distinct IDs, each a provider title). The TypeScript validator SHALL accept and refuse the family's fixtures; as for the other 2.0 families, no Python mirror exists, and the Python check covers the 1.x profile only. The core SHALL take no session change from the family.

#### Scenario: Valid and invalid snapshots
- **WHEN** a snapshot has the feed's subject, bounded distinct sets and provider titles, and others have a wrong subject, a `local` client, 4097 unread IDs, a duplicate archive ID, a user title, an extra member or no stamp
- **THEN** the validator accepts the first and rejects each of the others with a fixed safe error

### Requirement: Volcano observation family

The contract SHALL register the `volcano-observation` occurrence family (Hub #615): type `org.bunny.volcano-observation.observed`, dataschema `https://bunny.invalid/events/volcano-observation/2.0`, on `bunny.event.volcano-observation.<feed ID>`, where the feed ID is the lowercase hex SHA-256 of the feed's sorted `client`, `hostId`, `provider` and `sourceId` in UTF-8 JSON and the envelope's subject SHALL be that ID. Its payload SHALL be exactly `feed` (`provider: storz-bickel`, `client: volcano`, `hostId`, `sourceId`), `observedAtMs`, `collectorEpoch`, `sequence` (a non-negative integer per epoch), `link` (`connected`, `disconnected`, `unavailable` or `identity-mismatch`) and `reading`. `reading` SHALL be null unless the link is connected, and otherwise exactly `status1` and `status2` (16-bit unsigned), `currentDeciC` and `targetDeciC` (degrees Celsius times ten, or null) and `heatingHours` and `heatingMinutes` (or null). It SHALL carry no serial, Bluetooth address or firmware. The core SHALL take no change from the family.

#### Scenario: Valid and invalid snapshots
- **WHEN** a snapshot has the feed's subject and a reading on a connected link, and others have a wrong subject, another provider, a reading on a disconnected link, an extra member, a serial, a register over 16 bits or no epoch
- **THEN** the validator accepts the first and rejects each of the others with a fixed safe error

### Requirement: Music capture payload families

The event contract SHALL define closed profile 2.0 families for music capture endpoint registration, capture work, reliable lifecycle observations, derived feature observations, endpoint loss, operator control and current capture state. Capture progress and features SHALL be attributable to their authenticated endpoint and session generation. Endpoint-loss observations SHALL name the endpoint even if no capture session has started. The schemas SHALL exclude PCM, credentials, track metadata, native device UIDs and arbitrary diagnostic text. Endpoint, work, features, control and state SHALL register additive `/2.1` selected-microphone schemas alongside unchanged `/2.0`; progress and lost SHALL retain `/2.0`. The new schemas SHALL keep old Music-shaped values valid and require a bounded alias for microphone selections.

#### Scenario: Valid bounded feature
- **WHEN** a registered producer publishes a finite bounded feature with matching routing subject, selected input, generation and ordered timing
- **THEN** it validates under its registered family and existing profile 2.0 envelope

#### Scenario: Undeclared or unsafe content
- **WHEN** a feature contains PCM, a native device UID, extra properties, invalid timing, nonfinite values or a different schema's shape
- **THEN** validation refuses it before it enters the runtime bus

#### Scenario: Old Music producer remains valid
- **WHEN** an existing producer registers, receives Music work and publishes progress/features using `/2.0`
- **THEN** the upgraded runtime accepts those unchanged records and sends Music start and stop work it understands

#### Scenario: Both versions and one state producer
- **WHEN** bundled consumers receive a valid `/2.0`, `/2.1` or `/2.2` capture record
- **THEN** they accept the supported shape and key it by family; the upgraded core publishes and syncs one `/2.2` current-state record without older-version projections

#### Scenario: Undeclared microphone selection
- **WHEN** a `/2.0` payload contains microphone fields, or a `/2.1` microphone start omits or exceeds the alias bound
- **THEN** validation refuses the message rather than silently applying Music semantics

### Requirement: Calibration and response contracts

The contract SHALL add closed control/state 2.2 schemas for bounded calibration, cancellation, response settings, application binding and numeric evidence. Existing 2.0/2.1 schemas SHALL stay unchanged. New actions SHALL require current revision and explicit current microphone binding; no private UID or raw audio SHALL be admitted. Raw feature and producer work schemas SHALL remain unchanged.

#### Scenario: Bounds and unsupported fields
- **WHEN** new actions contain unsupported settings, nonfinite/out-of-range values, missing source binding or private content
- **THEN** validation refuses them before core mutation

#### Scenario: Version compatibility
- **WHEN** old Music and selected-microphone callers send valid 2.0 or 2.1 requests
- **THEN** their requests retain their meaning while bundled consumers explicitly accept one 2.2 state output

### Requirement: Bounded local vision exchange

The shared contracts SHALL define closed versioned SDK payloads for
source registration, work, interruption, results and disconnection. Bind
the purpose, request, event, source, view, zone and track context to a
specific endpoint. Use registered failures and existing trace parentage.

#### Scenario: Private source and time evidence
- **WHEN** an authorized helper returns its observation
- **THEN** the validator accepts only the declared structured fields, bounded candidates, sample time, expiry, coverage and uncertainty

#### Scenario: Unauthorized or malformed data
- **WHEN** an unrelated credential attempts to serve a camera, a reply contains image data or an old endpoint publishes again
- **THEN** the request or result is refused without exposing private data in a diagnostic or granting access to another source

### Requirement: Private apartment zone families

The core SHALL publish the prepared plan's private `apartment-zones` record with plan ID, floor geometry ID, revision and at most 32 named rectangles. The closed `apartment-zones-set` command SHALL carry the request ID, plan and floor IDs, expected revision and full replacement set. Each zone SHALL have a distinct stable ID, a unique nonblank name of up to 48 characters, a room ID and ordered opposite X/Z corners.

The 2.1 state and command SHALL allow a preferred sensor ID per zone. Omission on an existing zone SHALL retain its preference and explicit null SHALL clear it. Version 2.0 SHALL remain closed and unchanged.

Only a browser operator SHALL be able to save. The core SHALL check expiry, revision, active plan, floor identity and complete containment, then commit the set with its tracked outcome before publication. It SHALL issue no device command.

#### Scenario: Shared edits and isolation

- **WHEN** an authorized operator saves a valid set and another client sends an older revision or a different plan
- **THEN** the saved set remains current, the later command is refused and every synchronized client for the active plan receives the committed set

#### Scenario: Invalid shape or duplicate

- **WHEN** an edit has a rectangle outside its room, duplicate IDs or names equal after normalization, trimming and lowercasing
- **THEN** the entire replacement is refused and no part of the edit is published

#### Scenario: Changed room geometry with the same plan ID

- **WHEN** a corrected scan changes a footprint or floor height
- **THEN** the editor opens the set for the new geometry and retains the earlier set for its original geometry

#### Scenario: Missing plan during synchronization

- **WHEN** the prepared document cannot be read
- **THEN** the editor stays unavailable until a new sync obtains an authoritative record, even for a new empty plan

#### Scenario: Retain and clear priority

- **WHEN** a browser edits a rectangle without specifying a preferred source
- **THEN** the existing choice survives, and an explicit clear removes the preference without changing other zones

### Requirement: Bind an observed Codex goal continuation

The lifecycle family SHALL admit version 2.6 only for local Codex root work on a known turn with an unknown parent and unknown ordering. Each observation SHALL carry the predecessor turn and session generation with a start, end or interruption. The gateway and core SHALL bind it to the corresponding local hook producer.

#### Scenario: A valid continuation

- **WHEN** the matching lifecycle producer reports a new turn with a distinct predecessor and the root generation
- **THEN** the existing lifecycle route accepts the closed metadata envelope

#### Scenario: An invalid claim

- **WHEN** a sender supplies private content, another provider, a missing binding or the wrong credential
- **THEN** validation or admission refuses the message before any session change

### Requirement: Carry a fresh Codex goal resume

A versioned lifecycle observation SHALL identify the known resumed turn, the matching local Codex producer and the start instant. It SHALL exclude content, results and permission decisions.

#### Scenario: Bound fresh start

- **WHEN** an authenticated local Codex producer supplies a closed resume observation
- **THEN** validation distinguishes the fresh start from an ordinary prompt and a continuation of a known finish

#### Scenario: Wrong source or payload

- **WHEN** another producer claims that observation or adds undeclared data
- **THEN** the admission boundary refuses it
