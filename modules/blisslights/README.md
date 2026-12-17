# Sky Lite controls

Open **Lighting → BlissLights → Sky Lite controls** and choose **Refresh**.
Refresh reads the projector once without changing it. The page shows red,
green, blue, stars, motor, brightness and breathing together with their age.
These are raw values from 0 to 255. A dark effect or a missed reading cannot
establish power. After two minutes or a failed request, the page shows the
last known values until the next successful refresh.

If all light channels are zero, brightness is zero or breathing is active,
the page reports rotation as unknown and disables both rotation controls.

## Lighting

Start with a fresh, steady effect at brightness level 1, 2 or 3.
Choose a **Nebula color**, **Overall brightness** or **Star intensity**.
The projector determines the star color. The intensity scale uses raw values.
It does not measure perceived brightness.

**Stars only**, **Nebula only** and **Both** edit the draft. Choose a color
or a positive star intensity when a previous value is unknown. Turning off
both layers or setting brightness to zero is unavailable. Neither is a
verified way to switch off the projector.

Choose **Apply** once. The writer compares two fresh readings with the
starting effect, sends one change and checks all seven settings. A successful
change preserves the motor, breathing and any channel you left alone.
Refresh discards unsent edits. A changed reading, missed verification or
runtime restart can discard earlier layer values. Check the projector and
refresh before deciding what to do next.

## Presets and custom effects

Choose a B.U.N.N.Y. preset or one of **My effects** to preview its nebula
color, star intensity and brightness in the lighting draft. The swatch and
values describe the draft. The projector readings above it stay unchanged.
Choose **Apply** to send the draft. Motion stays the same. Return to steady
before editing a breathing effect.

To keep a draft, enter an **Effect name** and choose **Save effect**.
B.U.N.N.Y. stores up to 24 private effects across restarts. Names allow up
to 40 characters after trimming and Unicode normalization. Capitalization
alone does not distinguish names. Preset names are reserved. To update an
existing name, choose **Replace effect**, compare both sets of values and
confirm. **Delete** also asks for confirmation. These library actions leave
the projector unchanged. After an interrupted save, check **My effects**
before deciding whether to save again.

The module uses version 2.4 control and state messages for the library.
The module database keeps simulated and real libraries separate. The Mac
helper receives only the existing lighting request when you choose Apply.
B.U.N.N.Y. does not read or overwrite factory presets or projector DIY slots.

## Breathing

Choose **Start breathing** to fade the clouds and stars together. They can
go completely dark and brighten again on their own. Choose **Return to steady**
to stop the fade. Each choice takes effect immediately and discards any
unsent lighting draft.

Both layers must be enabled, the motor setting must be nonzero and brightness
must be 1, 2 or 3. Only steady and breathing settings 0 and 1 are supported.
During breathing the dashboard leaves rotation unknown. Return to steady
before editing lighting or pausing rotation. After a missed verification,
check the projection and choose **Refresh** before making another change.

## Motor level

For a fresh, steady, moving effect with brightness 1–3, type a whole number from 1 to 255 and choose **Set level**. Editing the number sends nothing. Set level discards unsent lighting edits. Check the observed Motor value after the change. The setting does not measure physical speed. Use **Pause rotation** for zero. Resume restores the level saved by Pause.

## Simulator power

Only a disposable simulator shows **Turn off** and **Turn on** after Refresh. Standby retains all seven settings and blocks effect edits. After a simulator restart, choose **Refresh** to check the retained state. A dark effect may still be on. No hardware power state, wake command or effect retention is implied.

### Physical power is unverified

The [offline power module](src/mac/power.ts) prepares explicit On and Off
payloads for synthetic tests. The running helper has no path to send them.
There is no activation setting. Selecting a preset could replace the current
effect, so it cannot substitute for wake.

The [synthetic checks](tests/power.test.ts) compare two authenticated pairs
of lighting and configuration replies from one session. They check all seven
settings against a baseline and report whether configuration byte 7 is zero.
That byte may describe a remembered scene. Even two matching pairs leave
power unknown. Missing, stale, conflicting or unauthenticated replies give
no usable comparison. An echo, a dark breathing effect or a lost connection
cannot confirm standby.

