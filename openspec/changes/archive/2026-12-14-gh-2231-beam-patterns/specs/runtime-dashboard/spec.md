## ADDED Requirements

### Requirement: Paint and recall Beam designs
The dashboard SHALL offer brush, range, undo, redo, reversible orientation, editable bands, gradient and repeating presets on a qualified single Beam. It SHALL use the reported count and keep named private copies and playback settings in the core.

#### Scenario: Edit without transmission
- **WHEN** an operator paints individual zones and a range, previews a selection animation, saves and reopens a copy on a phone
- **THEN** the design retains its colors, selection, speed, direction and loop choice and no device write occurs

#### Scenario: Stale library or unavailable target
- **WHEN** the library revision or selected Beam is stale
- **THEN** the affected action refuses the stale draft without replay or writing another light
