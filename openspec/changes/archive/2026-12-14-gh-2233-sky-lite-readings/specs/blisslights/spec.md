## ADDED Requirements

### Requirement: Inspect the complete Sky Lite reading
The dashboard SHALL display all seven raw settings from one verified observation with its age and freshness. The system SHALL distinguish readable effects from effects eligible for rotation changes.

#### Scenario: Inspect a steady effect
- **WHEN** Refresh receives seven valid bytes from the enrolled projector
- **THEN** the operator sees red, green, blue, star intensity, motor, brightness and breathing together, without a lighting write

#### Scenario: Ineligible effect
- **WHEN** a complete reading reports no active light, zero brightness or breathing
- **THEN** the settings remain visible, rotation changes are unavailable and the page explains why without asserting power or motion

#### Scenario: No current settings
- **WHEN** a reading is incomplete, missed or stale, or a previous version only reported rotation
- **THEN** the page never invents settings or presents the last known values as fresh and opening or reloading sends no command
