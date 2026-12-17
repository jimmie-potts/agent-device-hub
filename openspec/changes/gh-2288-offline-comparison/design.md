## Context

The activity store owns zone intervals and independent manual labels.
Private core history owns the original sensor messages. Neither supplies
a training service. See the proposal for the motivation.

## Goals / Non-Goals

Compare recorded methods reproducibly without collecting more data.
Keep training and evaluation apart. Do not infer identity, supply a
personal sitting total, replace a rule, record audio or issue a command.

## Decisions

- Read exact operator reference intervals and matching saved evidence.
  Keep whole local days and continuous visits together. Refuse a mixed
  split instead of quietly moving held-out labels into training. Drop
  corrected, imprecise and withdrawn labels from both sets.
- Join the original readings through a bounded private history function.
  Restrict it to the Presence Pro source, schema and labeled windows.
  Do not pass a general history handle to the classifier. Keep gaps
  and ambiguous evidence visible and never treat a missing value as false.
- Score the raw location proxy and stored deterministic estimates
  against the same held-out intervals as a fixed, locally fitted
  Bernoulli classifier. Score stationary presence against passing and
  sitting against standing separately for each area. A posture prediction
  requires a qualified observation. Never train on a person or a name.
  Omit one feature group at a time, keeping the split and settings fixed.
- A content read returns the versioned settings, input digest and scores.
  Revalidate the revision after asynchronous history reads. Reuse a prior
  digest to check reproducibility and reject changed evidence. No durable
  model change or automatic selection follows even a better score.

## Risks / Trade-offs

- A small or biased sample can look convincing. Report class counts,
  coverage, unknown time, misses and false episodes alongside timing error.
  Flag insufficient support and keep real-world tolerances separate.
- Large or changing histories could give a partial answer. Bound the work
  and fail explicitly on capacity, cancellation or a stale snapshot.
- Additional kitchen classes need recorded kitchen estimates. Leave them
  out of this comparison until their deterministic baseline is available.

## Migration Plan

The read is additive. Removing it leaves the measured intervals, rules,
independent evidence and private copies of earlier comparisons intact.
