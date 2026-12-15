## Context

The projector accepts all seven bytes together. The existing module owns the synchronized observation and the Mac writer owns Bluetooth and the durable uncertainty fence. Both issues need one verified write.

## Goals / Non-Goals

Allow explicit lighting edits through the existing operator page. Leave rotation, power, breathing, enrollment, automation and the phone protocol unchanged.

## Decisions

Use additive 2.1 control and work schemas for Apply. Preserve 2.0 actions, existing readback and result formats. The gateway selects the version, the owner validates the configuration and generation, and the writer checks two full samples against the expected observation. Only the five lighting fields can be requested. The owner checks the complete verified result against the intended effect. State 2.2 carries the previous visible layers after a verified edit. A mismatched observation, failed operation or restart invalidates them. Restoration always requires an explicit Apply.

Use the existing SDK request, parent trace, status, durable consumed IDs and outbox. Follow ADR 0012 for admission expiry, failed refusals, observed success and uncertainty after a possible write. Keep private values out of logs. No alternate Bluetooth transport or automatic retry.

## Risks / Trade-offs

A manual change between reads invalidates an edit. A lost report requires Refresh. Missing remembered levels require explicit choices. A dark target could mean standby, so refuse it. No percentage mapping is promised. Confirm endpoint and midpoint behavior separately on the enrolled device before exposing controls. The Mac helper and runtime ship together. The simulator and existing module, gateway and dashboard checks exercise the same path.
