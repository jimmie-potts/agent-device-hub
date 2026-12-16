## Context

Only the current motor byte is observable. A dark frame can occur while breathing. The installed writer has no reliable indication of standby.

## Goals / Non-Goals

Allow a numeric setting with exact readback and model simulated power without changing the Bluetooth protocol. Do not assign physical speeds or infer hardware power.

## Decisions

Use one additive 2.3 control and work version and the existing owner, generation check, observation lock and command deadline. Keep older schema versions closed. Check two stable reads against the observation, write once and verify twice. A motor edit changes only the motor. Zero remains Pause.

Carry simulated power independently of the seven settings, in simulator-specific result and state versions. Keep the power capability out of the physical adapter. Block all edits in simulated standby except explicit wake. Retain the last simulated effect in the disposable device across runtime restarts.

## Risks / Trade-offs

A device could accept two levels yet move at the same speed. Display only the setting. A lost response can hide an applied change. Keep the interruption flag, command history and explicit Refresh recovery. A new helper must observe the projector before it can edit the motor.

## Migration Plan

The shipped simulator keeps its own seven-byte effect and power flag in one simulator-only SQLite row. Store them together at the moment of change, independently of a potentially stale observation. A supervisor-held simulation retains the same state in its device object. Real deployments require no storage migration. Start the compatible runtime before the matching helper. On restart invalidate freshness, settle outstanding work as uncertain and never replay it. Use the existing qualified deployment process and stopped backup.
