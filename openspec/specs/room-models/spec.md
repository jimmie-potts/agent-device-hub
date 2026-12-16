# room-models Specification

## Purpose

Let the owner inspect a private prepared room or furnished apartment model and select its configured lights through existing authenticated controls, while preserving truthful device evidence.

## Requirements

### Requirement: Private prepared models
The runtime SHALL serve bounded, versioned room-model metadata and geometry through authenticated core content reads. Original scans, calibration, anchor labels and real bindings SHALL remain in private owner-controlled storage outside source and build output. Reads SHALL accept only fixed model references, refuse links, unsafe permissions, malformed geometry and excessive sizes, and expose no local paths or raw errors.

#### Scenario: Private model loads for its room
- **WHEN** an authenticated reader opens a configured room with a valid prepared model
- **THEN** its geometry, measured-wall calibration and fixture anchors are available without any device command

#### Scenario: Unsafe or unavailable model
- **WHEN** a model is missing, malformed, oversized, linked outside its private folder or read without authentication
- **THEN** the read is refused with the existing shared error contract and the dashboard retains its ordinary room controls

### Requirement: Exact fixture selection
Each fixture SHALL retain a separate label, mesh-group anchor and optional stable device/owner binding. Selection SHALL resolve that binding against unique current device ownership and the room's current assignments before exposing its existing individual lighting controls. Unbound, missing, ambiguously owned or reassigned devices SHALL remain visible with a reason and without writable controls.

#### Scenario: Bound fixture selected
- **WHEN** the owner selects an anchor whose configured device and owner uniquely match current room membership
- **THEN** its existing light controls target only that device, with the anchor's display label

#### Scenario: Binding no longer matches
- **WHEN** the device is absent, duplicated, moved to another room or belongs to a different owner
- **THEN** selection cannot send a command and explains why the binding is unavailable

### Requirement: Truthful reported lighting and recovery
The room view SHALL follow current SDK device evidence and expose observed power and brightness only when known and fresh. Neutral model materials SHALL not imply captured scene colors are current telemetry. Existing capabilities, mode/hold guards, retained request identity and uncertain outcomes SHALL govern explicit controls. Loading, orbiting, selecting, refreshing, reload and reconnect SHALL send no light command and SHALL never replay an earlier command.

#### Scenario: Explicit supported control
- **WHEN** the owner explicitly uses an enabled supported control for a selected fixture
- **THEN** the existing tracked action path sends one request to its configured owner and reports the existing outcome evidence

#### Scenario: Stale evidence or uncertain result
- **WHEN** the stream becomes stale or a command reply is lost and the page reloads or reconnects
- **THEN** status remains honestly stale or uncertain, controls retain their existing locks and no command is replayed

### Requirement: Usable room inspection
The dashboard SHALL provide pointer/touch orbit and zoom, keyboard-accessible camera and fixture selection, cutaway inspection, an accessible status alternative and a fallback when WebGL is unavailable. Placement and calibration SHALL survive reload through private durable model data. Desktop and phone layouts SHALL retain visible controls without horizontal overflow.

#### Scenario: Inspect without WebGL
- **WHEN** 3D rendering is unavailable
- **THEN** fixture selection and existing guarded light controls remain usable with a clear model-view fallback

### Requirement: Shared apartment geometry and placements

The core SHALL serve a versioned apartment model whose rooms use existing room IDs and one apartment frame in meters. A plan calibration SHALL retain its reference measurement and orientation provenance. Room boundaries, floor elevations, walls and openings SHALL distinguish measured, inferred and unresolved geometry. Furniture, artwork and fixtures SHALL have stable IDs and placed dimensions and orientation. Clients SHALL be able to consume the semantic model without using the renderer. Existing room-model/1.0 reads and inspection SHALL remain supported.

#### Scenario: Calibrated whole apartment

- **WHEN** an authenticated reader opens the apartment prepared from a calibrated multi-room plan
- **THEN** every room and opening occupies its shared meter coordinates and the data retains its calibration, placement and uncertainty evidence

### Requirement: Preserve corrections through scan replacement

