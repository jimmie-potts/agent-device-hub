## Context

The qualified Beam supports one complete extended zone write. Its last whole-light reading cannot describe a pattern. A browser can disappear during a command.

## Goals / Non-Goals

Allow editing a draft, saving named copies across clients and explicitly controlling playback. Leave agent colors, device discovery and the A19 unchanged.

## Decisions

Share a deterministic palette and frame function between the preview and the module. Use a bounded, revisioned core library and the same operator admission as lighting layouts. Metadata never calls a bulb. Route guarded pattern commands through the LIFX SDK handler and queue. Only the module schedules physical frames. Sample elapsed time with at most one outstanding turn and skip missed work. Stop cancels future frames. A manual command supersedes playback except for dimming, which changes its scale. Keep the complete original and expected output in volatile memory. Check fresh power, layout and zone values before overwriting or restoring. Invalidate on divergence, uncertainty or restart.

## Risks / Trade-offs

Fresh reads cost latency but protect manual changes. Permit small wire rounding observed on the qualified fixture. Preserve the ADR 0012 distinction between an acknowledged first write and subsequent playback state. Exercise slow responses and interruption with simulated time. No live smoothness claim follows from those checks.
