# Pixoo module

The Pixoo as a B.U.N.N.Y. runtime module, `pixoo`
([#843](https://github.com/jimmie-potts/agent-device-hub/issues/843), epic
[#827](https://github.com/jimmie-potts/agent-device-hub/issues/827)). It hosts
the Pixoo's library, player and presentation from divoom-app-upgrade, which
arrived as a snapshot for
[#25](https://github.com/jimmie-potts/agent-device-hub/issues/25). It follows
[ADR 0012](../../docs/decisions/0012-bunny-event-platform.md) and the
[module API](../../packages/sdk/README.md#modules) 1.3.

The runtime ships it through `src/module/registration.ts`, which wraps
`pixooFactory` and declares its place after playback. Installation and
representative physical evidence belong to the accepted
[#840 cutover](https://github.com/jimmie-potts/agent-device-hub/issues/840).
The old divoom-app-upgrade service is stopped and retained for manual return.
Its repository was archived under
[#936](https://github.com/jimmie-potts/agent-device-hub/issues/936) on
2026-10-30, so no further fixes originate there; removing the retained service
remains [#839](https://github.com/jimmie-potts/agent-device-hub/issues/839).
The Pixoo pages are #932. The optional library [migration](#library-migration)
(#931) remains available, but the selected fresh setup starts an empty library.

## Commands

Run these from the repository root with Node 24 (see
[Pixoo module checks](../../docs/development.md#pixoo-module-checks)):

```bash
npm run build          # includes tsc -p modules/pixoo/tsconfig.json, before the runtime
npm run typecheck      # includes the module, its tests and its fixtures
npm run test:pixoo     # builds, then runs the moved Vitest suite and the module's node:test suites
```

## Layout

| Path | Contents |
| --- | --- |
| `src/module` | The runtime module: `module.ts` (`createPixooModule`, `pixooFactory`), `control.ts` (command handling, `PixooControl`), `configuration.ts` (`configurePixoo`, `convertPixooSettings`), `transport.ts` (the HTTP transport and `SimulatedPixoo`), `schemas.ts` (its 2.0 families), `store.ts` (its own rows) and `render-worker.ts` |
| `src/frontend` | The browser-only `./frontend` contribution: Library uploads/catalog/rendering/previews, playlist editing, Player, Monitor and Settings controls in the shared dashboard (#932) |
| `src/core` | Shared schemas for requests, presentation settings, Monitor filters and Now Playing |
| `src/device` | The fake (simulator) adapter, the HTTP adapter and its transport, hosted GIF files, and the device qualification functions |
| `src/library` | SQLite catalog, playlists, checkpoints and media retention; `Library.attach` opens it in the module's database |
| `src/media` | Bounded rendering through sharp, GIF encoding and decoding, the media store and its child process |
| `src/playback` | The player, traversal and the library-backed store |
| `src/presentation` | Monitor presentation over the shared view of `session/3.0`, the agent dashboard renderer, Now Playing cards over `playback/2.0` or `playback/2.1` and the pixel font |
| `src/migration` | The [library migration](#library-migration): reading the installed library (`installed.ts`), the copy (`migrate.ts`), the verifier (`verify.ts`), the report (`contracts.ts`) and a synthetic library of the installed schema (`synthetic.ts`) |
| `tests/unit`, `tests/integration`, `tests/helpers` | The moved Vitest tests, which run from `dist/tests` |
| `tests/module` | The module's node:test suites: the module test kit, its behavior, its configuration, its store on a full database and the library migration |

## Frontend

The explicit `./frontend` entry exports the module's `frontend` contribution,
`PixooDisplay`, `MediaPicker` and `PlaylistEditor` (#1154). The same glass card
appears on Home, the Pixoo device page and Player. Display/Content tabs keep the
artwork mounted; drafts survive tab switches. In the dashboard the Pixoo is one
device (#1950): its page is **Display**, which links **Advanced playback**
(Player) and **Device settings** (Settings), beside **Media** (Library and
Playlists) and **Agent status** (Monitor). The shell owns those tabs; every
page keeps its address and its own reads and commands. The Display face also renders
optional shell-owned Work/Free/Quiet controls for a saved individual Hub-mode
exception. This uses the existing `context.ui.ModeChoice` slot without another
connection. The Pixoo takes the Hub's modes as its own
([ADR 0014](../../docs/decisions/0014-pixoo-follows-the-hub-mode.md)), so its
reported mode names the saved choice directly; the card has no separate native
mode buttons. The Player page's Display mode select still sends Work, Free or
Quiet to the device directly.

On the Home grid (#1672) the card reads the shape from the shell's optional
`context.presentation` and draws compact content (`compact-card.tsx`) from the
same hooks and command path: a Small square shows the name, state, active media
and caption; Wide and Tall add Screen on and off, playback (Previous,
Pause/Resume, Next) while a session exists and one result line; Large square
puts the media on top, as large as the controls under it allow, and adds
brightness with Apply. While the controls are disabled the result line gives the
reason (stale records, a command still settling, held or queued changes) before
any earlier result, with the full text in its title. The card reads its player
again when the display record changes, except for its Monitor fields
(`player-key.ts`): the Monitor's page turns say nothing about the player. The options menu's Device details opens the
full card with its Content tab, playlists and mode exceptions. Off the grid the
card is unchanged.

The picker shows six referenced media previews per page. Visible GIFs animate
from decoded frames; pause, reduced motion, hidden pages and unmount release
animation frames. Search, paging and selection send no command. Play is explicit
and requires fresh owner, mode, capability and command records. Previews remain
illustrative, never physical observations.

The card's playlist editor creates a named, populated, repeating playlist in one
owner transaction. The existing create operation accepts optional `playlistId`
and `items`; legacy empty creation remains valid. Duplicate identities and
invalid initial items leave no partial row. Saved edits carry the captured
playlist revision. Existing item identities and timing survive reorder/removal;
new items use the library defaults. Save does not replace a frozen active
session. Restart with changes is explicit. Older non-repeating lists require an
explicit Enable loop save before Play is available.

The dashboard's build collects it separately from the Node registration. Its
Playlists page follows this module's `device` and `pixoo-playlist` records through
the shell's existing connection and uses the shell's shared UI and command
attempt component.

Selecting a playlist and editing its draft name change only local form state.
Save sends one `pixoo-playlist-change` with the draft's captured playlist
revision. The saved owner name and revision stay separate from acceptance and
the tracked command result. Invalid, unchanged, stale or locked drafts cannot
save; read-only callers get no editing controls. Reload and reconnect send no
commands. Create, duplicate, delete, repeat/shuffle options and item changes
use the same revision-checked command path. Options and item order/timing are
drafts until explicitly saved; a changed owner revision requires reloading.
The media picker reads bounded catalog pages and referenced thumbnails.
Larger item edits that exceed the existing HTTP command limit are refused
before sending. Read-only callers can inspect saved playlists and thumbnails.

Choose a PNG, JPEG or GIF up to 10 MiB, then use Add media. Choosing the file
changes only the browser draft. The shared command component retains the
request identity and displays the owner's completed or uncertain result; it
never stores or resends the file. A completed asset change refreshes the
catalog, whose search and pages use the existing content reader without
changing compatibility evidence. Importing media does not start playback.
Read-only users can browse but have no upload form.

Inspect loads the selected rendition's preview metadata and PNG frames by
reference. Preview animation is explicit and illustrative; it never starts
device playback. The canvas renderer reuses `apps/dashboard/src/pixoo-media.tsx`
at `bf11587c`, decoding authenticated image bytes and releasing owned bitmaps
when the view changes. The dashboard's image content policy remains unchanged.
The selected media view lists saved renditions and keeps fit, scaling and padding
as drafts until Render preview. Rendering preserves the original and existing
renditions; Delete media requires confirmation and uses the owner's existing
reference-preserving deletion. Upload, render and delete share one command
attempt. Use in playlist opens the existing playlist editor; its media picker
selects the saved rendition explicitly.

Player reads a bounded frozen-session snapshot and timing through the module's
authenticated `player` content reference. The read accepts no query and changes
no playback state. Playback, display mode and restart-with-changes use the
existing tracked commands and device generation guards. Saved playlist changes
stay separate from the active session until an explicit restart. The remaining
time is a local estimate, with no polling or physical-telemetry claim.

Monitor reads copied session facts and cached preview frames through bounded
content references. Search, filters, cadence and Now Playing choices stay local
until explicitly applied. The page offers the shell's saved-mode choice in place
of the retired Show monitor and Select Media buttons; reading the page never
activates presentation. Dismissal acknowledges
only the Pixoo consumer. Session labels link to the shared Sessions page. A
title-only or cached-preview change advances the display record revision even
when its small summary is unchanged, refreshing the page without polling.

Settings shows the safe configuration projection and current device facts.
Address, profile and hosted-GIF setup use the runtime configuration file and a
restart; the page provides no second configuration writer. Brightness and screen
controls use tracked commands. Requested brightness is distinct from observed
telemetry. Read-only callers can inspect both pages without mutation controls.

`src/frontend/library.tsx` adapts the original `apps/web/src/library.tsx` at
`0777479c2fd7fbaca12d93e724ce8a2c15129b92`. Runtime reads and tracked commands
replace its local API; upload now requires an explicit Add media action.
`playlists.tsx`, `player.tsx`, `preview.tsx`, `monitor.tsx` and `settings.tsx`
adapt the corresponding source views at that same revision, replacing their
local API with the shared authenticated context.

This page reuses the playlist-selection and saved-owner-detail pattern from
`apps/dashboard/src/pixoo-media.tsx` at `bf11587c`, plus this module's existing
playlist schema and revision-checked command behavior. Its form is new for the
runtime's tracked command boundary; it does not use the legacy controller API.

## The module

### Configuration

The module's section of the runtime's [configuration file](../../apps/runtime/README.md#configuration):

```json
{"pixoo": {
  "device": {"id": "pixoo-local", "label": "Desk Pixoo", "address": "192.168.1.50", "profile": "pixoo64-hosted-2026-10-01"},
  "hostedGif": {"bind": "0.0.0.0", "port": 41240, "origin": "http://192.168.1.10:41240"},
  "presentation": {"version": 1, "filter": {}, "cadenceMs": 1000},
  "nowPlaying": {"version": 1, "media": "popup"},
  "playback": "presented",
  "quietBrightness": 20
}}
```

- `device.id` is the device's routing ID, unique across modules; `address` a
  private IPv4 address. The existing `pixoo64-smoke-2026-09-06` and
  `pixoo64-gif-2026-10-01` names select direct uploads. The
  `pixoo64-hosted-2026-10-01` name selects whole GIFs, and `simulator-v1`
  selects local simulation. Existing configuration files retain these routes.
- `hostedGif` is the listener the device fetches hosted GIFs from; a real
  device with the hosted profile needs it.
- `presentation` and `nowPlaying` are where the settings begin. Once the module
  saves its own, those win. A version 1 `presentation` may still carry the
  retired `mode` (`monitor` or `media`); it is accepted and ignored, as is the
  same member in a saved value, so an installed configuration needs no edit.
- `quietBrightness`, an integer from 1 to 100 (20 when omitted), is the
  brightness Quiet applies.
- `playback` names the `playback/2.0` or `playback/2.1` record Now Playing follows; without it,
  the playback owner's first record.
- The Pixoo's local API takes no token, so the module reads no secret.

`configurePixoo` refuses anything else with `invalid-request` and fixed text.
`convertPixooSettings({device, hostedGif, presentation, nowPlaying})` turns the
Pixoo service's `device.json`, `hosted-gif.json` and
`agent-monitor/{presentation,now-playing}.json` into this section, keeping the
Hub's device ID `pixoo-local`. It is an optional legacy utility;
[fresh setup](../../apps/runtime/SETUP.md) uses manually selected configuration
and does not run it.

### State

The module keeps only state it owns, in its SQLite file and its private folder:
- the library's catalog and the player's checkpoint, through `Library.attach`,
  with media under `media/`;
- its `pixoo_state` (revision counter, presentation and Now Playing settings,
  configuration revision, last outcome);
- `pixoo_commands`, the commands it accepted and has not completed, and
  `pixoo_handled`, the commands it completed in the last 24 hours, each with a
  SHA-256 digest of its family, subject and data;
- `pixoo_hosted_checks`, whether each multi-frame rendition's frames fit the
  hosted profile's GIF, by rendition and profile;
- `pixoo_art_copies`, private composition IDs, source hashes, rendition identities,
  profile, timing and expiry, with original bytes and rendered media under `art/`;
- the SDK's outbox.

`PixooStore` prepares its statements once. A settings save that
cannot commit, as on a full disk, throws SQLite's own error and leaves the saved
settings and the configuration revision as they were.

Its copies of the core's `session/3.0` records and of the `playback/2.0` or `playback/2.1` record
come from sync and are never stored. A copy that has not synced is tried again
after a doubling wait from 1 s to 60 s. An owner that has not answered since
the start, such as a playback owner that starts later, logs at DEBUG until that
wait reaches 60 s, then one warning. A copy that loses its owner warns at once,
and a recovery after a warning is one record.

### Families

It serves, through sync and as live states:
- `device/2.3`, kind `pixoo`, including exact-art moments and `rain-forecast` notices. The hosted
  route publishes `device/2.4`, which adds the extended staging declaration.
  While recent tracked brightness readbacks are available, both routes publish
  `device/2.5`. Acknowledged writes keep their terminal transmission evidence.
  Each readback identifies the request and the approved configuration and
  generation. The writer records a bounded read before the next brightness
  write. The latest 32 results stay available for up to a day. On restart an
  interrupted read becomes unavailable.
- `pixoo-display/2.1`: the Hub mode and any pending mode, the base on the display
  (`status` or `playback`), whether the status dashboard is drawn and current
  (`participating`), its filter, cadence and sessions, what the presentation
  shows, Now Playing, the player's state, item and last error, and the moments
  setting as `overStatus`. The module no longer publishes `pixoo-display/2.0`,
  whose closed enums named Monitor and Media; its schema stays registered;
- `pixoo-rendition/2.0` (2.1 above 1,000 frames) and `pixoo-playlist/2.0`: one record per catalog entry,
  with a removal when one goes.

A playlist holds at most 1,000 items, so every record fits the 256 KiB cap.
The start does not read the catalog. The module reads it once the start is
done, without reading any rendition's frames, and a sync that names
`pixoo-rendition` or `pixoo-playlist` waits for that first read, which is
served at the current revision without a publish. While no read of the catalog
has succeeded, as when a stored manifest is corrupt, such a sync is refused
`unavailable` at once; `device` and `pixoo-display` are still served. A failed
read is tried again after a doubling wait from 1 s up to 30 s. The first
failure of a run is one ERROR record, and the read that ends the run is one
INFO record. A multi-frame rendition's hosted check reads its frames once per
rendition and profile and is kept: at its import, before the import's outcome,
or, for a rendition the first read meets unchecked (as after the library
migration, #931), after the start, one at a time, listed as its timing allows
until then and published incompatible if its colors or timing do not fit.
Later reads of the catalog, later starts and playlist starts use the kept
checks. With 32 hosted 500-frame renditions, the start went from 10.9 s to
0.4 s and a playlist edit from 11.4 s to 0.3 s.
Every record carries the revision of its last change, from one stored counter;
a change that alters nothing publishes nothing. `device` is a shared family:
every device module serves it for its own devices, so a reader syncs the
Pixoo's by naming `bunny/modules/pixoo` as the owner (#967); a sync of `device`
that names no owner is refused while several modules serve it.

### Browser content reads

API 1.3 serves authenticated reads at `/modules/pixoo/content/<ref>`:

| Reference | Reply |
| --- | --- |
| `catalog-media` | Paged rendition summaries and kept compatibility evidence |
| `catalog-playlists` | Paged playlist summaries |
| `playlist.<UUID>` | One playlist with its revision and items |
| `asset.<UUID>` | Asset metadata and lightweight saved-rendition summaries |
| `rendition.<sha256>` | One selected rendition manifest |
| `preview.<sha256>` | Preview timing, frame indices and warnings |
| `frame.<sha256>.<index>` | One referenced PNG frame |
| `thumbnail.<sha256>` | The first referenced PNG frame |
| `art-preview.<compositionId>` | A live staged copy's frame references, hashes and effective timing |
| `art-frame.<compositionId>.<index>` | One exact PNG frame of that staged copy |

The Runtime-local `asset-id-by-name` content read accepts one `name` parameter.
It returns only the unique original ID, even without a rendition. It refuses
unknown or ambiguous names and is unavailable through the browser gateway.
The two catalog references accept `q` (up to 120
characters), `offset` (default 0) and `limit` (default 25, at most 100).
Queries use SQL pagination. Replies include the catalog revision so a page can
detect a changed catalog. Every JSON reply is bounded to 256 KiB; PNG frames
retain the preview reader's 64 KiB bound and hash checks. Asset selection lists
rendition references and facts rather than repeating every animation manifest.

Reads use the existing library and preview code; preview metadata follows
`divoom-app-upgrade`'s `apps/server/src/catalog-integration.ts` at
`0777479c2fd7fbaca12d93e724ce8a2c15129b92`. Media pages reuse the kept
compatibility calculation from `Library.catalogMedia`: unchecked hosted media
remains unknown, and a read never validates frames or writes hosted checks.
Original media stays private. Invalid queries, missing references and cancelled
reads return shared refusal codes without changing owner state.

### Hub mode and the two bases

The Pixoo takes the Hub's Work, Free and Quiet as its native modes, straight from
the Hub-mode fan-out ([ADR 0014](../../docs/decisions/0014-pixoo-follows-the-hub-mode.md)).
It saves the last mode it was given, Free before any, and reports it as the
device record's desired mode. A mode is policy only: it never chooses the content
and never pauses the player. Startup, restart and sync apply no mode.

- **Status base.** The status dashboard rests on the display whenever the player
  holds no item: nothing selected, a stop, a clear or a finished playlist. A
  stopped item waits behind it and can still be resumed in Free or Quiet.
- **Playback base.** A started playlist or rendition holds the display until it
  is stopped or cleared; a paused item stays on the display.
- **Work** admits the status base, the Now Playing pop-up, and moments or art
  whose request may cover status. It refuses `media-start`, `pixoo-media-show`,
  resume and restart-with-changes with `invalid-state` ("playback is not
  admitted in Work") and the whole Now Playing takeover. Selecting Work stops a
  playing or paused item, or a start still capturing one; nothing resumes when
  Free returns.
- **Free** admits everything. **Quiet** admits what Free admits, writes the
  Quiet brightness once on entry and, on leaving, the brightness last requested
  before Quiet. A brightness set during Quiet lasts until the next mode command:
  a Quiet command in Quiet writes the Quiet level again, while Work or Free in
  the same mode writes nothing. Work and Free write no brightness of their own.
  With no brightness requested since the start, entering Quiet reads the device
  first and remembers what it reports; a device that reports none leaves nothing
  to restore, and leaving Quiet then writes nothing.

A stopped or finished item stays stopped across a restart, a screen-off and the
player's own pause after an uncertain write or external control, so the status
base returns in front of it. A failed or uncertain status write holds the status
base, as a failed dashboard once stopped Monitor, until a mode or player command
or until the device answers again after it was unavailable. External control
holds it until a mode or player command, so it never paints over what may be the
owner's own picture. A simulated Pixoo's start is passive until a mode or player
command; a real device's start draws the status base at once when the player
holds no item.

The status base sends a picture only when it changes, with three exceptions that
send the unchanged picture once more, each only while the status base is drawn and
its own picture was the last one sent. The first is when the device answers again
after it was unavailable. The second is when a probe answers after one that failed
with any code but `cancelled` or `stale-generation`. The third is when 5 minutes
(`STATUS_REFRESH_MS`) have passed since the device last acknowledged it, so a
restart that no probe sees leaves the Pixoo on its own picture for at most that
long (#1765). Each refresh is one upload and moves the device record's
`lastTransmission`; the display record does not change. None is sent during a
moment or a Now Playing card, under external control, while Media plays, while a
failed write holds the status base or with the screen off. A recovery that comes
while the status picture is already on its way to the device sends nothing more.

A refresh that fails with no prior effects, whatever its code, changed nothing on
the device. It holds nothing: the status base keeps reporting the picture the
device last acknowledged, and the refresh is tried again 5 minutes after the
failure. A device that keeps failing therefore gets at most 12 attempts an hour.
A recovery heard while that refresh was on its way is not lost: the picture is
sent once more at once, as an ordinary status write, which is held like any other
if it fails too.

While refreshes fail this way, the display record keeps reporting
`participating: true` and `showing: 'dashboard'`. A failure with no prior effects
did not change the panel, so it still shows the last acknowledged picture, unless
a restart that no probe saw replaced it. Nothing can detect that case, and then the
record is wrong until a refresh or a recovery succeeds. The failure shows in two
places:
- the display record's `player.lastError`, which keeps the code until a player
  command clears it;
- the presentation's last outcome, which the Monitor page shows as "Last monitor
  transport".

No log record is written for a failed status write. The device record's
`lastOutcome` belongs to commands, and its `lastTransmission` stays at the last
acknowledged send. The next successful refresh or recovery repairs the display.

A refresh whose effects are possible is held like any other failed status write.
A changed picture that fails to send is held as before, until a mode or player
command, or until the device answers again after it was unavailable.

### Moments

[ADR 0013](../../docs/decisions/0013-pixoo-moment-interludes.md) records the
decision ([#1287](https://github.com/jimmie-potts/agent-device-hub/issues/1287)).
`capabilities.moments` lists `celebrate`, `setback` and `reminder` and a 10 s
limit. Its `coversStatus` follows the owner's "moments over status" setting
(`overStatus`), which is on by default and sits on the Monitor page; a value saved
before ADR 0014 as `overMonitor` reads as the same setting.

A moment never changes the mode or the base. Over the status base it needs the
dashboard on the display, the owner's setting on, a current session source and no
session needing attention; in Work only, the request must also allow covering
status (`coversStatus`), and in Free and Quiet it need not. The current dashboard
follows it. Over the playback base it pauses a playing item under the same guard
Now Playing uses, then resumes it at the same item; a paused item refuses it,
because nothing could repaint that item. A pending mode change, a start still
capturing its selection, a Now Playing takeover, the screen off or an offline
device refuse it on either base. No saved pause refuses a moment over the status
base: the empty-player pause is no longer kept, and its stored `emptyIntent` key
is left in place and never read. Exact art follows the same rules as any other
moment. A flourish cannot set `coversStatus`, so in Work a moment meant to cover
status must be an `event`.

Attention ends a moment at once, with the ending `preempted` and no replay. An
explicit command that changes what plays ends it as `interrupted`. A manual pause,
stop or start is never resumed over, and a next or previous keeps playing. Work
ends a moment as `interrupted`; a change to or from Quiet or Free does not. When
nothing follows a moment that showed, such as after a manual pause of a playing
item, one blank frame replaces its picture. The
picture stays after an uncertain write, which is not rolled back, and once the
device was offline or under external control, since what it shows by then may be
the owner's. A moment that never reached the device has no
`moment-ended`; its outcome says why. After a restart its command reports
`uncertain`, it does not play, and its ID stays refused for 24 hours. A restart
during a moment over a playing item leaves its picture on until someone resumes.

`momentContent` in `src/presentation/moment-content.ts` chooses a mood picture,
and `renderMomentContent` draws it in the render worker. A core-forwarded
`moment-play/2.1` with `art` instead retains the named private composition and
plays its exact frames and timing through that same presentation and writer.
An unknown, expired or incompatible reference is refused before any effect;
it never plays a mood in its place. A moment without art keeps its behavior.
The core owns scheduled-art pin arbitration; the module does not invent pin state.
A status view change cancels waiting art or interrupts playing art.

### Private generated art

`art-stage/2.0` accepts the core's forwarded PNG or GIF, with its composition ID,
hash and declared metadata. It is addressed to this module's configured device ID;
the producer resolves its display kind through the named owner's synced devices.
The shared validator checks bytes, signature and hash;
the existing isolated media decoder checks actual 64×64 dimensions, frame count
and timing. The shared stage budgets are 160 KiB and five minutes of animation.
The direct command permits up to 59 frames. Hosted animations of 60 through
256 frames still use `art-stage/2.0`.
Above 256 frames, the core forwards `art-stage/2.1` only to a hosted Pixoo
declaring that support in `device/2.4` or `device/2.5`. That route fetches a
64×64 GIF and preserves every frame and delay. Each physical animation uses
one delay, and hosted encoding requires exact GIF centiseconds and at most 256
colors across the animation. Hosted admission measures the encoded whole GIF
against the listener’s 10 MiB file budget. The library keeps the original and
its preview when the hosted file is too large. A full filesystem or quota
reports `capacity`; a single file over its budget reports `too-large`.
Divoom specifies square dimensions for hosted GIFs and gives no frame maximum. Its earlier 20-frame direct and 500-frame
hosted trials provide examples of observed playback. [Direct command](https://docin.divoom-gz.com/web/#/5/57) · [Hosted command](https://docin.divoom-gz.com/web/#/5/54)

The local library keeps mixed-delay GIFs playable in preview. Import checks
input bytes, total decoded pixels including the 64×64 output of each frame,
worker and queue budgets, and immutable manifest bytes. Existing originals,
renditions, playlists and transient copies retain their historical identities.
New renders use `library-v1`. The earlier renderer reads historical renders,
but reports `cache-corrupt` for a new `library-v1` manifest. Recovery of a
library containing these new renders requires a runtime that recognizes their
profile.

Staging makes no display write and completes `succeeded/observed` only after
the private mapping commits. The original and immutable rendition stay under
the module's `art/` folder, outside the permanent library. An explicit ordinary
library import keeps a permanent library copy.

Identical stages reuse the rendition and renew its lifetime from admission;
different bytes for an unexpired composition are refused. At most 128 live
compositions and four staging jobs are admitted. Expiry blocks new use, while a
moment or preview retains its copy until it finishes. Cleanup runs after staging,
on startup and once a minute, and touches only the transient art directory.
It cannot remove permanent originals, favorites or referenced library renditions.
Restart preserves committed live copies, reports unfinished commands uncertain
and never replays a moment. No provider credential or network fetch is involved.

`moment-play/2.2` can accompany exact art with a closed `rain-forecast` notice.
The worker fits each retained frame into a 48×48 artwork region and draws a
separate black band with white `RAIN FORECAST` and `CHANCE HH:MM` or
`LIKELY HH:MM` labels. The hour uses the runtime host's local clock zone. This
changes neither the staged bytes nor their hash, frame count or delays.
On the hosted route the black and white labels must still fit the GIF's 256
colors. An original that already uses them all fails `unsupported-capability`
with evidence `none` before any file is published or command sent, and Monitor
stays current. The same holds when the labels push the encoded GIF past the hosted
file budget: that moment fails `too-large` with evidence `none`. Any other local
exception before the first mutating send, such as from the encoder or the file
publisher, reached nothing: it fails `unavailable` with evidence `none` and
Monitor stays current. An answer the Pixoo sent that cannot be read still reports
`uncertain` with `transmitted` evidence.

The owner checks evidence freshness at admission and immediately before the
first native effect. The internal adapter `current(priorEffects)` guard receives
`none` until a mutating HTTP request starts, or the fake records its first effect,
then `possible`. Existing generation and attention guards still run before
every effect. Full-duration admission applies only before the first effect;
later frames retain their timing. Evidence expiry ends an already-started hold
with `interrupted`, preserving partial or uncertain transmission evidence and
the existing return to the current base. A failed return may leave pixels on the
panel. These tests establish transport behavior, not optical expiry.

### Commands

Each command goes to `bunny.cmd.<family>.<device id>`:

| Family | What it does | Its outcome |
| --- | --- | --- |
| `device-mode-set` | `work`, `free` or `quiet`, saved as policy | `observed`; the Quiet brightness write's when it writes brightness |
| `media-start` | Starts a playlist the library holds, listed among the device's capabilities or beyond the 256 listed | Its first upload's |
| `media-control` | `pause`, `stop`, `clear`; `resume`, `next`, `previous`, `restart-with-changes` | `observed`; its upload's |
| `brightness-set`, `power-set` | Brightness, screen on or off | The device write's |
| `pixoo-media-show` | Shows one rendition, with an optional playback policy | Its upload's |
| `pixoo-monitor-set` | The status view's filter and cadence | `observed` |
| `pixoo-now-playing-set` | Now Playing over the playback base: `off`, `popup` or `whole` | `observed` |
| `pixoo-moments-set` | Whether a moment may cover the status base: `overStatus` | `observed` |
| `moment-play` | One time-boxed moment over the current base (see [Moments](#moments)) | Its write's, once it ended and its base was given back; `moment-ended` commits with it |
| `pixoo-playlist-change` | Creates, renames, sets options, items or order, duplicates or deletes a playlist | `observed` |
| `pixoo-asset-change` | Imports media (inline up to 160 KiB, or a file staged in `incoming/` under its SHA-256), renders an asset again or deletes it | `observed` |
| `pixoo-notice-dismiss` | Dismisses a finished turn on the Pixoo only | `observed` |

The mode rules are checked in the admission queue, so the check and a mode change
cannot race, and each refusal is a `command.rejected` record before any device
write. A `media-start` or `media-control` that carries `requireMode` is refused
with `invalid-request`: the Pixoo takes no mode precondition from a caller
([ADR 0014](../../docs/decisions/0014-pixoo-follows-the-hub-mode.md)); a
`pixoo-media-show` no longer has the member, so one carrying it breaks its
schema. A start, show, resume or restart-with-changes is refused with
`invalid-state` in Work, or while a `device-mode-set` is accepted and not yet
completed. A `device-mode-set` naming a mode other than `work`, `free` or `quiet`,
such as a stored routine's `monitor`, is refused with `unsupported-capability`.
Nothing is queued, deferred or retried. A routine's own Hub-mode precondition
(`runsOnlyIn`) is the core's, checked against the device record before it sends.

A staged import reads `incoming/<sha256>` in the module's private folder and
checks its size and hash. API 1.3's upload contribution prepares one input at a
time, up to 10 MiB, with exclusive file creation. It validates the module's
device target and media name, and refuses a busy slot or cancelled preparation.
The authenticated upload request dispatches the existing `pixoo-asset-change`
with its retained request ID; its command source is `bunny/core`.

A definitive refusal releases the input. An uncertain dispatcher reply keeps
it while work may still read it. A committed terminal owner outcome releases
the matching input, as does a retained accepted reply with no matching pending
core command. Cleanup errors leave the slot occupied and do not replace the
known reply or outcome. Restart reports unfinished commands uncertain first,
then removes abandoned hash files from the uploader-owned incoming directory;
other filenames and existing media remain. Imports are never replayed.

Inline imports up to 160 KiB remain available on the bus. Ordinary HTTP uploads
carry raw bytes separately from the bounded JSON command; they do not change
the command or importer contract, and importing media does not display it.

Before acting, the module refuses with the shared error body:
- a command that breaks its schema;
- a `requestId` it accepted before for other content (`duplicate-conflict`);
- a stale `expectedConfigurationRevision` or `expectedGeneration`
  (`revision-conflict`);
- what the device does not offer (`unsupported-capability`);
- a resume with nothing selected (`invalid-state`);
- an unknown rendition or notice (`not-found`).

Otherwise it stores its record of the work in the transaction that publishes
the device's new pending count, replies `accepted`, runs the work and reports
the outcome through its outbox. The outcome commits with the device's new
pending count, last outcome and last transmission. A change while a command
runs waits up to 1 s for that commit. A device command therefore makes five
commits: two of the module's own, its acceptance and its outcome, and three of
the SDK outbox, which marks each published row one row at a time. 20
`brightness-set` commands made 100 commits, where they made 120 before. A
moment's picture does not wait (#1724): its command runs for the whole moment,
so the display record goes out as soon as the Pixoo acknowledges that picture.
The record reports a moment (`showing: moment` and `moments.playing`) only from
that acknowledgment until the moment ends, so a failed or unanswered write is
never reported as a moment. Until the write is answered, `showing` reports what
the covered base shows: the dashboard over the status base, or `none` over a
held item. Once a failed or unanswered write settles over the status base, the
status base stops as it does for a failed dashboard. A
catalog command's change is committed before its outcome, so a failed read of
the catalog after it never holds the outcome back: the read is tried again as
above, and the change goes out once a read succeeds. What the module serves
and its last transmission change only once a transaction commits, so after a
rollback a new copy syncs what live followers last heard. The outbox's
`outcome.published` record (INFO, or WARN for `failed` or `uncertain`) is an
outcome's only log record. The rules for an outcome:
- **Transmitted.** A device write is `succeeded` with `transmitted` once the
  Pixoo answers: the answer is a transport acknowledgment, never an
  observation. A start, show, resume, next, previous or restart completes with
  its own first upload, found by the async context of the command's action, as
  ControlService tracked it.
- **Uncertain.** A write or upload that may have reached the device is
  `uncertain` with `uncertain-result`.
- **Answered with an error.** A failure the Pixoo answered reached it, so its
  evidence is `transmitted`, never `none`: an error status or code is `failed`
  (`invalid-state` for a refusal), and an answer that cannot be read is
  `uncertain`. Either way the send is the device's `lastTransmission`.
- **Failed.** One that did not reach the device is `failed`: `unavailable` for
  a device that did not answer, `cancelled` for one that a newer command
  superseded.
- **Observed.** A change to state the module owns (pause, stop, clear,
  settings, playlists, media) is `succeeded` with `observed`: its committed
  state, published in the same transaction, is the evidence. A dismissal is
  `observed` on the core's commit instead: the core commits the acknowledgment
  before it accepts, and the session's state at its new revision is the
  evidence.
- **Held back by Now Playing.** While a song plays in Free or Quiet and Now Playing wants a `whole`
  takeover, a start, show, resume or restart pauses for the card at once,
  rather than at the next tick. When that pause cancels the command's upload,
  the command is `succeeded` with `observed`: the selection it committed is
  the evidence, and it plays once the song stops. An upload that a newer
  command cancelled stays `failed` with `cancelled`.
- **Refused after acceptance.** A domain refusal after acceptance is `failed`
  with its registry code; any other failure once the work began is
  `uncertain`.

A repeated `(source, requestId)` with the same family, subject and data is
accepted again and changes nothing; with other content it is refused with
`duplicate-conflict`, for 24 hours after its completion and across restarts. A
command accepted before a restart and never completed is reported `uncertain`
at the next start and never runs again.

As ControlService did, a command that starts playback takes the display from
the status base, and any other player command interrupts it. A stop, pause,
clear or a `device-mode-set` to Work therefore cancels a pending selection at once.

`pixoo-notice-dismiss` sends `notice-acknowledge` to the core for the consumer
ID `pixoo`, so the finished turn clears on the Pixoo only.

### The device

Under policy A, the module's start opens only local resources: the database,
the private folder, the device writer, and the hosted-GIF listener for the
hosted profile. It probes the device afterwards, on the runtime's scheduler,
with a 2 s deadline: every 30 s while the device answers, and after a doubling
wait from 1 s, up to 30 s, while it does not. An unanswered probe makes the
device `unavailable`, never a module failure. A device that stays offline logs
one `device.unavailable` warning, and DEBUG summaries at most once a minute.
Its recovery logs one `device.available` record that counts the failed probes.

The device record's `lastTransmission` names the last send that the device
answered, with success or with an error, for a command or for one of the
module's own paints, never a probe.
Only a probe of the device sets `observed`.

A real device's start draws the status base when the player holds no item and
applies no mode; a simulated Pixoo's start stays passive until a mode or player
command, as the Pixoo service's simulator did.

### Isolation

Now Playing consumes optional `playback/2.1` artwork in its existing render
worker. A ready static PNG is contained in a 24×24 black region at `(0, 13)`,
with title and artist at x=27 below the unchanged status header and divider.
Staleness dims the whole card. The decoder admits at most 64 KiB and 128×128
input pixels and checks framing, animation and declared dimensions; refused,
missing or unsupported artwork preserves the text card. Pixoo does not acquire
receiver artwork or import the playback owner.

The private render context carries the producer observation association and
thumbnail. Public Now Playing views keep their existing text/status fields.
The cache and upload guard discard superseded results and queued cards; a
cancelled upload with no effects changes neither player evidence nor Monitor
participation. Possible partial effects retain the existing uncertainty and
recovery behavior. Artwork-only changes for the same observation and unchanged
playback source/view let an admitted upload finish; the latest eligible card
then follows through the same writer and cadence. A replaced observation or
view still cancels obsolete work, including a same-text source handoff.
An artwork update follows the status base's attention rule and the Now Playing
`off`, `popup` or `whole` policy; it does not extend or reopen a pop-up. Safe
refusal/recovery records use `bunny.operation` `playback` and fixed registry
codes, without image bytes or association tokens.

- **Media.** Decoding and rendering run in a forked child process with a
  256 MiB heap, killed with SIGKILL when the job is aborted. The child only
  reads the original and decodes it; the parent writes every staged RGB/PNG
  frame and the manifest. One bounded frame crosses IPC at a time, with its
  acknowledgment sent after both file writes finish. Parent exit can leave a
  decoder briefly alive, but leaves no descendant rendition writer. Cancellation
  waits for actual child close and outstanding parent I/O before staging cleanup.
  A corrupt,
  oversized or hostile image fails only its own job. An image that declares
  more pixels than the limit fails as `too-large` from its header. The heap
  flag caps only V8's old space: decoded pixels live in buffers outside it,
  so the declared sizes bound the child's real memory. A still may declare up
  to 50 megapixels, which libvips shrinks as it loads (a 49-megapixel PNG
  peaked near 80 MiB). A GIF's logical screen may declare at most 4096 x 4096
  pixels, since composition keeps RGBA copies of that canvas: at the bound the
  child peaked near 200 MiB, and a 43-byte GIF declaring 7000 x 7000, which
  peaked at 441 MiB before, is now refused from its header. This bound is a
  behavior change from the Pixoo service, which accepted a GIF up to 50
  megapixels: a library GIF original with a larger canvas still plays its
  stored renditions, but can no longer be rendered again.
- **Rendering.** Monitor dashboards and Now Playing cards render in worker
  calls. A failed render keeps the last picture, is tried again at the next
  cadence, and logs one warning per run of failures. The dashboard renders only
  while the status base is drawn; while an item plays its layout stays current for the display
  record, but nothing renders, where a session that changed every second cost
  57 renders a minute before. A changed card keeps the card already shown until
  it is ready, so a pop-up never flashes the dashboard. A tick reports a change
  only when something shown changed, and the module reads the layout and Now
  Playing without copying their pixels: a still Monitor went from 14 to 2 ms of
  CPU a second, and Media with a session changing every second from 34 to 3.

### Simulated transport

`SimulatedPixoo` is the in-memory writer from the Pixoo service's simulator,
behind a panel that keeps what it shows, as a real device does. It answers at
once (`online`), refuses to connect (`offline`) or never answers (`silent`).
`state()` reports what it shows: each frame's delay and the first 16 hex digits
of its SHA-256 (`frameDigest`). The runtime builds it under `--simulate`.
`SIMULATED_SECTION`, the factory's `simulatedSection`, configures that build:
device `pixoo-1` at `10.0.0.64`, outside the home network's range, with the
observed GIF profile, and names no secret. Tests and the `shipped` disposable
run use it. The scenario catalog and disposable runs pair the simulated Pixoo
with the playback module (#929) and its simulated speakers.

### Physical artwork trial

After the established runtime upgrade, [#1054](https://github.com/jimmie-potts/agent-device-hub/issues/1054)
owns a separately authorized visible-device trial. Confirm the installed and
running revision, health and explicit private Pixoo target before replacing its
content. Preserve the operator's selected mode, Now Playing setting and playlist for
the return step.

1. In Monitor without blocking attention, start an owner-selected Sony track
   and observe artwork, readable text and status during the existing pop-up.
   Confirm that the dashboard returns at its original deadline.
2. Select the next track and observe its current image. Then select missing-art
   content or hand off to Sonos and observe text without the old Sony image.
3. Exercise only the authorized Media setting, confirm its `off`, `popup` or
   `whole` behavior, and stop playback. Verify the previous presentation or
   playlist resumes where that policy calls for it.
4. Return the selected mode and setting. Use the qualified runtime recovery
   procedure if needed; keep one designated writer. Retain targets, selected
   content and recordings privately and publish sanitized findings with the
   revision and observation limits. Simulated RGB frames and LAN acknowledgment
   are separate evidence.

## Library migration

The installed v3 reader checks its source format’s historical 1,000-frame
profile boundary. The retained 1.x controller catalog also keeps its released
read bounds. Current runtime imports, catalog records and previews use the media
resource budgets and command rules described above.


The optional offline tool `apps/runtime/dist/src/migrate-pixoo.js` can carry
the Pixoo service's library into this module's store
([#931](https://github.com/jimmie-potts/agent-device-hub/issues/931)). The
runtime README's [Pixoo library migration](../../apps/runtime/README.md#pixoo-library-migration)
gives its commands, exit codes and refusals; this section says what it carries.
The selected [fresh setup](../../apps/runtime/SETUP.md) for #935/#840 runs none
of these commands and requires no migration verification. To copy or move this
module's current library, with its originals, renditions and playlists, use the
container operator guide's
[stopped-instance backup](../../docs/bunny-container.md#back-up-a-stopped-instance)
and [restore](../../docs/bunny-container.md#restore-into-a-separate-empty-instance);
the migration tool reads only the old service's library.

- **Source.** The service's `<PIXOO_DATA_DIR>/library` at the installed
  release's schema version 3 (divoom-app-upgrade `1b4115c`), and no other
  version (owner decision, 2026-10-07). `INSTALLED_LIBRARY` pins that release
  and its three migrations' checksums, which are this module's first three. The
  source must also have exactly the tables, indexes and trigger those
  migrations create. The tool reads the catalog read-only and immutable, holds
  the library's owner lock shared, so a running service is refused and one
  started meanwhile cannot open the library, and opens every file without
  following a link. A library without `owner.sqlite` is refused, since nothing
  then shows that no service holds it. It never changes the source. The Pixoo
  service must stay at the installed release until the migration: a newer
  divoom-app-upgrade (its main adds schema version 4 in `47c0fb2`) would upgrade
  the library, and the tool would refuse it with `source-schema`.
- **Carried.** Every asset, rendition, playlist and item, inserted through
  SQLite at the installed schema, which the library's own first three
  migrations create in the module's database, and every original and rendition
  file the catalog names, copied into `media/` in the module's private folder
  as new private files. The library's own forward migration then takes the
  database to version 4, and its own check (`verifyStorage`) reads every copy
  back against the hashes its catalog gives. A full disk at any of these steps
  fails the migration with `disk-short`, an interrupt with `interrupted`, and
  either stops every copy before the tool removes what it wrote.
- **Left in the backup.** Sessions, the player's checkpoint and pending
  cleanups start fresh (owner decision 10), and files no catalog entry names are
  not copied. `leftInBackup` counts the sessions (each one's retained
  renditions, its `session_refs` rows, go with it), the checkpoints, the
  cleanup jobs, and the files under `media/` that no catalog entry names: a
  deleted asset's original or renditions, which its cleanup job would remove,
  and an upload left in `staging/`. The module never reads any of them, and the
  backup keeps the whole library.
- **Not precomputed.** The tool writes none of this module's own tables. The
  first start after the migration checks each multi-frame rendition that the
  hosted profile has not checked, once, in the background (see
  [Families](#families)).
- **Large GIF canvases.** The report counts the GIF originals whose canvas is
  over 4,096 x 4,096 pixels (`largeGifOriginals`): their stored renditions play,
  but this module can no longer render them again (see [Isolation](#isolation)).
  It never names them.
- **Verifier.** `verifyMigration` compares every carried row and every file's
  SHA-256 with the source, checks the database's schema, its catalog revision
  (0, as the migration leaves it), that the tables that start fresh, the
  module's and the SDK's own included, are empty, and the files' modes, and
  counts each mismatch by kind. It checks the store before the runtime's first
  start. Zero mismatches confirms that optional conversion; it is not a fresh
  setup gate. It reads the source through the
  same `InstalledLibrary` as the migration, so a fault in that reader would
  reach both; the library's own check of the copies, which reads the catalog
  rows and files through the library's code, covers that.

`writeSyntheticLibrary(directory)` builds a library of the installed schema
with this module's own code, for the tests and the `pixoo-migrated` disposable
run. Every name, picture and date in it is made up.

## Expected webcam results for the cutover

The cutover's physical check ([#840](https://github.com/jimmie-potts/agent-device-hub/issues/840))
watches the real Pixoo through the webcam. Physical accuracy is claimed only from
what the webcam shows, never from CI, simulator frames or a transport
acknowledgment.

| Case | How to produce it | What the webcam should show |
| --- | --- | --- |
| Monitor | `device-mode-set` `monitor`, with one agent session waiting for approval | One session filling the screen: a 20x20 tile at the top left in the activity's color with its icon, the provider mark and the activity word to its right, an amber APPROVAL chip (CHECK when only unconfirmed local Codex approvals without request IDs remain), the session's label in two lines of large letters, and a summary strip at the bottom with the session count, `!1` in amber and the source and collector marks at the bottom right. The tile and chip pulse dimmer every 500 ms. When the core clears the last request, the chip disappears and the picture holds still. |
| A Media item | Import an image, put it in a playlist and send `media-start` | The image scaled into 64x64, letterboxed in black; a GIF plays at its frame delays within the device profile. It stays for its dwell (30 s for a still, three plays for an animation) before the next item. |
| A Now Playing card | The status base showing a session, then the playback record starts a track | For ten seconds: a green play marker and PLAYING at the top, a dark divider line, the title in light grey rows below the divider, then the artist in blue, all at full brightness for the whole ten seconds while the song plays on. A paused track shows an amber marker and PAUSED. After ten seconds the status dashboard returns. With Now Playing set to `whole` and a playlist playing in Free or Quiet, the same bright card replaces the playlist for as long as the song plays, past 30 s, and the playlist comes back once the song stops. The card dims, with a `?` marker, only once the playback module marks the speaker stale. |

## Provenance

- Source repository: https://github.com/jimmie-potts/divoom-app-upgrade
- Source commit: `0777479c2fd7fbaca12d93e724ce8a2c15129b92`, "Add revision-bound
  Pixoo runtime upgrades and recovery (#138)", committed 2026-10-04 and still the
  head of main when read on 2026-10-06
- Full history stays in that repository, which was archived under
  [#936](https://github.com/jimmie-potts/agent-device-hub/issues/936) on 2026-10-30.

Paths in the edit list are relative to this folder unless they say "the
source's". Paths in the not-moved list are relative to the source repository.
At the move (#25), every copied file not named in the edit list was
byte-identical to its source. The module story (#843) then edited every file;
"Edits for the module" lists what changed.

### Active work at the move

Read on 2026-10-06 from divoom-app-upgrade:
- **Branches, PRs and worktrees:**
  - main is at the source commit, and no PR is open;
  - every one of the 57 other remote branches belongs to a merged PR;
  - the 11 local worktrees have no uncommitted changes, and each is on a merged PR's branch or at an ancestor of the source commit;
  - one local-only branch, `claude/pr-116-status-307d29`, points at `9467f90`, which is already on main.
- **In-progress label:** #115 (runtime upgrade) still has it, but its branch merged as #138. Its installer is what #840 replaces.
- **Open issues, disposed at retirement ([#936](https://github.com/jimmie-potts/agent-device-hub/issues/936)):**
  - transfer to this repository: #13, #15, #16, #18, #52, #76, #83, #91, #92, #93, #94, #107, #108, #119 and #122;
  - close as superseded: #14 (by Hub #751), #112, #115 and #126;
  - remote access (#11, #17, #43 and #44): close as superseded, or move to the Hub if remote access is still wanted. The owner decided at #936: all four transferred, as #1274, #1279, #1281 and #1282.

### Edits to the snapshot

- The presentation files moved from the source's `apps/server/src/` to
  `packages/presentation/src/`. Imports of `monitor-source.js` and
  `now-playing-source.js` now point to `sources.ts`. That file holds
  verbatim copies of the `MonitorView` and `PlaybackSourceStatus` types.
  Imports of `security.js` point to `errors.ts`, which holds a verbatim copy of
  `ApiError`. The package's `package.json`, `tsconfig.json` and `index.ts` are new.
- `@pixoo/media` and `@pixoo/presentation` use this repository's workspace
  packages: `@jimmie-potts/bunny-observability` 1.3.0, raised to 1.4.0 with #835
  until the module story dropped it (the source used a vendored 1.1.0 tarball;
  1.2.0, 1.3.0 and 1.4.0 add only profiles 1.2, 1.3 and 1.4 and optional Node
  host options) and `@jimmie-potts/agent-state` 3.6.0 (the server used 3.3.0).
- Test imports of the presentation files follow the move.
  `tests/unit/monitor-presentation.test.ts` drops its three cases "immediately
  cancels a pending Media selection on stop, pause or clear with monitoring
  enabled". They drive `MonitorPresentation` through `ControlService`, which did
  not move. #843's command handlers replace `ControlService` and need the same
  assertion.
- Test listeners stay off the installed ports
  ([divoom-app-upgrade#125](https://github.com/jimmie-potts/divoom-app-upgrade/issues/125)).
  `tests/helpers/loopback.ts` adapts `listenLoopback` from the source's
  `tests/helpers/verify-run.ts` and the port list from its
  `scripts/verify/installed-ports.ts`. `tests/helpers/http-device-server.ts` and
  the hosted-file helper in `tests/integration/hosted-transfer.test.ts` use it.
  `tests/helpers/launch.ts` adapts that file's launch helper: a launch whose ready
  line names an installed port is stopped and started again.
  `tests/unit/loopback.test.ts` covers both helpers.
- `tests/tsconfig.json` replaces the source's `tsconfig.tests.json`, and
  `tests/vitest.config.ts` replaces its `vitest.config.ts`. `tsconfig.json`
  lists the packages for `tsc -b`. `package.json` makes the folder an ES module
  scope, as the source's root `package.json` did.

### Edits for the module (#843)

- **One package.** The six `packages/<name>/src` folders became `src/<name>`,
  with relative imports instead of `@pixoo/*`, in one package,
  `@jimmie-potts/pixoo`. The tests compile with it and Vitest runs them from
  `dist/tests` (`vitest.config.mjs`), so files that the code forks or starts by
  path resolve beside it. Imports of `packages/<name>/dist` became `dist/src/<name>`.
- **Strict profile.** The code left staging: its 59 baselined findings and the
  strict rules' findings (non-null assertions, truthiness checks, async
  functions without await) were cleared, keeping behavior. A test's
  `present()` helper (`tests/helpers/present.ts`) replaces its non-null
  assertions. Two safe-error findings changed how an error is recognized, with
  the same result:
  - `library/files.ts` tells a busy owner lock by SQLite's code (`SQLITE_BUSY`
    or `SQLITE_LOCKED`), not by its message;
  - `media/render.ts` tells an image over the pixel limit by the size its header
    declares, read before decoding, not by sharp's message.

  Where only a defect could reach a missing value that the old code passed on,
  the code now fails at once: the player throws `no-context` for a missing
  record or current item, traversal throws `RangeError` out of range, a GIF
  whose decoded pixels are shorter than its frame fails as `invalid-input`, and
  the HTTP adapter refuses a profile name that is not a non-empty string.
- **Module boundary.** The media child process no longer writes its own
  diagnostic record or imports `@jimmie-potts/bunny-observability`; the module
  records each job. The presentation reads `session/2.0` and `playback/2.0` or `playback/2.1`
  records (`presentation/sources.ts`, `agent-dashboard.ts`, `now-playing.ts`)
  instead of agent-state's 1.x snapshot and the Hub's playback snapshot, and
  renders through injectable renderers. The synthetic previews' frames are
  unchanged.
- **Additions.** `Library.attach` opens the catalog in a database the caller
  owns. `Player.probe` takes an optional shorter deadline.
  `MonitorPresentation` takes dashboard and card renderers.
- **Restored tests.** The three cases "immediately cancels a pending Media
  selection on stop, pause or clear with monitoring enabled" are back in
  `tests/unit/monitor-presentation.test.ts`, against `PixooControl`, which
  replaces `ControlService`.
- **For the library migration (#931).** `LibraryError` keeps the error it wraps
  as its `cause`, in `migrate`, `Library.attach` and the library's queue, so a
  caller can tell a full disk; nothing shows the cause. The `transaction`
  helper rolls back only a transaction still open: a COMMIT that fails, as on a
  full disk, has already rolled back, and its error was masked by the failed
  ROLLBACK's.

### Files not moved

Each line names the runtime part that replaces the files.

- **HTTP server, routes and static serving** (`apps/server/src/`): `api.ts`,
  `app.ts`, `build.ts`, `catalog-routes.ts`, `device-routes.ts`, `events.ts`,
  `main.ts`, `player-routes.ts`, `security.ts` (except `ApiError`), `server.ts`,
  `sse-delivery.ts`, `validation.ts`. Replaced by the runtime edge on the 2.0
  conventions (#835) and the module's page routes in the shell (#843).
- **1.x command surface and request replay** (`apps/server/src/`):
  `command-observations.ts`, `commands.ts`, `control-service.ts`. Replaced by the
  module's request handlers on the SDK (#830, #843) and the core's accepted and
  completed tracking (#831).
- **1.x Hub controller and integration API** (`apps/server/src/`):
  `catalog-integration.ts`, `controller-events.ts`, `controller-state.ts`,
  `controller.ts`. Replaced by 2.0 commands and events (#835, #843).
- **Standalone MCP server** (`apps/server/src/`): `mcp-cli.ts`, `mcp-config.ts`,
  `mcp-tools.ts`, `mcp.ts`. Replaced by the runtime's MCP surface (#835).
- **Embedded-owner mode and session feed** (`apps/server/src/`): `monitor-cli.ts`,
  `monitor-source.ts` (except `MonitorView`), `monitor-storage.ts`, `monitor.ts`,
  `verification-feed-pause.ts`. Replaced by the core's agent state and sync to
  modules (#831, #842).
- **Hub playback snapshot reader** (`apps/server/src/now-playing-source.ts`,
  except `PlaybackSourceStatus`). Replaced by playback events from the core
  (#842) and the Sonos module (#832).
- **Device settings and the per-device writer lock** (`apps/server/src/`):
  `config.ts`, `device-owner.ts`, `device-settings.ts`. Replaced by the module's
  configuration and its own device writer (#843).
- **Diagnostics** (`apps/server/src/diagnostics.ts`). Replaced by runtime
  observability (#830).
- **Install, upgrade, backup and restore** (`apps/server/src/`):
  `operations-cli.ts`, `operations.ts`, `runtime-adapter.ts`, `runtime-bundle.ts`,
  `runtime-cli.ts`, `runtime-command.ts`, `runtime-config.ts`, `runtime-files.ts`,
  `runtime-host.ts`, `runtime-plan.ts`, `runtime-release.ts`, `runtime-source.ts`,
  `runtime-state.ts`, `runtime-status.ts`, `runtime-upgrade.ts`;
  `apps/server/package.json`, `apps/server/tsconfig.json`; `examples/config.sh`,
  `examples/systemd/pixoo-playlist-controller.env`,
  `examples/systemd/pixoo-playlist-controller.service`;
  `scripts/qualify-runtime-upgrade.mjs`. The selected fresh setup uses the
  runtime procedure; these old service tools are not ported into it.
- **Web application** (`apps/web/`): `index.html`, `package.json`,
  `tsconfig.json`, `vite.config.ts`, and `src/` (`api.ts`, `controller.ts`,
  `library.tsx`, `main.tsx`, `monitor-client.ts`, `monitor.tsx`, `player.tsx`,
  `playlists.tsx`, `preview.tsx`, `settings.tsx`, `style.css`, `workspace.tsx`).
  #932 ports the feature views into the B.U.N.N.Y. shell; the separate app's
  server, build and connection are not included. The Frontend section records
  the currently adapted views and their source.
- **Verification adapter** (`scripts/verify.mjs` and `scripts/verify/`):
  `build.ts`, `capture-steps.ts`, `controls.ts`, `installed-ports.ts`,
  `pairing.ts`, `plugin.ts`, `readiness.ts`, `run-environment.ts`,
  `scenarios.ts`, `transport-guard.ts`. Replaced by Pixoo's simulated transport and
  scenarios in the runtime's evaluation runs (#846, #843).
- **Other scripts** (`scripts/`): `browser-server.mjs` and `dashboard-preview.mjs`
  (replaced by #843's browser checks in the shell); `dashboard-qualification.mjs`,
  `device-spike.mjs` and `gif-qualification.mjs` (command-line wrappers for the
  moved qualification functions, replaced by the live device checks at the
  cutover, #840); `measure-monitor.mjs` (replaced by runtime memory budgets,
  #123); `monitor-hook.mjs` (replaced by the core's hook intake, #831);
  `build.mjs`, `check-workflow.cjs` and `openspec.cjs` (replaced by this
  repository's build and workflow tooling).
- **Unit tests of files not moved** (`tests/unit/`): `build-source`,
  `command-capacity`, `command-observations`, `commands`, `config`,
  `control-service`, `mcp-config`, `mcp-status`, `media-control-service`,
  `monitor-client`, `observability`, `runtime-adapter`, `runtime-bundle`,
  `runtime-config`, `runtime-release`, `runtime-source`, `runtime-upgrade`,
  `service-template`, `sse-delivery`, `verify-build`, `verify-environment`,
  `verify-expect-contract`, `verify-failure-cause`, `verify-feature-map` and
  `verify-feed-pause-release` (each `.test.ts`). Each follows the part that
  replaces its subject above.
- **Integration tests of files not moved** (`tests/integration/`): `api-events`,
  `api-security`, `app-verify-package`, `build-identity`, `catalog-extension`,
  `controller-api`, `dashboard-state`, `dashboard-transport`, `device-cli`,
  `device-runtime`, `diagnostics`, `gif-playback-profile`, `health`,
  `hosted-application`, `hub-contract-package`, `hub-controller-compatibility`,
  `hub-controller-events`, `hub-controller`, `install-receipt-package`,
  `lifecycle-contract-package`, `mcp-cli`, `mcp-lifetime`, `mcp-package`,
  `mcp-shutdown`, `mcp`, `monitor-api`, `monitor-controls-cutover`,
  `monitor-controls`, `monitor-events`, `monitor-failures`, `monitor-hook`,
  `monitor-hub-metadata`, `monitor-measurement`, `monitor-package`,
  `monitor-remote`, `monitor-setup`, `monitor-startup`, `monitor-storage`,
  `now-playing-api`, `now-playing-source`, `observability`, `operations-cli`,
  `operations`, `process`, `runtime-preparation`, `runtime-state`,
  `runtime-transition`, `static`, `verify-boundary`, `verify-host-lifecycle`,
  `verify-paired` and `verify-plugin` (each `.test.ts`). Each exercises a part
  listed above, a vendored package or a command-line script, and follows the part
  that replaces it.
- **Test helpers** (`tests/helpers/`): `http-api.ts`, `runtime-fixture.ts`,
  `stand-in-hub.ts`, `verify-run.ts` (its listener and launch helpers are adapted
  in `modules/pixoo/tests/helpers/`). They follow the server, installer and
  verification adapter above.
- **Browser tests** (`tests/browser/`, each `.spec.ts`): `agent-dashboard`,
  `build-identity`, `controller-ui`, `dashboard-preview`, `foundation`,
  `local-operations`, `media-preview`, `monitor-controls`, `monitor-recovery`,
  `now-playing`, `protocol-fixture`, `runtime-restart`, `verify-capture`; and
  `playwright.config.ts`. Replaced by #843's browser checks of the Pixoo pages in
  the shell.
- **Vendored packages** (`vendor/`: 32 files of tarballs, checksums and receipts).
  Replaced by this repository's workspace packages.
- **Repository files**: `package.json`, `package-lock.json`, `eslint.config.mjs`,
  `.nvmrc`, `.editorconfig`, `.gitattributes`, `.gitignore`, `tsconfig.json`,
  `tsconfig.tests.json`, `vitest.config.ts`, `tests/workflow_checks.cjs`,
  `AGENTS.md`, `CLAUDE.md`, `README.md` and `.github/` (issue and PR templates and
  the CI workflow). Replaced by this repository's manifests, lint configuration,
  instructions, GitHub Actions CI and the files under `modules/pixoo/`.
- **Documentation and specifications** (`docs/`, 51 files, and `openspec/`, 242
  files). They stay in the archived repository; the runtime gets fresh
  specifications (#827).