Preparation SHALL align each normalized room scan with an explicit rigid transform and preserve private original scans and preparation inputs. Replacing a scan SHALL update only the selected room's compatible geometry and transform. Existing room and structure IDs, other rooms, individual placed object IDs, positions and exact fixture bindings SHALL survive the update. Mismatched identities or conflicting placement geometry SHALL require correction before replacing the active model.

#### Scenario: Replace a room scan

- **WHEN** a corrected aligned scan for one room is prepared and published
- **THEN** the corrected geometry loads after restart while the originals, unrelated rooms, furniture and artwork placements and fixture bindings survive

### Requirement: Private apartment publication and artwork

The core SHALL expose only bounded versioned model data and referenced image renditions through authenticated content reads. Private source files and previous versions SHALL remain unserved. Publication SHALL validate all references and enforce model, image and decoded pixel budgets before replacing the active version under the state lease and expected identity. Failed validation or an interruption before replacement SHALL preserve the active model. An ambiguous completion SHALL be resolved by readback before trying again.

#### Scenario: Invalid or unreferenced artwork

- **WHEN** an asset is excluded from the active model, missing, externally referenced, unsafe, corrupt or oversized
- **THEN** it cannot be read as valid artwork, and failed publication leaves the prior model usable

### Requirement: Furnished apartment inspection

Rooms SHALL show whole-apartment and selected-room inspection with orbit, zoom, cutaway and an overhead camera, including touch on phone widths. Furniture, artwork and fixture locations SHALL be rendered from the semantic model. If artwork or WebGL is unavailable, the dashboard SHALL preserve useful room and fixture inspection and existing guarded lighting controls. Device observations SHALL remain distinct from schematic presentation and follow the existing exact fixture and command rules.

#### Scenario: Inspect and control through existing lighting

- **WHEN** the owner selects a fixture in the apartment, changes the camera, reloads or reconnects with stale or unknown device evidence
- **THEN** the view sends no device command, shows the available observation honestly and exposes individual writable controls only for a current uniquely owned member of that room

### Requirement: Reported anonymous apartment presence

The apartment SHALL consume the Presence Pro producer's public versioned SDK
records through the existing authenticated dashboard connection. While the
sensor layer is visible, explicitly mapped room/zone reports SHALL highlight
occupied if any contributor reports occupied, vacant only if all configured
contributors report vacant, and unknown otherwise. Separate contributors,
disagreements and unavailable sources SHALL be available in layer details.
Individual sensor-layer points SHALL use usable producer-projected apartment
meters and remain approximate anonymous source slots, with held/unknown-hold
and last scalar receipt evidence.
Coordinates SHALL NOT establish room occupancy, person identity, measured height,
source freshness or physical precision. Connected silence SHALL preserve reports
without a TTL or interpolated motion. Live markers and tracking SHALL require
both finite axis receipts no older than five seconds, expiring at five seconds
from the earlier receipt even during silence. Future, missing, known held and
vacant positions SHALL be ineligible. Retain last-known evidence. The renderer SHALL neither acquire sensor
data nor recalibrate, change prepared geometry or send commands.

#### Scenario: Connected reports and overlapping sources

- **WHEN** the layer is visible and mapped sources report occupied, vacant or unknown and optional approximate points
- **THEN** the apartment shows the combined reported room state and makes each source's receipt and hold limitations available, without assigning identities or summing overlapping counts

#### Scenario: Source or SDK loss

- **WHEN** a sensor disconnects/restarts or the dashboard copy loses synchronization
- **THEN** affected usable evidence becomes unknown and retained browser text is explicitly dated last-known, with no current marker, invented vacancy or replay

#### Scenario: Invalid projection or ambiguous boundary

- **WHEN** calibration or coordinates are unusable, or a point touches multiple room footprints
- **THEN** the view preserves available room reports and explains absent or ambiguous point presentation without choosing a room by array order

#### Scenario: No sensors or unavailable WebGL

- **WHEN** no presence sensors are configured or WebGL is unavailable on desktop or phone
- **THEN** room and fixture inspection remains usable, evidence has a text alternative and passive actions send zero device, speech or navigation commands

