## ADDED Requirements

### Requirement: Claude question dialog observations

The lifecycle family SHALL carry the Claude question discriminator in version 2.5 on a question without a request ID or a root resolution with a known turn and tool-use ID. Only the matching Claude producer SHALL publish these through the gateway. Older versions SHALL keep their existing closed payloads.

#### Scenario: Closed evidence
- **WHEN** a producer publishes a question dialog under another provider, another producer's identity or an older version, supplies an unknown resolution ID, or includes a tool input
- **THEN** the edge refuses the observation. A qualified matching observation reaches the core through the existing SDK.
