## MODIFIED Requirements

### Requirement: Private apartment zone families

The core SHALL publish the prepared plan's private `apartment-zones` record with plan ID, floor geometry ID, revision and at most 32 named rectangles. The closed `apartment-zones-set` command SHALL carry the request ID, plan and floor IDs, expected revision and full replacement set. Each zone SHALL have a distinct stable ID, a unique nonblank name of up to 48 characters, a room ID and ordered opposite X/Z corners.

The 2.1 state and command SHALL allow a preferred sensor ID per zone. Omission on an existing zone SHALL retain its preference and explicit null SHALL clear it. Version 2.0 SHALL remain closed and unchanged.

Only a browser operator SHALL be able to save. The core SHALL check expiry, revision, active plan, floor identity and complete containment, then commit the set with its tracked outcome before publication. It SHALL issue no device command.

#### Scenario: Shared edits and isolation

- **WHEN** an authorized operator saves a valid set and another client sends an older revision or a different plan
- **THEN** the saved set remains current, the later command is refused and every synchronized client for the active plan receives the committed set

#### Scenario: Invalid shape or duplicate

- **WHEN** an edit has a rectangle outside its room, duplicate IDs or names equal after normalization, trimming and lowercasing
- **THEN** the entire replacement is refused and no part of the edit is published

#### Scenario: Changed room geometry with the same plan ID

- **WHEN** a corrected scan changes a footprint or floor height
- **THEN** the editor opens the set for the new geometry and retains the earlier set for its original geometry

#### Scenario: Missing plan during synchronization

- **WHEN** the prepared document cannot be read
- **THEN** the editor stays unavailable until a new sync obtains an authoritative record, even for a new empty plan

#### Scenario: Retain and clear priority

- **WHEN** a browser edits a rectangle without specifying a preferred source
- **THEN** the existing choice survives, and an explicit clear removes the preference without changing other zones
