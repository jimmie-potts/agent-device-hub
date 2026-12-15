## ADDED Requirements

### Requirement: Private apartment zone families

The core SHALL publish the current prepared plan's private `apartment-zones` record with a plan ID, revision and at most 32 named rectangles. The closed `apartment-zones-set` command SHALL carry the request ID, plan ID, expected revision and full replacement set. Each zone SHALL have a distinct stable ID, a unique nonblank name of up to 48 characters, a room ID and ordered opposite X/Z corners. The operator-only command SHALL check expiry, revision, active plan and the complete footprint and commit the set with its tracked outcome before publication. It SHALL issue no device command.

#### Scenario: Shared edits and isolation

- **WHEN** an authorized operator saves a valid set and another client sends an older revision or a different plan
- **THEN** the saved set remains current, the later command is refused and every synchronized client for the active plan receives the committed set

#### Scenario: Invalid shape or duplicate

- **WHEN** an edit has a rectangle outside its room, duplicate IDs or names equal after normalization, trimming and lowercasing
- **THEN** the entire replacement is refused and no part of the edit is published
