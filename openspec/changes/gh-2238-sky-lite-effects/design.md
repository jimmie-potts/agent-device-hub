## Context

#2238 extends an editor backed by a tracked module owner and one Mac writer. A last-selected scene cannot identify a current effect. The owner chose lighting-only B.U.N.N.Y. looks.

## Goals / Non-Goals

Support previews, private cross-browser persistence and deliberate edits. Leave hardware slots, motion, breathing and power alone.

## Decisions

- A look contains the five fields used by Apply. The browser loads a copy into the draft. Only Apply can submit lighting to the existing writer, retaining its observation and uncertainty checks.
- Keep a bounded private library with the Sky Lite module. Add an independent row per simulator or hardware context in the module database. Persist it alongside the command ID, snapshot and tracked outcome in the outbox transaction. Startup reads this row without making a projector reading current. A missing row means an empty library.
- Version control and state at 2.4 for library changes. Use generation and configuration checks for concurrent edits. Save and delete are owner-local commands. They cannot refresh a reading, affect its expiry or clear a device error. Keep the last device outcome separate. Use the same trace, registry refusals and no-replay policy as existing edits.
- Allow 24 custom effects, each with a trimmed NFC name of 1 to 40 Unicode characters. Reject control characters, duplicate names ignoring case, blank names, preset collisions and unlit drafts. Confirm a replacement against the previewed record. These bounds are local product choices.

## Risks / Trade-offs

The library travels with private synchronized settings. Keep names and values out of diagnostics. A stale confirmation or changed generation requires a new decision. A failed transaction preserves the old library. After a lost response, inspect synced state before acting. Older releases ignore the additive table. Use a stopped backup and the established qualified installation and recovery procedures.
