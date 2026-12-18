# Explicit read receipts

The Claude producer supports the Claude Code **terminal** and the **Claude
desktop app**, at any Claude Code version (Hub #2122). The VS Code and mobile
surfaces stay refused until someone checks them on a real client. After a reply
finishes, `/bunny-read` opens a panel for that reply. Only pressing **I read this
reply** requests a read transition. The panel reports success after the core's
session stream confirms the commit. Opening, rendering, model completion and
tool output alone never mark a reply read. This records an explicit action,
not comprehension.

The extension maps the native `turnId` to the classic hook's `prompt_id`; these
are different identifiers. A root `UserPromptSubmit`, `turn.start`, `Stop` and
successful `turn.complete` must agree on their session and prompt. The panel
freezes that selection. Missing mapping, child turns, aborted turns, failures, session clear or
another rendering surface (`vscode`, `mobile`) cannot produce an action. The
plugin passes the Claude Code version to the helper for information only; no
version is required or compared.
Reopening after a new completion selects the new reply.

## Owner and contract

The Node helper performs one existing SDK sync when opening a panel. It binds
the full identity, known prompt, session generation, finished notice and an
opaque `viewRevision` equal to `session-<record revision>`. The core compares
that token for equality only. Any intervening session revision makes the panel
stale, including a new turn, native unread update, label change, work
confirmation change or restart. Reopen the panel to bind a current target. No polling loop or provider
read-update request is added.

Both helpers read the core's session records through the shared `readSession`
function and accept exactly the versions it accepts (Hub #1865): `session/3.0`
since #1865 step 9. The helpers run from the host's installed release. A release
from before that step reads only `session/2.x`, so against a current core its
helper finds no record it accepts: the panel offers no action, the Codex
observer binds no target and no receipt is sent, with no error to the client.
Update the host's release to restore receipts.

The explicit click sends a lifecycle/2.1 occurrence through the authenticated
gateway. The core rechecks the target in its serialized operation and commits
read provenance, history and outbox in its existing SQLite transaction. The
state stream then publishes the session's `session/3.0` record with the
provenance in its outcome claim. A repeated action cannot advance the
same record twice. A disconnected or timed-out helper reports unconfirmed;
the core may have committed before connection loss. The helper does not retry.

Read evidence does not acknowledge notices for consumers, resolve attention,
refresh lifecycle timestamps or establish connectivity. There is no retained
agent-state 1.x schema change or new database table. A later incompatible turn
or admitted native read observation removes the receipt provenance. Restart
preserves committed evidence and the existing uncertainty rules.

## Select a producer

Installation is a coordinated operator action on the selected runtime and
Claude profile. Source tests do not enroll an installed client. Follow the
[Mac container procedure](../../docs/bunny-container.md) for that installation;
the WSL upgrade guide does not manage the Mac container. Preserve existing
credentials and coordinate the installation writer before any change.

Use the same `provider: claude`, `client: code`, `hostId` and `sourceId` as the
existing Claude lifecycle producer. Do not rename that feed or reuse its
ingest-only token. The read producer needs a separate, randomly generated
43-character base64url token and precisely `read` and `ingest` scopes. Its
source is `receiptSource(feed)`, exported by
`@jimmie-potts/runtime/read-receipts`. This derives
`bunny/parts/claude-read-<32 hex characters>` from the full feed and
`feed: claude-terminal-read-2.1.292`. That feed string is the persisted
enrollment ID. Its terminal and version text is history, not an admission rule:
the same producer, source and credential serve both surfaces and every Claude
Code version. Changing the string creates a different source that the core
refuses. The distinct grant is the trusted opt-in; a payload cannot qualify
itself. Its credential ID is the source without
`bunny/parts/`. Store only the token digest in the runtime credential list.

The ordinary runtime credential parser and selected container profile must
admit this grant. The host-local browser profile permits only its existing
single ingest-only grant and cannot enroll this helper. Do not widen that
profile as a shortcut. Use an already selected profile that permits ordinary
scoped credentials and verify admission before changing installed state.

Keep a private producer file outside Git, mode `0600`, in its own directory:

```json
{
  "enabled": true,
  "qualified": true,
  "endpoint": "http://127.0.0.1:18788/api/monitor/v1/events",
  "source": {
    "provider": "claude",
    "client": "code",
    "hostId": "MATCH_THE_EXISTING_HOOK",
    "sourceId": "MATCH_THE_EXISTING_HOOK",
    "feed": "claude-terminal-read-2.1.292"
  },
  "token": "GENERATE_AND_STORE_PRIVATELY"
}
```

These placeholders are not runnable credentials. The file uses the existing
producer checks: owner-only regular file, one link, no followed file link,
8 KiB limit and exact fields. Omit `lifecycleVersion`; the helper accepts no
content enrichment. A local file may have no enrollment receipt. If a
`receipt.json` is present beside it, it must be private, installed and match
the producer. A remote endpoint requires the existing `private-https`
transport and a matching installed receipt. Do not share a directory with
another producer's receipt.

Select matching reviewed host artifacts and Node 24. Load the plugin through
the selected Claude profile's user settings, which the terminal and the desktop
app's local Code sessions share. The release ships a local plugin marketplace
named `bunny` at `apps/runtime/plugins`; its `.claude-plugin/marketplace.json`
lists `bunny-read` from `./claude-read`. Register that directory and enable the
plugin, or use an existing marketplace that lists the same reviewed plugin.
Set the helper paths in the same settings' `env` block, because the desktop app
does not inherit the shell environment. Keep these settings outside Git:

```json
{
  "extraKnownMarketplaces": {
    "bunny": {"source": {"source": "directory", "path": "/reviewed/release/apps/runtime/plugins"}}
  },
  "enabledPlugins": {"bunny-read@bunny": true},
  "env": {
    "BUNNY_READ_NODE": "/absolute/path/to/node",
    "BUNNY_READ_HELPER": "/reviewed/release/apps/runtime/bin/claude-read.mjs",
    "BUNNY_CLAUDE_READ_PRODUCER": "/private/read-producer/producer.json"
  }
}
```

Merge these keys into the existing settings rather than replacing the file.
Settings values are not shell-expanded, so every path must be absolute. A
directory marketplace loads the plugin in place, so a new session or
`/reload-plugins` picks up a replaced release at the same path. The helper's
release must include its built workspace packages. This is an explicit change
to the selected Claude settings, made on the host under the owner's
install-time authorization. It does not touch lifecycle hook configuration.
Disabled hooks or managed plugin restrictions can prevent loading. The extension runs the helper as an
argument vector without a shell, on explicit panel actions only. Each child
ends within 2.7 seconds; each native call has a 2.8-second limit. Helper output
stays in the extension and carries no model prompt or permission decision.

The receipt credential cannot publish activity, Desktop metadata or another
feed's receipts. Ordinary hook credentials cannot publish qualified receipts.
The separately enrolled Codex Desktop path is described below; it does not
change this Claude plugin or its checks.

Source tests cannot settle two desktop behaviors, so the installed check in the
desktop app is their acceptance (fix forward if either fails):

- whether `$.env.get` in a desktop session sees variables set through the
  settings `env` block;
- whether the panel and its **I read this reply** button render and press the
  same way on desktop as in the terminal.

## Codex Desktop

The macOS producer admits compatible Codex updates through the native protocol
checks below. A changed Desktop version, build or native executable version
does not by itself disable collection. The launcher selects the
`com.openai.codex` bundle and its expected executables. Version strings are
inspection metadata, not a compatibility guarantee.

The initial operator-run disposable test used Desktop **26.1027.30824**, build
**22943**, with `codex-cli 0.166.0-alpha.5.1`. Opening a completed thread caused
Desktop's own successful read request while an unopened control remained
unread. That evidence applies to the tested UI. A future UI can change when it
sends the same protocol request, so retain dated operator checks after behavior
changes. A receipt records Desktop marking the exact reply read. It does not
establish comprehension. Installed acceptance must verify the selected runtime
and launcher.

`bin/codex-with-read.mjs` starts that application with a passive stdio observer
for its bundled app-server. The observer forwards native bytes unchanged,
including stderr, and injects no requests. It recognizes a successful
`Codex Desktop` initialization and its native request sequence. It requires an unread snapshot,
a subsequent latest completed-turn selection and a read request with the same
revision. Before forwarding the request, it freezes the already-synchronized
B.U.N.N.Y. identity, turn, generation and finished notice. Only the matching
successful response with cleared unread state and a changed native revision
can produce a `provider-client` receipt.

Additional protocol fields do not affect these checks. Missing, malformed or
incompatible required evidence produces no receipt. Native requests and replies
continue unchanged even when collection is unavailable. No synthetic read
request probes compatibility on the user's behalf.

The producer follows the core through SDK sync and the live stream. It never
polls the Hub. A gap, newer turn, explicit unread, stale revision, failed request
or missing target discards the candidate. A later sync enables future actions
only. Shared read notifications and snapshots alone cannot assert readership;
another client can produce those same notifications. This producer does not
add native title, archive or explicit-unread synchronization for `codex/local`.

The core rechecks the exact generation, turn and notice in its existing
transaction. A stable action ID and retained receipt provenance prevent replay
from making another transition, including after restart. This branch uses the
native seen/accepted revisions. Claude continues to require its displayed
record's `viewRevision`. Neither branch changes attention, acknowledgment or
work confirmation.

Create a separate private producer as above, using the existing Codex lifecycle
feed's `provider: codex`, `client: local`, `hostId` and `sourceId`. Do not relabel
it `desktop`. Set `source.feed` to
`codex-desktop-read-26.1027.30824-22943-0.166.0-alpha.5.1` and omit
`lifecycleVersion`. Derive its source with `codexReceiptSource(feed)` from
`apps/runtime/dist/src/read-receipts/qualification.js` in the reviewed release.
Grant that `bunny/parts/codex-read-<digest>` source precisely `read` and `ingest`
with a new token. The ordinary hooks and Claude credential cannot publish its
receipts. Keep the file private and verify both credential scopes under the
owning installation procedure before selecting the launcher.

The feed string is the existing enrollment ID. Its historical version text does
not assert the current app version. Keep it and the existing credential across
compatible updates; changing the string creates a different source and the core
will refuse it. This host-side compatibility change needs no wire, storage or
credential migration and does not change Claude's qualification.

Use Node 24 and the built reviewed host release:

```sh
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs --check /Applications/ChatGPT.app /private/codex-read/producer.json
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs /Applications/ChatGPT.app /private/codex-read/producer.json
```

Replace the release and producer paths. `--check` reports the observed versions,
bundle identity and whether the observer executables are available. An
`observer-ready` result means the launcher can select observation; each action
still has to satisfy the protocol and current-target checks. It does not read
the producer file, contact the runtime, open the UI, enroll credentials or prove
installed acceptance. The
normal command is an explicit operator launch. Quit the existing application
through its normal UI first, preserving ongoing work. An existing singleton
instance can keep its original connection, so launching another process alone
does not establish enrollment. No personal settings, lifecycle hooks or app
files are edited. An unrecognized bundle or unavailable observer starts normally
without adding this collection selection. This command does not configure normal
Dock or Finder launches. The observer reads its producer file once at startup.
Editing or disabling that file does not stop an existing observer. To stop
collection, save ongoing work, quit the selected Desktop normally and verify
that its observer and native app-server have ended. Start Desktop through its
normal launcher. Set `enabled: false` in the private producer before using the
receipt launcher again to leave future connections disabled. Retain the release
while any observer uses it.

For an existing enrollment, a host-only upgrade can replace the launcher and
built host release while retaining the private producer, credential and runtime.
First verify the new helper against the installed core's receipt contract in a
disposable runtime. Coordinate the host artifact writer, preserve the previous
release for running observers, inspect `--check`, then repeat the operator check
below. Do not restart the shared core solely to replace these host files. Other
runtime changes still follow the owning installation procedure.

To add [observed Desktop approvals](../../docs/mac-codex-hook-qualification.md#observed-desktop-approvals),
pass the separate local lifecycle producer as a third argument. Its enrollment
and request lifetime are independent of reads.

Read correlation expires after 30 seconds. Per connection, collection stops on an
invalid ordinary frame, reused request ID, more than 128 pending
requests, 256 selected threads or 65,536 distinct request IDs. A chunk with
more than 256 frames also stops collection. These limits preserve native
forwarding and require a new controlled connection before collection resumes.
A frame above 1 MiB discards all pending read evidence. The observer drains
the oversized line to its newline without accumulating its payload. A frame
overlapping that gap cannot contribute evidence. Only a new unread snapshot,
completed turn selection and successful read after the gap can qualify.

For oversized client traffic, duplicate detection still needs the outer
request ID. The observer inspects a bounded outer envelope (4 KiB, up to 128
levels of nesting), ignoring nested payload contents. If it cannot establish
the envelope, finds an ambiguous ID or encounters another initialization during
the gap, collection ends for that connection. Native bytes still pass through.

Publication has at most four calls in flight and a 2.4-second deadline, with no
queue or retry. A refused or uncertain publication records no local claim of
success. Collection failures never request agent permissions or wait for a
device. After native output is forwarded and the child exits, the observer
allows pending native filesystem or DNS work 250 ms to finish. If that work
remains blocked or its state cannot be checked, the observer ends itself with
`SIGKILL`; otherwise it preserves the native exit code. This prevents a stalled
collector read from keeping an exited app-server connection open. Raw native
content and credentials are never logged or published by the observer.

### Open or return to Desktop in one click

Keep B.U.N.N.Y. running through its existing Mac sign-in setup. The owner of
the Mac installation can point the existing shortcut at the first command in
a qualified host release. Use the absolute path to the reviewed Node 24
executable. Use the second command for a local status check at any time.

```sh
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs --dock /Applications/ChatGPT.app /private/codex-read/producer.json
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs --status /Applications/ChatGPT.app /private/codex-read/producer.json
```

To enable routed approvals, append the existing [Mac lifecycle producer](../../docs/mac-codex-hook-qualification.md#observed-desktop-approvals)
to the direct launch or Dock command. Use the exact absolute path passed to
the hook. Keep the read producer in its original position.

```sh
node /reviewed/release/apps/runtime/bin/codex-with-read.mjs --dock /Applications/ChatGPT.app /private/codex-read/producer.json /private/codex-local/producer.json
```

The two-argument launch keeps read observation and hook-only approvals.
It reports degraded coverage for routed requests. Supplying paths to
`--status` cannot enroll a running process or verify which files it loaded.

`--dock` asks macOS to open the selected bundle or activate its running
instance. A cold start supplies the same observer selection as the direct
command. A second click preserves the existing connection, including one
that started without monitoring. No separate service is needed. The launcher
exits after a short check. `--status` checks once without activating Desktop.

Both commands print a local JSON result. `launch` records whether macOS
accepted the request (`accepted`), failed to confirm it (`unavailable`) or
received no request (`not-requested`). If the bundle or its executable
is missing, `--dock` reports `unavailable` and `degraded`, exits nonzero
and makes no activation attempt. Check `coverage` separately.

- `observing` means each expected connection has an initialized, enrolled
  observer with its own running bundled server.
- `published` means every such observer also reports SDK acceptance. A mix
  of initialized and published connections still reads `observing`. Neither
  result verifies a specific event, read receipt or physical display.
- `degraded` means the check could not confirm every connection. Examples
  include an ordinary launch, incomplete startup, missing enrollment,
  failed publication, a suspended process or a competing server.

The launcher recognizes one observer directly under Desktop or two under
the same bundled Codex (Aperitif) framework helper. The paired layout needs
both connections. A partial pair, a different helper or a mix of layouts
leaves coverage degraded.

Desktop can also run an execution helper (`exec-server`) from the same
executable as the observed `app-server`. In the direct layout, Desktop
runs it with one configuration pair. In the paired layout, a separate
Node child of Desktop runs it with two pairs. The launcher asks macOS
`pgrep` to match the full launch form under the expected parent. The
only match must be the extra candidate. A positional argument can look
identical to `pgrep`, so the launcher also checks for ten or twelve
arguments respectively, counting the executable.

When the execution helper is present, the Mac needs the Python executable
in `/Library/Developer/CommandLineTools/usr/bin`. The isolated helper asks
[Darwin](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/kern_sysctl.c#L1286-L1295)
only for the count and one padding byte. It returns an exit status.
Neither check gives the launcher argument text. Missing tools, different
flags, an extra app server or an ambiguous result leave coverage degraded.
No installer runs.

This check describes the supported launch pattern. A fabricated process
can imitate it, for example by padding a joined argument with empty ones.
The result is advisory and can change immediately. Releases without the
lifecycle observer's status signal
report `degraded` even when read collection works. Receipt enrollment stays
independent. Never infer a session state or approval from this check.

If startup is slow, repeat `--status`. If coverage stays degraded, verify
the selected release and enrollment. Keep ongoing work intact. Coordinate
a normal Desktop quit and relaunch with the owner before replacing an
unobserved connection. Retain the previous shortcut and release. Restore
that shortcut if selection fails. The ordinary Dock or Finder icon still
starts the app normally.

## Verify and disable

Use a disposable session and runtime first. Check that completion and opening
the panel leave read unknown, one button press produces the matching receipt,
and a panel retained across another completion cannot mark the newer reply.
Reopen and confirm the newer reply. Also test missing credentials, unavailable
runtime and session clear. Inspect only declared metadata, privately; keep
native identifiers, tokens and diagnostic originals out of Git and GitHub.

For Codex, start with two completed synthetic threads and matching lifecycle
records. Open one through the controlled Desktop instance and leave the other
unopened. Independently verify the committed identity, current turn, finished
notice and native revisions in the runtime, and the untouched control. A
protocol client sending a read request is a native integration test, not UI
acceptance. Where computer-use access is restricted, use an operator action
and independent metadata readback without bypassing that restriction.

Installed acceptance repeats the selected supported path after the runtime and
host artifacts are deployed. For Claude, disable its private producer file to
refuse later helper calls, or set `bunny-read@bunny` to `false` in
`enabledPlugins` and start a new session. For Codex,
use the stop/relaunch procedure above; changing its file alone does not stop
the active collector. Neither procedure erases committed evidence. Do not infer
backward storage compatibility merely from unchanged table names; assess the
exact previous release under the owning upgrade guide.
