## ADDED Requirements

### Requirement: Apply a complete lighting draft
The operator SHALL be able to edit nebula color, overall brightness and fixed-color star intensity in one draft. Only an explicit Apply may send the edit. Show supported levels without unverified percentages.

#### Scenario: Edit lighting independently
- **WHEN** the operator changes only nebula RGB and brightness or only star intensity on a fresh steady effect
- **THEN** editing sends nothing and Apply sends one tracked request that preserves motion, breathing and every untouched channel

#### Scenario: Switch layers
- **WHEN** the operator chooses stars only, nebula only or both
- **THEN** the draft uses the known preceding mix and star level where available and requires an explicit selection for missing values

#### Scenario: Unsafe draft
- **WHEN** the source reading is stale, missing, dark, uncertain or breathing, or the edit would extinguish every channel or request zero brightness
- **THEN** the writer makes no change and no component infers power

### Requirement: Verify each lighting edit
The owner and the sole writer SHALL bind a lighting request to a fresh observation and compare all seven fields after the write. They SHALL never automatically repeat a change.

#### Scenario: Newer observation or manual change
- **WHEN** the configuration, generation, enrollment or physical settings have changed since the draft began
- **THEN** the stale request cannot overwrite the intervening change or restore an old mix

#### Scenario: Failure after transmission
- **WHEN** a verification is missing or mismatched after a possible write
- **THEN** the result is uncertain, changes stay fenced through restart until an explicit Refresh, and neither client nor writer replays the edit

## MODIFIED Requirements

### Requirement: Preserve the active effect
The sole Mac writer SHALL verify enrollment, firmware, active effect and stable readings before a rotation change. Pause and Resume SHALL change only the motor.

#### Scenario: Pause and resume across sessions
- **WHEN** the enrolled projector changes between supported advertisement layouts and its other settings remain unchanged
- **THEN** each explicit operation uses distinct consecutive sequences and verifies all seven fields after one write

#### Scenario: Manual control
- **WHEN** another setting changes outside a verified Apply or the previous motor is unknown
- **THEN** resume refuses without a write and releases the connection

#### Scenario: Unqualified target
- **WHEN** identity is ambiguous, the firmware is unsupported or another client holds the connection
- **THEN** the helper makes no control write
