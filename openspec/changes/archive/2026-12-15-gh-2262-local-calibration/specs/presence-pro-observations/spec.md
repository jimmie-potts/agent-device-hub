## MODIFIED Requirements

### Requirement: Saved calibration and existing private readers
The producer SHALL normalize stock millimeters once and apply the saved sensor
yaw/translation to apartment XZ meters, keeping calibration/mapping revisions.
Existing authenticated SDK/state/history SHALL expose the records best-effort.

#### Scenario: Synthetic transform and moved sensor
- **WHEN** raw (1000,2000) mm uses translation (2,3) meters and yaw pi/2
- **THEN** the approximate apartment point is (4,2), and a changed saved placement
  restarts unknown and recomputes under its new calibration revision

#### Scenario: Authenticated history and a gap
- **WHEN** an authorized read client requests the family, SDK sync and history
- **THEN** it receives current per-sensor reports and retained changes, with a
  disconnect represented as unknown and lost observations never reconstructed as absence

#### Scenario: Local correction for one source
- **WHEN** an eligible point has a private local correction
- **THEN** the producer SHALL apply the full offset in the inner rectangle and the product of linear axis weights in the margins, leaving points at and beyond the outer edges, other sensors, raw reports and occupancy unchanged

#### Scenario: Invalid local correction
- **WHEN** bounds are unordered, fields are invalid or the offset can fold the projection
- **THEN** the producer SHALL refuse the configuration before connecting
