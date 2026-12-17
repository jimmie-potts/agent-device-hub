## Context

[Hub #2285](https://github.com/jimmie-potts/agent-device-hub/issues/2285)
changes private records, a module API and a dashboard journey. These shared
interfaces and the effect of an interrupted timer warrant a design under the
spec-driven schema. One operator uses the existing authenticated dashboard.
Companions owns the records. Core owns the floor plan, reported readings and
operator command tracking.

## Goals / Non-Goals

Capture what the operator actually observed and how precise the observation
was. Keep each reference usable when the sensors miss the event. Leave
inference, live comparisons, identity recognition and device operation out
of the labeling path.

## Decisions

- Open a module-owned Activity page from Companions. Keep the overview a
  catalog projection. The draft lives only on the mounted page. Start and
  stop mark a window for review. Saving is a separate action. This avoids
  an open database interval that could silently span downtime. Loss of
  authority, connection or a clock discontinuity interrupts the timer.
  Offer explicit bounds for retrospective entry. Display the clock and
  validate the actual elapsed duration, including at a local day boundary.
- Keep place, posture, person association and activity independent. Use
  selected apartment zones, including an explicit kitchen area. Give the
  operator separate choices for an independent evaluation or a calibration
  example. Hide estimates while recording. A correction to a prediction
  cannot become an independent example.
- Extend the existing interval with optional manual reference metadata.
  Record the operator role, source, intended use, uncertainty, observation
  window and available zone and calibration evidence. Existing records
  lack that metadata and stay readable. Keep the coverage of reported
  evidence distinct from manual assertions and possible boundary error.
  A new table of training copies would need another deletion mechanism.
  Read current versions from the same owner and invalidate derived results
  on revision changes instead.
- Read private content with the existing read grant. For changes use the
  control grant, staged activity input, a stable record ID and a fresh
  tracked request. Validate bounds, zone selection and expected revisions
  again in the owner transaction. Expose only revision metadata over the
  SDK sync path. Preserve the initiating trace and the ADR 0012 outcome.
  The transaction commits any previous version, current version, receipt
  and outcome together. A duplicate, stale command or storage failure
  cannot leave a partial change. Use registry failures and bounded private
  diagnostics without payloads.
- On loss of a reply, block resubmission until current state and the
  operation have been reconciled. Reload and reconnect perform reads only.
  An unavailable history cannot establish that a write was lost. Use the
  existing revision checks, tombstones, inspection and local export.
  No prediction, transcript, camera or model receives these records.

## Risks / Trade-offs

An unsaved timer can be lost on reload. Explain that before starting,
never infer its end and let the operator enter an explicit window later.
The operator's memory of a past event can be uncertain. Preserve that
uncertainty and distinguish the selected map revision from what the
sensors actually reported. When a selection changes during review, retain
the draft and require a new review. Verify both the failure and recovery
using synthetic sessions on the authenticated gateway and browser.
