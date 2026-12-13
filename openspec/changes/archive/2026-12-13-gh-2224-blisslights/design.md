## Context

The runtime container cannot use CoreBluetooth directly. A Sky Lite accepts all seven effect fields together. The first qualification trial lost feedback after a successful write.

## Goals / Non-Goals

Provide explicit status, pause and resume for one enrolled projector. Leave power, scenes, automation and other settings with the vendor.

## Decisions

Use profile 2.0 commands, occurrences and synchronized state. The dashboard dispatches blisslights-control through the core. The module records admission before sending blisslights-work to one zero-scope Mac responder. Only the result for that request from that source may complete the operation. Expiry before admission refuses work. A bounded operation deadline covers discovery, qualification and verification after admission. No waiting queue or automatic retry.

The Mac owns Bluetooth, a private writer lock, consumed request IDs and the previous motor with a digest of the other fields. It authenticates the session, compares two fresh reads and saves recovery information before a pause. Resume uses a new read. A mismatch invalidates recovery. End every session to yield to the app.

The module commits the device and page state with SDK outbox events. Interrupted writes remain uncertain after restart. Only a new explicit observation can reopen control. Dashboard age uses the observation timestamp. Freshness expires after two minutes. No background Bluetooth polls.

## Risks / Trade-offs

A lost response can require the physical button. Conservative refusal is preferable to overwriting a manual change. Retain credentials, raw settings and hardware identifiers only on the host. Simulator and browser checks use synthetic values.

## Migration Plan

No existing configuration changes. Enable only with a separately selected installation and enrollment. Disable by removing the optional section and stopping the helper after outstanding work finishes. Keep its private recovery data.
