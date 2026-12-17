# transient-visual-evidence Specification

## Purpose
Obtain one timely local observation when an anonymous track or an activity
needs clarification, without continuous recording or an implied identity.

## Requirements

### Requirement: Event-driven local observations

Companions SHALL limit an event to one fresh frame per explicitly selected
source, at most two sources and five seconds including release. Each host
SHALL keep frames local and admit only an authorized, idle video source
with a current qualified view. No operation SHALL request audio, motion,
cloud inference, pre-roll or persistent image storage.

#### Scenario: A single useful view
- **WHEN** either source alone has current coverage for an authorized event
- **THEN** only that source is asked and its local buffer and device are released

#### Scenario: Incomplete coverage
- **WHEN** a source is missing, busy, obstructed, unqualified or refused
- **THEN** the result remains unknown unless another explicitly selected eligible view resolves the uncertainty within the original deadline

#### Scenario: Repeated motion and cleanup
- **WHEN** another request arrives for a busy source, the same event repeats or the same track and purpose recur within thirty seconds
- **THEN** the owner prevents duplicate work and cannot restart a retired event

#### Scenario: Lost authority or expiry
- **WHEN** the track, authority, view or connection is lost, the deadline passes or the module stops
- **THEN** the owner cancels in-flight work, discards late results and quarantines a source with uncertain release

### Requirement: Recheck the association before use

Consumers SHALL use only current evidence with an unambiguous association
and its declared purpose. Each result SHALL expire by the earlier of two
seconds after sampling or the original event deadline.

#### Scenario: Returning or unknown person
- **WHEN** one association remains plausible and the local matcher supplies a qualified reference
- **THEN** the identity consumer can consider that candidate without enrolling, naming or transferring a profile from a detection alone

#### Scenario: Crossing or incompatible views
- **WHEN** candidates cross, views disagree, a track is replaced or timing cannot be compared
- **THEN** no observation transfers to another person or a new track generation

#### Scenario: Ambiguous kitchen activity
- **WHEN** posture or a visible action may clarify an activity
- **THEN** the activity consumer receives only a qualified hint and cannot treat presence as confirmed cooking or definite sitting

#### Scenario: Restart
- **WHEN** an endpoint reconnects or the owner restarts
- **THEN** no prior result or outstanding capture resumes
