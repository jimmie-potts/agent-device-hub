# BlissLights

## Purpose

Let an operator observe one Sky Lite and change lighting or rotation without overwriting unrelated settings or replaying interrupted work.

## Requirements

### Requirement: Observe rotation on demand
The dashboard SHALL distinguish fresh, stale and unavailable evidence and display the age of the last observation.

#### Scenario: A missed refresh
- **WHEN** refresh fails after a successful reading
- **THEN** the page identifies the missed observation and disables changes while allowing another refresh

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

### Requirement: Prevent replay
The module and helper SHALL serialize operations and retain uncertainty across restart.

#### Scenario: Interrupted verification
- **WHEN** a reply is lost after a possible write
- **THEN** the operator sees an uncertain result and can refresh without triggering restoration

#### Scenario: Duplicate or expired work
- **WHEN** the writer receives an expired or previously consumed request
- **THEN** it sends no control write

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

### Requirement: Set the observed motor level

The operator SHALL be able to set an integer motor level from 1 to 255 on a fresh, moving, steady effect. The owner SHALL report the verified setting without asserting a physical speed.

#### Scenario: Change one motor field
- **WHEN** two stable reads match the observation and the operator requests a different level
- **THEN** the writer changes only the motor once and verifies all seven settings twice
- **AND** a subsequent Pause and Resume restores that level

#### Scenario: Refuse a stale or unsafe edit
- **WHEN** the effect is paused, unsupported, stale, manually changed or the level is invalid or unchanged
- **THEN** the writer does not change the effect

### Requirement: Simulate explicit power independently

Only the simulator SHALL expose power controls. Its power observation SHALL be independent of light output. The runtime and Mac writer SHALL refuse hardware power requests without contacting the projector.

#### Scenario: Standby and wake
- **WHEN** the operator turns the simulator off
- **THEN** it retains all settings, reports standby and disables effect changes
- **AND** only an explicit On or a scheduled delayed On returns it to the retained effect

#### Scenario: Uncertain change
- **WHEN** the reply to a motor or simulated power write is lost or its verification disagrees
- **THEN** block further changes across restart until Refresh and never replay the request

### Requirement: Preview and reuse Sky Lite lighting

B.U.N.N.Y. SHALL distinguish its presets and private saved effects from observed settings and projector storage. Selecting a look SHALL only stage color, stars and brightness.

#### Scenario: Preview and apply
- **WHEN** a person previews a preset or saved effect
- **THEN** the dashboard shows the proposed lighting separately from the reading and sends no device command
- **AND** only explicit Apply on an eligible fresh steady reading may change the projector through the existing writer, preserving motor and breathing

### Requirement: Keep a private lighting library

The Sky Lite owner SHALL persist up to 24 named lighting drafts across restarts, independently of device slots and simulated state. Names SHALL be unique ignoring case, trimmed, normalized and limited to 40 Unicode characters.

#### Scenario: Save or replace a look
- **WHEN** a person saves a valid draft or confirms a replacement after seeing the old and proposed lights
- **THEN** the tracked library operation commits the named effect without dispatching device work or extending observation freshness

#### Scenario: Remove a look
- **WHEN** a person confirms removal of a saved effect
- **THEN** only that effect is removed and the projector is unchanged

#### Scenario: Refuse a stale or unsafe change
- **WHEN** the generation changed, the request expired, the name conflicts, the library is full for a new name or the draft has no active lights
- **THEN** the owner refuses the request without overwriting an effect, issuing device work or replaying it on restart

### Requirement: Simulated maximum on time

The simulator SHALL support a recurring Auto-off limit, initially disabled, with a separate whole-minute duration of 1 through 10,080. Every run SHALL count from power-on. Timer operations SHALL preserve all seven effect fields.

#### Scenario: Edit a running limit
- **WHEN** a user saves a shorter enabled limit whose duration has elapsed or enables a limit with unknown elapsed time
- **THEN** the simulator turns off immediately and keeps the limit for the next run
- **AND** disabling a limit or saving a disabled duration does not change power

#### Scenario: Preserve elapsed time
- **WHEN** the user changes the effect, refreshes or restarts the simulator
- **THEN** the original run start and deadline survive and no extra duration is granted

### Requirement: Simulated delayed On

The simulator SHALL accept one delayed On from standby for 1 through 10,080 whole minutes. The user SHALL be able to replace or cancel it. Manual On SHALL clear it.

#### Scenario: Miss both deadlines
- **WHEN** a simulator restarts after both the wake time and the enabled limit have elapsed
- **THEN** Refresh shows standby, the original effect, the saved limit and no remaining wake
- **AND** no request is replayed

### Requirement: Guard timer changes and evidence

The dashboard SHALL distinguish observed power from timer settings and show when a fresh reading is needed. Only a fresh simulated observation SHALL allow an edit. Hardware SHALL expose no timer operation.

#### Scenario: Refusal or lost verification
- **WHEN** an edit is malformed, stale, bound to a different observation or addressed to hardware
- **THEN** the earlier schedule remains intact and no hardware request is sent
- **WHEN** the writer may have acted but cannot verify the result
- **THEN** further edits are blocked until Refresh without repeating the change