Enabling either operation requires an independent indication of current
power for the enrolled model and firmware. Verify shutoff and Bluetooth
wake separately, including what happens to the previous effect. Keep the
existing single writer, fresh readback and refusal to replay uncertain work.

### Simulator timers

Choose **Refresh**, then **Auto-off**. Select **Maximum on time**, enter
1 to 10,080 whole minutes and choose **Save limit**. The limit starts
disabled with a four-hour duration. It applies on every run. Saving the
duration alone leaves the checkbox unchanged. Clearing the checkbox and
saving keeps the current power state.

Time counts from power-on. Refresh, lighting changes and restarts keep
the original start. If you enable a limit with an unknown start, or
shorten it below elapsed time, the simulator turns off immediately.

In standby, open **Power** and enter a delay of 1 to 10,080 whole minutes.
Choose **Schedule On**. You can replace or cancel this one-time start.
**Turn on** cancels it and starts a new run immediately. The recurring
limit still applies.

A deadline makes the last reading stale. Choose **Refresh** to see the
result. The simulator honors both deadlines across downtime. If the entire
run elapsed, the next reading shows standby. All seven settings survive.
After a lost reply, refresh before deciding whether to edit again.

The simulator uses version 2.5 timer commands and observations. The Mac
panel has no power timers. Hardware shutoff and wake remain unverified.
No projector storage or weekly automation is involved.

## Rotation

Different motor levels may produce the same physical speed.

**Pause rotation** saves the motor level privately. **Resume rotation** uses
that level only if the same effect is still paused. A verified Apply keeps the
saved level. An external change to the other settings invalidates it. Use the physical button
or the vendor app if the page cannot resume. After a lost reply, check the
projector and refresh. The helper never schedules a restore or retries a write.

## Source and host boundaries

The runtime owns one device, `sky-lite`. Its optional `blisslights` section
takes only a nonnegative integer `configurationRevision`. Bump it when replacing
the enrollment. The page uses the tracked `blisslights-control` family.
The SDK carries `blisslights-work` to the Mac and returns
`blisslights-result` on the same trace. The runtime publishes
`device/2.1` and `blisslights-state`. The 2.1 result and state schemas carry
all seven settings. Apply uses the 2.1 control and work schemas.
Breathing uses 2.2 control and work schemas with an explicit boolean target. Only
the runtime supplies the expected settings and observation time. A new
helper must supply a fresh observation before it accepts Apply or a breathing change. State 2.2
also carries the previous layers for manual selection. Install the runtime
before the matching Mac helper.
Motor and simulated power changes use 2.3 control and work schemas. The simulator has a separate power observation in its 2.3 result and state. The runtime refuses power for hardware and the Mac writer has no power actuator. Motor edits check the full effect twice before and twice after one write.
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

Each operation scans once. If there is no candidate after 2.5 seconds, the
helper keeps listening in 2.5-second intervals for up to 10 seconds total.
It reserves at least 8 seconds of the existing command deadline before
connecting. A missed scan never triggers another request.

Each operation releases its connection. The helper refuses a busy or ambiguous
target, uses type `0x68` and firmware `v001.13`, and requires a steady effect for rotation and lighting edits.
Rotation changes only the motor. Apply changes only the requested lighting
fields. Both compare a fresh reply with all seven intended values.
A breathing change requires two equal reads matching the current observation,
one write affecting only breathing and two complete matching readbacks.
The private database holds consumed request IDs, a recovery flag, the motor
and a digest of the remaining fields bound to enrollment.

## Verification

See [Sky Lite checks](../../docs/development.md#sky-lite-rotation-checks).
Simulation uses the same writer and SDK messages with a synthetic projector.
Qualify each lighting operation on the enrolled model and firmware before
enabling it in a deployment. Record visual observations separately from
numeric readback. A matching reply cannot verify perceived brightness,
physical movement or availability to the phone. Do not run the helper for source checks.

[Protocol reference](https://github.com/vik-pfqld/blisslights-telink-ha/tree/4469d77d5ca6d1780b487c1f05428aff3bc23a82)
and [license](../../apps/blisslights-mac/NOTICE).