### Requirement: Optional Rooms sensor zone layer

The apartment SHALL show Sensors in Auto with both sources available on open and reload. It SHALL support operator-named floor rectangles shared by authenticated clients for the active plan. It SHALL distinguish tracked, absent and unavailable positions under the selected sensor filter without changing reported occupancy.

#### Scenario: Set location priority

- **WHEN** an operator selects or clears a preferred source for a zone
- **THEN** the shared edit follows the same plan, geometry and revision rules as its rectangle

#### Scenario: Default layer on desktop and phone

- **WHEN** an operator opens or reloads the apartment
- **THEN** the sensor layer is visible, can be hidden and makes no device changes

#### Scenario: Open and filter the layer

- **WHEN** the operator opens Sensors and chooses Pro 1, Pro 2 or Both
- **THEN** markers and zone cues use the selected sources while fixture controls remain usable

#### Scenario: Draw and recover a saved footprint

- **WHEN** the operator frames a room, chooses a name, picks two opposite corners in the overhead view and saves
- **THEN** the rectangle is available on reopening Sensors for that plan after reload

#### Scenario: Draw from the whole apartment

- **WHEN** the operator adds a zone in Whole apartment
- **THEN** the frame stays on the apartment, the first corner selects a room independently of sensor assignments, and an ambiguous corner requires an explicit room
- **AND** changing frames preserves the draft and the rectangle must fit inside one room

#### Scenario: Edit and recover shared zones

- **WHEN** an operator draws at least five uniquely named rectangles, including several in one room, and renames, redraws or removes one
- **THEN** other connected clients see the update, unaffected zones retain their identity and the saved set survives reload and runtime restart

#### Scenario: Import browser definitions

- **WHEN** a browser contains valid Couch or Kitchen work area rectangles for this plan
- **THEN** the operator can explicitly import them without changing local data or automatically overwriting a shared definition

#### Scenario: Decline an unusable edit

- **WHEN** an edit is cancelled, outside its room, stale, unauthorized or invalid
- **THEN** no change commits and a failed draft remains available to review or discard

#### Scenario: Isolate plans and uncertain outcomes

- **WHEN** a plan changes or the shared copy becomes unavailable
- **THEN** no other plan's zones appear and uncertain edits wait for a synchronized read without automatic replay

### Requirement: Approximate combined presence dot

In Auto or with the Sensors layer hidden, the apartment SHALL display a single anonymous
dot at the midpoint of two compatible source points. Each of the two connected
Pros SHALL have one usable calibrated point in the same uniquely mapped room.
The inputs SHALL pass the distance and receipt-time limits for this view.
A known held point is ineligible. The estimated midpoint SHALL resolve to that
same room. The combined estimate SHALL expire when the inputs leave those
limits. It SHALL NOT establish identity, occupancy or measured accuracy.

#### Scenario: Two compatible projections

- **WHEN** Sensors is hidden and both Pros have nearby current points and each supplies one usable candidate
- **THEN** the Dollhouse and Overhead views display one combined dot at their midpoint

#### Scenario: Incompatible or expired projections

- **WHEN** a compatible pair is unavailable because of geometry, multiple candidates, known hold, stale receipts or connection loss
- **THEN** the view with Sensors hidden has no combined dot and the Sensors layer can still show its source evidence under its existing rules

#### Scenario: Inspect source dots

- **WHEN** the operator opens the Sensors layer during compatible overlap
- **THEN** the individual source filters replace the combined dot with the selected source points and closing the layer restores any eligible combined dot

#### Scenario: Automatic selection

- **WHEN** Auto has one current position from each source
- **THEN** it SHALL average a compatible pair first, otherwise use a uniquely preferred source in its matching zone, keeping ambiguous choices separate
- **AND** it SHALL preserve multiple slots and fall back to a single remaining usable point, using the displayed positions for tracking

#### Scenario: Silent coordinates

- **WHEN** one axis expires without another message or only the other axis refreshes
- **THEN** its position SHALL leave the map and tracking cues while the reported occupancy and dated details remain available
