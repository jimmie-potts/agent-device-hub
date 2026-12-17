## Context

Companions already owns zone intervals, manual references and filtered
visits. A stock report has no continuous track. Matching slot numbers in
separate visits do not establish a continuous path. An ordinary waiting
label does not identify what a person was waiting for.

## Goals / Non-Goals

Answer the three activity questions with their evidence. Preserve the
raw and filtered history views. Do not introduce a second collector,
infer identity or implement dialogue, ambient recording or appliance
control.

## Decisions

Use the authenticated Companions content route with an independent
versioned result. Reuse history bounds, local-day parsing, revision,
grants, errors and deletion. Compute on read from current intervals.
Partition overlapping periods at each change. Keep sensor coverage,
manual task support, exclusions and uncertainty distinct. Only explicit
cooking waits count. Preserve old waiting references unchanged. Exclude
test labels from inference.

A transition requires direct evidence in the live filtered owner. Link
two successive settled visits only on a continuous, plausible move
between distinct rectangles with the same calibrated target and run.
Preserve that relation in the same private transaction as the arriving
visit. Require both current endpoints when reading. Never reconstruct
a missing link from a familiar slot. Score seven alternating visits,
then clip qualifying paths to the query and union their durations.
A kitchen suggestion expires with support. It grants no action.

## Risks / Trade-offs

An unobserved crossing will undercount. Prefer this to connecting two
people or inventing a return after a dropout. A manually confirmed wait
can outlast the sensor visit. Report these facts independently. Bound
the read and fail a large query without a partial result.

## Migration Plan

An additive private relation holds only visit identifiers. No existing
record is rewritten or backfilled. The prior release can ignore this
relation. Corrections and removals invalidate links, and reads verify
both endpoints even after a return to an older release. A failed
transaction stores neither a new visit nor its link. Empty or older
history has no path proof and cannot yield a pacing claim.
