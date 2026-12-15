## MODIFIED Requirements

### Requirement: Optional Rooms sensor zone layer

The apartment SHALL show Sensors with both sources selected on open and reload. It SHALL support operator-named floor rectangles shared by authenticated clients for the active plan. It SHALL distinguish tracked, absent and unavailable positions under the selected sensor filter without changing reported occupancy.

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

With the Sensors layer hidden, the apartment SHALL display a single anonymous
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
