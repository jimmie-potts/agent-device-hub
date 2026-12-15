# Reachy Mini

The statically shipped TypeScript module owns one explicitly configured Reachy
MuJoCo simulator or a supervised Mini Lite through the [Mac USB helper](#supervised-mac-usb-pilot). It uses the existing SDK, private SQLite responsibility/outbox,
core tracking and module-owned React controls. Companion personas and speech
remain with their current owner. The accepted definition is
[qualification #619](https://github.com/jimmie-potts/agent-device-hub/issues/619).

## Simulator

Simulator configuration names
`id`, `endpoint`, `configurationRevision` and `ownership: "exclusive"`.
The endpoint is a numeric loopback HTTP origin with an explicit port and no
credentials, path or query. There is no discovery or hardware fallback.
Status inspection and opening controls never move the robot.

Notice and attention use 600 ms antenna stages within ±0.2 radians, followed
by a 600 ms neutral stage. Neutral is an explicit pose request. Vendor code
can also send holding targets to head/body. These bounds are software
candidates and establish no physical safety or settling tolerance.

Manual gestures require Take over. Automatic expression defaults off, honors
Quiet and current robot observations, needs an opportunity that still matches
its session through the shared session read function, and never catches up
after reconnect. Unconfirmed work
alone does not refuse a waiting approval.
Validated source identities are durably fenced before policy suppression, so
redelivery after enablement, resume or restart cannot replay a discarded event.
Stop cancels only a known owned vendor task and latches automatic expression
off until Resume automatic expression. Task cancellation leaves the last
target active and is never labelled physical stopping.

Uncertain writes retain a hold. An unknown UUID cannot be cancelled by
guessing or cancelling every vendor task. Restore vendor/manual ownership,
then submit a guarded new command from the owner with explicit recovery acknowledgment.
Refused recovery preserves the original hold; uncertain recovery replaces it
and requires a new acknowledgment. Definitive guarded recovery records the new
command and prior hold, permitting fresh controls while retaining the original
uncertain outcome in history. Takeover alone sends no stored held UUID.
Restart reports unfinished responsibility without resending movement.

From the worktree root with Node 24, build, then run
`npm run test:reachy:built`, affected event/SDK/runtime tests,
`npm run test:reachy:browser`, build/type/lint and workflow checks.
Tests use fake transport or dedicated loopback simulation, never a household
device. Actual vendor-simulator evidence is distinct from fake transport,
installed-client, USB and physical acceptance.

For actual-vendor acceptance, first start the exact qualified #619 source and
hydrated MuJoCo assets on a dedicated `127.0.0.1:18861` daemon with headless,
media disabled, telemetry disabled, dataset preloading/update disabled and no
startup/shutdown wake or sleep. Confirm simulation identity before proceeding.
The runtime/browser harness needs Linux; its private-file checks use `/proc`.
In that disposable Linux checkout, explicitly run:

```sh
REACHY_VENDOR_EXERCISE=1 node apps/runtime/dashboard/tests/reachy-vendor.browser.ts
```

The exercise uses browser controls and writes private phase/result files under
`/tmp`. At `await-daemon-loss`, stop only that owned daemon process; at
`await-daemon-restart`, restart the same pinned simulator. The exercise checks
unavailability and recovery without replay. This is a manual qualification
check, separate from ordinary fake tests and hosted CI. A temporary loopback
relay needed by a disposable Linux container is test infrastructure and does
not qualify any production host route. Do not expose the vendor API broadly.

## Supervised Mac USB pilot

The operator must first review the source, qualify the selected release and
confirm the installation owner, the connected USB Lite and the exact sequence
of permitted gestures. Keep USB identity, credentials, approval and every
observation private. A future spoken name belongs to the companion profile.
Changing it cannot rename the hardware route or grant permission to move.

Use the [Mac container operator](../../docs/bunny-container.md) for the selected
production revision with device control enabled. Keep the current configuration
and private state for other modules. Select exactly one `reachy-mini` section.
A store for another target is refused. Preserve that store for its owner.

```json
{"id":"mini-lite-usb","backend":"mac-usb","configurationRevision":1,"ownership":"exclusive"}
```

Use a dedicated edge credential with role `reachy-mac`, source
`bunny/parts/reachy-mac`, empty scopes and the digest of a fresh private
token. The helper connects to the loopback SDK at `http://127.0.0.1:18788`.
Its connection can register, report samples and results, check individual
stages and receive a finite program or its interrupt. Only a dashboard
session can issue manual controls. MCP reads cached evidence. There is no
USB mount or vendor listener in the container.

### Before the first gesture

1. Obtain exclusive handoff from the operator. Stop competing apps and direct
   SDK clients under their own procedures. The vendor app lock cannot exclude
   every client. The helper requires a single local listener at
   `127.0.0.1:8000` holding the serial port, a ready physical Lite backend on
   API 1.16.0, enabled motors, fresh heartbeat, free app lock, no competing
   task and `no_media: true`. A default desktop session may fail this check.
   Leave the daemon alone in that case. Its startup can run firmware setup
   and its lifecycle can move the robot. This procedure never changes
   firmware or starts, stops or reconfigures the daemon.
2. On the Mac, use the reviewed Node 24 build. Run
   `node modules/reachy-mini/dist/src/mac-pilot.js --identify /absolute/private/identity`
   in the worktree root with a new file in a private directory (0700).
   This reads USB inventory and port ownership only. Check the adapter and
   its two sibling devices against the selected physical unit. The resulting
   file contains a private digest. Never adopt an unexpected replacement.
3. Prepare a new 0600 JSON file in the same directory with the following
   fields. Keep it outside any checkout. Consume it only during supervision.

   | Field | Required value |
   | --- | --- |
   | `handoff` | `"exclusive"` after handing off manual control |
   | `deviceDigest` | The verified digest without its newline |
   | `token` | The private credential, 32 to 256 base64url characters |
   | `configurationRevision` | The positive revision in the selected section |
   | `expiresAtMs` | UTC epoch milliseconds within the next 15 minutes |
   | `sequence` | One to 16 approved steps in exact order, each with `gesture` and boolean `automatic` |

4. Only after sequence approval run
   `node modules/reachy-mini/dist/src/mac-pilot.js --supervised /absolute/private/permit.json`.
   A nonzero exit means the pilot failed or lost its route. After the
   private file is validated, look beside it for a `.diagnostic` file
   with a bounded reason. An earlier admission failure writes no file. Confirm the physical USB label
   and fresh state in the dashboard before Take over. A permit limits the next
   requests. It never initiates one. An automatic step additionally requires
   explicit enablement or resume and a live qualifying event. Never leave the
   pilot unattended.

### Stop and return control

Use Stop task to latch takeover and request cancellation of a known owned
task. Confirm the result at the daemon and watch the robot. A stopped task
may leave a holding target active. An interrupted gesture, missing reply, stale stream or unknown
effect requires manual inspection. The helper never guesses an ID or retries
a gesture. A held operation requires explicit recovery acknowledgment and a
separately approved neutral request with fresh guards.

After observing no active task, exit the helper with Ctrl-C. Check that
the dashboard loses the helper, remove its credential and module selection
through the same reviewed operator procedure when retiring the integration,
then return control explicitly to the vendor operator. A process crash leaves
`~/.bunny-mini-lite-pilot.lock`. Clear that lock only after independently
confirming the old writer is gone and the device is under manual control.
Keep the consumed permit's `.used` marker. Reconnect with a fresh permit
after a new handoff. Loss of helper availability alone cannot distinguish a
daemon failure from a disconnected robot. Correlate the dashboard with the
daemon status and USB inventory separately.

The installed pilot still needs observed amplitudes, stopping, Quiet and
resume behavior, USB loss, daemon and host sleep recovery, MCP reads,
isolation and repeatable manual handback. No simulator frame or transport
receipt establishes those results. Camera, microphone and robot audio stay
outside the pilot.
