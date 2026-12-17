## Context

Shared plug limits dispatch generic power commands against fresh plug observations. Sky Lite exposes no generic power capability. The simulator owns its own power and effect, including across a supervisor restart. This change warrants a design because it crosses the dashboard, gateway and writer and changes persistent simulated state.

## Goals / Non-Goals

Match the plug limit controls and continuous-run semantics. Support one cancellable delayed On. Exclude physical power, hardware configuration, effect slots and weekly routines.

## Decisions

Use one simulated device clock. Store power, the original run start, enabled flag, duration, delayed wake and effect together. Evaluate elapsed deadlines on access, including after downtime. Use the scheduled wake as the next start even if the entire run elapsed. Only the observed deadline or the normal freshness limit invalidates a reading. The browser can display elapsed time but cannot dispatch a timer action on its own.

Use versioned Sky Lite control, work, result and state bodies under ADR 0012. Reuse the authenticated browser, tracked request, revision checks, runtime outbox, trace and writer interruption fence. Compare the simulated power and timers as well as the seven fields. A saved timer requires fresh readback. The real owner and writer refuse before contacting hardware. Keep private values out of logs.

## Risks / Trade-offs

A stale page cannot prove a deadline fired. Require Refresh. Resolve a lost verification through a new observation, never by resending. A manual On clears delayed On. Manual Off preserves the limit for the next run. Timer settings leave every lighting field unchanged.

## Migration Plan

The shipped simulator alone upgrades its private row. Treat an old on state as having unknown elapsed time. An enabled limit then ends that run conservatively. A refused or failed transaction retains the earlier settings. Keep old message versions readable. The Mac runtime needs no physical state conversion.
