## MODIFIED Requirements

### Requirement: Optional Rooms sensor zone layer

The apartment SHALL keep Sensors hidden by default. It SHALL support operator-named floor rectangles shared by authenticated clients for the active plan. It SHALL distinguish tracked, absent and unavailable positions under the selected sensor filter without changing reported occupancy.

#### Scenario: Open and filter the layer

- **WHEN** the operator opens Sensors and chooses Pro 1, Pro 2 or Both
- **THEN** markers and zone cues use the selected sources while fixture controls remain usable

#### Scenario: Draw and recover a saved footprint

- **WHEN** the operator frames a room, chooses a name, picks two opposite corners in the overhead view and saves
- **THEN** the rectangle is available on reopening Sensors for that plan after reload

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
