## Context

The existing connection validates device identity and typed keys. Rooms needs
the latest projection, while a calibration run needs individual receipts.

## Goals / Non-Goals

Keep one subscription and the current 2.0 map state. Preserve each selected
arrival privately, including startup and equal values. No new host, polling,
device writes, posture inference, migration or access grants.

## Decisions

Publish presence-signals/2.0 occurrences in bounded batches per sensor. Each
batch identifies the sensor, runtime epoch, connection and mapping/calibration
revisions. Sequence numbers cover arrivals in order, even within one clock
tick. The first report per binding may be cached. Channel names include the
target slot or zone. Bindings describe availability independently of values.

Use the existing profile, core intake and authenticated history. ADR 0012
keeps occurrences whole and deduplicates transport copies. A separate state
family would fold repeated confirmations into ADR 0011 spans. Keep those
spans unchanged for ordinary state. Replay confers no live authority.

## Risks / Trade-offs

Bound each unit's pending work and expose dropped reports. Sequence holes
also reveal intermediate loss downstream. A publish is no durable receipt.
A missing tail remains uncertain until later evidence. New connections and
epochs break continuity. No reconstruction, indefinite retry or secondary
archive. Preserve existing transport diagnostics without logging readings.
Measure synthetic history cost and verify real throughput separately.
