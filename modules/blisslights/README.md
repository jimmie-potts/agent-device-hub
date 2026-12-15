# Sky Lite rotation

Open **Lighting → BlissLights → Sky Lite rotation** and choose **Refresh**.
Refresh reads the projector once without changing it. The page shows red,
green, blue, stars, motor, brightness and breathing together with their age.
These are raw values from 0 to 255. A dark effect or a missed reading cannot
establish power. After two minutes or a failed request, the page shows the
last known values until the next successful refresh.

If all light channels are zero, brightness is zero or breathing is active,
the page reports rotation as unknown and disables both rotation controls.

**Pause rotation** saves the motor speed privately. **Resume rotation** uses
that speed only if the same effect is still paused. A change in color, stars,
brightness or breathing invalidates the saved speed. Use the physical button
or the vendor app if the page cannot resume. After a lost reply, check the
projector and refresh. The helper never schedules a restore or retries a write.

## Source and host boundaries

The runtime owns one device, `sky-lite`. Its optional `blisslights` section
takes only a nonnegative integer `configurationRevision`. Bump it when replacing
the enrollment. The page uses the tracked `blisslights-control` family.
The SDK carries `blisslights-work` to the Mac and returns
`blisslights-result` on the same trace. The runtime publishes
`device/2.1` and `blisslights-state`. The 2.1 result and state schemas carry
all seven settings. Install the runtime before the matching Mac helper.
The runtime accepts 2.0 results and keeps older readings rotation-only
until a 2.1 reading replaces them. Only the Mac talks to Bluetooth.

The Mac helper runs under one account. A separate deployment must provision
all of the following privately, with the phone app disconnected.

- Give the helper its own edge credential with role `blisslights-mac`,
  source `bunny/parts/blisslights-mac`, empty scopes and the SHA-256 digest
  of its token. It may respond and publish only for this device.
- Create `~/.bunny-blisslights` with mode `0700` and an owner-only
  `enrollment.json` with mode `0600`. It contains six strings. Set `url`
  to the loopback runtime origin with explicit port and `token` to the
  corresponding private bearer token. Set `id` to the exact noble peripheral
  identifier and `field` to manufacturer bytes 4 through 7 in wire order as
  eight lowercase hex characters. Verify both against one selected device
  during separately authorized enrollment. Set `name` and `password` to its
  private mesh credentials, each 1 to 16 UTF-8 bytes. Never guess defaults.
- Use Node 24. Build the checkout with `npm ci` and `npm run build`. On the
  Mac only, install the pinned binding with `npm ci --prefix apps/blisslights-mac`.
  The foreground entry is `node apps/blisslights-mac/index.mjs`. It needs
  macOS Bluetooth permission. Keep the private directory and databases local.
  Stop the process before changing enrollment. A lost SDK connection or a
  stalled native call ends the helper. Restart only after checking ownership,
  then refresh.

Each operation releases its connection. The helper refuses a busy or ambiguous
target, uses type `0x68` and firmware `v001.13`, and requires an active,
non-breathing effect for changes. It sends the six current lighting fields unchanged with
the new motor value, then compares a fresh reply with all seven fields.
The private database holds consumed request IDs, a recovery flag, the motor
and a digest of the remaining fields bound to enrollment.

## Verification

See [Sky Lite checks](../../docs/development.md#sky-lite-rotation-checks).
Simulation uses the same writer and SDK messages with a synthetic projector.
Only an authorized installed exercise can verify discovery, phone handoff,
physical pause and resume. Do not run the helper for source checks.

[Protocol reference](https://github.com/vik-pfqld/blisslights-telink-ha/tree/4469d77d5ca6d1780b487c1f05428aff3bc23a82)
and [license](../../apps/blisslights-mac/NOTICE).
