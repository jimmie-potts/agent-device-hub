## ADDED Requirements

### Requirement: Deliberate coding review
The companion SHALL let the owner review supplied coding output with its original attribution, separate evidence and optional suggestion, then refine a reply. The configured provider SHALL receive only the bounded selection and instructions, subject to existing sharing and spending limits. No supplied content or returned text SHALL launch tools, send a reply or count as verified evidence.

#### Scenario: Ask for a revision
- **WHEN** the owner supplies a Codex or Claude result, asks for a review and requests a change to the draft
- **THEN** the form keeps the original and any source label separate from advice and edits
- **AND** passed, failed, skipped, unrun and unknown checks remain distinguishable

#### Scenario: A request fails or is superseded
- **WHEN** a provider fails or the owner changes input before a response
- **THEN** supplied material stays readable and an obsolete answer cannot replace the current draft
- **AND** no request automatically repeats

### Requirement: Explicit draft playback
The owner SHALL be able to copy the selected reply or ask the selected browser to recite that revision verbatim, subject to the existing speech policy. Changing the companion name SHALL leave internal identifiers unchanged.

#### Scenario: Stop or replace a draft
- **WHEN** the endpoint loses availability, the owner stops playback, mutes, or changes the active selection or its reply
- **THEN** no stale playback can begin or resume
- **AND** copying and reading never submit to the coding client
