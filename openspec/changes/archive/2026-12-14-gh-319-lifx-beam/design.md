## Context

The module queues one operation per device and marks an accepted command started immediately before its write. The Beam reports one whole-light reading and a separate variable-length sequence of zone colors.

## Goals / Non-Goals

Enable manual whole-light controls for the qualified Beam. Leave zone editing, scenes, effects, automatic status, deployment and live verification out of scope.

## Decisions

Use the existing writer lease, deadline, outbox and queue. Give the Beam no native modes. Publish its multizone flag and last complete count on lifx-light/2.2. Keep older schemas intact. A snapshot reads the count in the same queue turn as LightGet. An unknown count remains explicit. No addresses or per-zone colors leave the module.

For each brightness command read a fresh complete extended response. Scale each brightness relative to the brightest zone so the requested percentage sets the peak. Preserve dark zones and all hues, saturations and kelvins. When all zones are dark, use the requested level for each while keeping its color. Use one immediate absolute write and require its acknowledgment. Whole-light color and temperature explicitly replace the pattern.

## Risks / Trade-offs

A partial response cannot preserve the pattern. Reject it before recording a write. Never fall back to a uniform color. One extended packet fits 82 zones, including the observed 61. Larger layouts need separate work. The existing failure and restart rules apply without a storage migration. A lost acknowledgment leaves the effect uncertain. No reconnect replays a command.
