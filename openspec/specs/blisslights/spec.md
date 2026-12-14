# BlissLights

## Purpose

Let an operator observe one Sky Lite and change its rotation without replacing other settings or replaying interrupted work.

## Requirements

### Requirement: Observe rotation on demand
The dashboard SHALL distinguish fresh, stale and unavailable evidence and display the age of the last observation.

#### Scenario: A missed refresh
- **WHEN** refresh fails after a successful reading
- **THEN** the page identifies the missed observation and disables changes while allowing another refresh

### Requirement: Preserve the active effect
The sole Mac writer SHALL verify enrollment, firmware, active effect and stable readings before changing only the motor.

#### Scenario: Pause and resume across sessions
- **WHEN** the enrolled projector changes between supported advertisement layouts and its other settings remain unchanged
- **THEN** each explicit operation uses distinct consecutive sequences and verifies all seven fields after one write

#### Scenario: Manual control
- **WHEN** another setting changes or the previous motor is unknown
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
