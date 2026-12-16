## ADDED Requirements

### Requirement: Change breathing independently
The operator SHALL be able to choose breathing or steady light for a fresh, supported moving effect with both layers enabled. The writer SHALL preserve the other six settings and verify the entire result twice after a single write. Breathing SHALL leave motion unknown and power unasserted.

#### Scenario: Start breathing and return to steady
- **WHEN** the operator selects breathing on an eligible steady effect
- **THEN** the verified reading shows breathing with the same colors, star intensity, brightness and motor setting
- **AND** only a separate explicit choice can restore steady light while breathing is active

#### Scenario: Refuse an unsupported change
- **WHEN** a request uses stale or incomplete evidence, a different enrollment, an unsupported effect, or an effect that changed before transmission
- **THEN** no effect is written and a fresh observation is required before acting on changed settings

#### Scenario: Inconsistent verification
- **WHEN** either verification is lost, late or disagrees with the requested effect
- **THEN** the operator sees an uncertain result and the system requires an explicit refresh without replaying the change

#### Scenario: Unconfirmed browser request
- **WHEN** the browser loses a change request without a definitive operation record
- **THEN** a visible warning and a shared lock on lighting, rotation and breathing survive reload
- **AND** the operator can request a new reading without replaying the change
