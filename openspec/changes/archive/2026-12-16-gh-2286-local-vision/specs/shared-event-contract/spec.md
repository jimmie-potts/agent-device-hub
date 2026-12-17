## ADDED Requirements

### Requirement: Bounded local vision exchange

The shared contracts SHALL define closed versioned SDK payloads for
source registration, work, interruption, results and disconnection. Bind
the purpose, request, event, source, view, zone and track context to a
specific endpoint. Use registered failures and existing trace parentage.

#### Scenario: Private source and time evidence
- **WHEN** an authorized helper returns its observation
- **THEN** the validator accepts only the declared structured fields, bounded candidates, sample time, expiry, coverage and uncertainty

#### Scenario: Unauthorized or malformed data
- **WHEN** an unrelated credential attempts to serve a camera, a reply contains image data or an old endpoint publishes again
- **THEN** the request or result is refused without exposing private data in a diagnostic or granting access to another source
