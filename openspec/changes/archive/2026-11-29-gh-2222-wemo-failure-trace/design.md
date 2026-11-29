## Context

The Wemo transport authenticates the configured socket through setup and metadata, then calls the final owner guard immediately before the power request. Failures after the guard leave the existing uncertainty hold, whether or not the device applied the request.

## Goals / Non-Goals

Record only the observed transport or owner stage. Preserve the current refusal, dispatch, readback, hold and receipt paths. Physical reproduction and raw capture are outside this change.

## Decisions

- Carry closed classifications beside the internal attempt result. Project the public outcome explicitly as before.
- Record one fail-open SDK child span with the existing power call's context. Telemetry completion does not gate processing.
- Register a new diagnostic profile. Include the HTTP response status only when observed and reject the new fields under older profiles.
- Use an HTTP simulator for distinct lost responses with and without application. The test checks the same public uncertainty and replay fence in both cases.

## Risks / Trade-offs

A timeout before a lower-level classification settles gives the owner deadline classification. It cannot confirm whether the device received or applied a write. Prior traces cannot acquire facts that were not recorded.
