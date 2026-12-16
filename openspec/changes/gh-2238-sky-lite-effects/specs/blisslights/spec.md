## ADDED Requirements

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
