## Context

The Reachy Mini Lite gesture pilot keeps its media server off. The Mac
and Windows inputs have separate device owners. No deployed field of view,
clock accuracy or camera availability can be assumed. This change crosses
the SDK boundary and handles sensitive observations, so it needs a design.

## Goals / Non-Goals

A new or lost track or an unresolved activity can request a brief local
observation in a qualified zone. Return only structured evidence that the
requester may use while the same association remains current. Keep
enrollment, recognition profiles, user prompts and physical qualification
separate. No camera is enabled by installation or startup.

## Decisions

- Use a dedicated credential for each helper. Bind the selected source to
  its own connection and an interruptible SDK endpoint, as in the existing
  motion and music owners. Reusing those credentials would grant access
  beyond their purposes. Frames stay with the local analyzer. Keep device
  identifiers, appearance data, templates and names off the wire.
- Companions owns the request and its bounded candidate set. It checks
  current authority and coverage for a purpose, plan, floor, zone, view and
  track generation. Opening a stream registers availability only. Start
  with the best eligible view. Consult a second view only if uncertainty
  remains and time permits. A conflicting or obstructed view cannot prove
  identity or activity.
- Use a five-second event deadline including cleanup, one fresh sample per
  selected host, a single in-flight request per source and a thirty-second
  cooldown per repeated track and purpose. Expire observations at the
  earlier of two seconds from sampling and the event deadline, allowing
  for clock uncertainty. Revalidate at consumption. No duplicate event or
  reconnection replays a capture.
- Bind AVFoundation to the selected, idle Mac video input and
  MediaFrameReader to the selected idle Windows color source. Require
  already-granted authority. Never choose another input. Abort on loss
  of track, permission, view, time, connection or owner. Release handles
  and transient buffers. Quarantine a source if release is uncertain.
  Limit detections to the selected non-overlapping image region. Monitor
  the live input pipe and deadline in each child even during blocking
  native calls. End both camera connections if the owner fails.
- A successful SDK reply means only that work was admitted. Correlate
  the eventual observation using its envelope, connection, event and
  request IDs. Submit it as an owner-addressed command so duplicates,
  stale results and unsolicited reports cannot enter a reader stream. Use existing errors, safe counts and parent traces. A
  transient association grants no durable profile or conversational
  authority. Restart discards outstanding work and evidence.

## Risks / Trade-offs

A five-second budget can reject a slow or busy device. An unqualified
clock or unverified busy state also prevents capture. These cases reduce
coverage while preserving ownership. No migration is required for a
configuration with no sources. Live behavior needs separate privately
observed tests, including prompt handle release on each host.
