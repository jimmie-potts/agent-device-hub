## ADDED Requirements

### Requirement: Carry a fresh Codex goal resume

A versioned lifecycle observation SHALL identify the known resumed turn, the matching local Codex producer and the start instant. It SHALL exclude content, results and permission decisions.

#### Scenario: Bound fresh start

- **WHEN** an authenticated local Codex producer supplies a closed resume observation
- **THEN** validation distinguishes the fresh start from an ordinary prompt and a continuation of a known finish

#### Scenario: Wrong source or payload

- **WHEN** another producer claims that observation or adds undeclared data
- **THEN** the admission boundary refuses it
