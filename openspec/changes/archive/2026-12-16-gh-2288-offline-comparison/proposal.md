## Why

Filtering alone cannot establish whether a learned classifier would improve
activity timing. A fair comparison needs independent observations, the same
windows for each method and visible gaps.

## What Changes

- Provide a bounded, authenticated, local comparison on saved evidence.
- Freeze the eligible examples, feature groups, versions and day split.
- Compare reports and current rules with a small local model, including the
  effect of removing each additional signal and retaining unknown time.
- Revalidate the input snapshot after edits. Keep results private and
  preserve the existing estimator without any automatic model promotion.

## Capabilities

### New Capabilities

### Modified Capabilities

- `apartment-activity-history` - Reproduce a held-out evaluation without touching live state.

## Impact

The Companions history owner reads stored reports, estimates and manual
references. A narrow in-process read supplies independent signals from
the existing core history owner. No sensor connection, external model,
new grant, background task or additional database.
