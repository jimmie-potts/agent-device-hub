# Run and maintain the personal B.U.N.N.Y. container

This is the small manual container profile for one operator. Mac Docker Desktop
is the normal target; Windows Docker Desktop is an alternate target with its own
qualification. It uses the existing Node 24 runtime and embedded stores. The
separate sealed-package prototype and installed WSL upgrade procedure remain
unchanged. This profile does not claim their acceptance or perform a live cutover.

The owner's [personal-project scope decision](decisions/0008-runtime-hosting.md#personal-installation-scope--2026-10-28)
accepts this manual Mac setup. Further Windows/AMD64 installation qualification,
distribution without a source checkout and generalized update commands are optional
future work. Existing alternate-host code and evidence remain retained. The
[optional maintenance design](runtime-manual-maintenance.md) adds no prerequisite
to this procedure. Keep existing data and writer protections, and coordinate the
maintenance window. The qualified batch operator below supplies a private operation lock and unfinished-operation marker for cooperating host commands.

Run the host commands below from the repository root with Node 24, Docker Desktop's
Linux engine and its Compose plugin available. Use an already built, reviewed
local image; the operator commands never pull or build one. Keep the operator
scripts and image at the same source revision.

## Manual operation after Mac sign-in

[ADR 0008](decisions/0008-runtime-hosting.md) selects the Mac Mini as the primary,
self-sufficient hub host. The PC is optional to its normal operation. This guide
operates the delivered container profiles; their qualification limits still apply.
The local browser profile below is loopback-only and runs the core plus only the
modules that reach no device. The [production profile](#production-device-profile)
adds explicit device admission with separately qualified dependencies and targets;
do not enable them by weakening the local profile's admission rules.

Keep one selected release outside active development and preview checkouts: the
reviewed immutable image, matching operator scripts, owned Compose file, project
name and private state/config/secrets volumes. Record those identities privately.
Use the same explicit project and Compose selection for every operation. The
fresh-volume examples below are setup/rehearsal examples, not a daily startup
procedure for an existing instance.

After a Mac restart, unlock FileVault and sign in; nothing runs before that, which
is accepted downtime. With [start at sign-in](#start-at-sign-in) installed, the core
then starts by itself. A notification reports a refusal, and these steps are how
you start it by hand then or at any other time. A crash or a Docker Desktop restart
during a session leaves the core stopped until the next sign-in.

1. Confirm Docker Desktop's Linux engine is running; it starts at sign-in if that
   setting is on.
2. Select the existing owned instance and inspect its process state with the
   operator's `status`. Confirm the selected image and mounts before `start`.
   Never rerun fresh provisioning or create replacement empty volumes as a way
   to resume an existing personal instance.
3. Use `start`, then `status` and the runtime health command in
   [Start, stop and inspect](#start-stop-and-inspect). For the local browser profile,
   supply its owned `--compose LOCAL_COMPOSE` file every time and verify the actual
   rendered dashboard at its loopback URL. Docker process state alone is not health.
4. Before maintenance, use `stop` and verify the selected container is stopped
   with PID zero. Keep other operators and restart actors out of the window. Take
   and verify a [consistent backup](#back-up-a-stopped-instance), retaining the exact
   private configuration and external credentials separately.
5. For image replacement, assess the actual storage changes, select the reviewed
   replacement image and matching scripts manually, then follow
   [Replace an image](#replace-an-image). Preserve the previous image and latest
   state if the new start fails; do not assume an older reader can reopen changed
   stores. Include [history preparation](#prepare-history-before-activation)
   in the downtime and free space assessment. The earlier fact log also
   needs space on older stores. Check the
   state volume's free space against
   [Core history fact log](../apps/runtime/UPGRADE.md#core-history-fact-log).
6. For owner-selected recovery, preserve the failed/latest instance and state,
   state the snapshot's data gap and [restore into a separate empty instance](#restore-into-a-separate-empty-instance)
   at the archive's source revision. A partial restore stays stopped for inspection.
   There is no automatic snapshot restoration, format conversion or command replay.

This is not a WSL-to-Mac transfer recipe. The delivered restore requires the same
source revision and configuration/reference pairing; same-architecture acceptance
does not qualify cross-architecture transfer. The owning cutover must qualify the
actual stores, assets, native dependencies and host-specific paths. Stop and disable
old writers and their restart actors before making the Mac the selected device
writer, retaining the source for explicit manual return, and set the
[start hold](#hold-the-core-stopped) before any return to it. A local lease cannot
exclude another computer. The [WSL upgrade procedure](../apps/runtime/UPGRADE.md)
continues to apply only to that established installation.

## Tronbyt server on the Mac

[#1406](https://github.com/jimmie-potts/agent-device-hub/issues/1406) hosts the
Tidbyt's Tronbyt server here, beside the core and separate from it. Selecting it is the
[Tidbyt module's](../modules/tidbyt/README.md#the-tronbyt-backend) configuration and
the device transition; hosting changes neither.

| Item | Selected |
| --- | --- |
| Method | Its own Compose project, `bunny-tronbyt`, on a `linux/arm64` image built from a local clone of the upstream source beside the Compose file |
| Version | Upstream tag v2.5.2 plus one local commit, tagged `2.5.2-bunny.2`. The published v2.5.2 image (`sha256:fb0c08e9…`) stays on the Mac for rollback |
| Restart | `unless-stopped`, with Docker Desktop set to start at sign-in |
| Address | One port on loopback and on the Mac's LAN address, which a DHCP reservation on the router holds. The reservation is for the Ethernet interface |
| VPN | Reach from the LAN holds with Proton disconnected, the owner's normal state, and was not tested with it connected. Proton has made LAN devices unreachable before, so the Tidbyt may lose the server while Proton is connected |
| Firmware updates | Automatic updates off in the server's settings, so the device transition pins firmware deliberately |
| Device key | One device-scoped API key, in a private file outside Git |
| Health | `/health` and `/metrics` |

Keep the Compose file, data, backups, key and the device ID private. The private
`backup.sh` beside the Compose file stops the server, copies the data directory and starts it again. Take a backup before
changing the image, and keep the previous image for rollback.

The local commit fixes [#1411](https://github.com/jimmie-potts/agent-device-hub/issues/1411):
after a background push saves its image, the server sends the device's loop an empty
broadcast, so the tile reaches a device with nothing else to show. Interrupting pushes are
unchanged, because a broadcast ahead of one could take the channel's single slot and drop its image.
The clone exists only on the Mac, its push URL is disabled, and nothing is published
upstream. To rebuild after changing the source, take a backup, update the image tag, `VERSION`,
`COMMIT` and `BUILD_DATE` in the Compose file, and run `docker compose up -d --build`. A restart reuses the
built image and needs no network. Reaching a later upstream version means rebasing the
commit and checking it against the
[compatibility record](../modules/tidbyt/README.md#compatibility-record) first.

To roll back, restore the private copy of the previous Compose file, which names the published
image, and run `docker compose up -d`. The data needs no change, because the local build is the
same version.

After a Mac restart and sign-in the server returns by itself; a reboot on 2026-11-03
proved it, on the same address. Nothing runs before sign-in, so once the Tidbyt is moved,
its display stops updating until someone signs in. That is accepted downtime, as for the
core. The server does not need the core, the [diagnostics stack](#diagnostics-stack)
or the [private route](../apps/runtime/PRIVATE-ACCESS.md) to keep serving what it
holds; they return through [start at sign-in](#start-at-sign-in).

## Start at sign-in

The owner selected this on 2026-11-04
([#1426](https://github.com/jimmie-potts/agent-device-hub/issues/1426)). FileVault
and manual sign-in stay, so it adds no pre-login startup. Three launchd agents in
`~/Library/LaunchAgents`, plus Docker Desktop's own setting, bring everything back:

| Piece | How it returns | After a crash in the session |
| --- | --- | --- |
| Docker Desktop | **Settings → General → Start Docker Desktop when you sign in** | Not applicable |
| Core | `org.bunny.runtime-signin` runs once per sign-in | Stays stopped until the next sign-in or a manual start |
| [Diagnostics stack](#diagnostics-stack) | `restart: unless-stopped` | Docker restarts it |
| [Tronbyt server](#tronbyt-server-on-the-mac) | `restart: unless-stopped` | Docker restarts it |
| [Private route](../apps/runtime/PRIVATE-ACCESS.md#start-and-use-the-route) | `org.bunny.private-forwarder` and `org.bunny.private-serve`, with `KeepAlive` | launchd restarts it |
| Coding worker | `org.bunny.coding-worker`, with `KeepAlive` | launchd restarts it |

The core keeps `restart: "no"`, and the operator still refuses any other policy. A
Docker restart would skip the operation lease and the hold on an unfinished
deployment, and would restart a device writer on a fault nobody has looked at.

The starter waits up to five minutes for the engine, then reads the core's image
revision and Compose file from the container's own labels, so a deployment needs no
change to it. It runs `start` through the operator of that revision's release, and
reads the runtime's health for up to three minutes. It leaves a running core alone.
Sign-in starts the core even after a deliberate stop. It leaves the core stopped if
a deployment is unfinished, another operation holds the lease, an owner's start hold
exists, or the core is the replacement from a failed deployment that was reconciled;
a later deployment replaces that container and ends this last refusal. It also stays
stopped, with `records-unreadable`, when a file in the project's records directory is
corrupt or in a format the installed starter doesn't know, because it can't rule out a
failed deployment. A record an owner's maintenance script writes through the operation
lease, such as a backup or a configuration write, names no replacement and doesn't
hold the core back. It writes one line per step to
`~/.local/share/bunny/signin/signin.log`. Any refusal shows a macOS notification,
is not retried and never falls back to `docker start`. A failed health check does
not stop the core, because a degraded module would otherwise become a full outage. The starter imports the operator, so
the direct-command hang in operators older than the
[#1410](https://github.com/jimmie-potts/agent-device-hub/issues/1410) repair does
not affect it.

Health can read `ok` while devices are unavailable. Proton VPN makes every LAN
device unavailable whenever it is on, and a first Roborock poll that fails during
sign-in leaves that module unavailable until a restart
([#1331](https://github.com/jimmie-potts/agent-device-hub/issues/1331)).

Install from a checkout of the selected revision with Node 24, after turning on the
Docker Desktop setting. The route agents replace its manual sessions, so stop those
first if they exist. launchd loads the agents by itself at the next sign-in; these
commands load them now, and the first one starts the core if it is stopped:

```bash
node scripts/mac-host-install.mjs signin
```

```bash
screen -S bunny-private-caddy -X quit; screen -S bunny-private-https -X quit
```

```bash
for agent in runtime-signin private-forwarder private-serve; do launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/org.bunny.$agent.plist"; done
```

The agents use the Node that ran the install, by its version's own path. If that
version is removed, launchd cannot run the starter, so no log line or notification
appears and the core stays stopped; run the install again to fix that or to update
the starter. Pass a project to select another one with `signin PROJECT`, and pass it
on every later install too, because an install without it selects `bunny-mac-personal`.

### Hold the core stopped

Sign-in cannot see a window that runs outside the operation lease. Before any of
these, set the start hold, which survives reboots; a batch deployment needs none:

- image replacement by hand, or a window script
- maintenance that may span a reboot
- [restoring](#restore-into-a-separate-empty-instance) and handing off to another instance, which also reinstalls with `signin PROJECT`
- returning the device writer to another computer, because no lease spans two computers

```bash
touch ~/.local/state/bunny-operations/bunny-mac-personal.start-hold
```

Remove it when the window ends. The next sign-in then starts the core. The file is
per project, so use the selected project's name in both commands:

```bash
rm ~/.local/state/bunny-operations/bunny-mac-personal.start-hold
```

Booting out the agent lasts only until the next sign-in, when launchd loads it again
and it starts the core at once. To return to manual start, boot out each agent and
delete its plist.

## Mac-local browser profile

For the separately selected private HTTPS entry, use
[Private access](../apps/runtime/PRIVATE-ACCESS.md) and the explicit
`compose.private.yaml` override. It permits ordinary scoped clients behind an
authenticated Mac loopback forwarder while retaining the same port, network,
volumes, non-device modules and manual operator checks. The local profile below
remains the default and does not accept private-proxy configuration.

The explicit `deploy/container/compose.local.yaml` profile serves the existing
dashboard at `http://127.0.0.1:18788/`. It requires an image built from source
that includes this profile; the earlier isolated image cannot supply it by
changing Compose alone. Device control is literal `disabled`, client credentials
are empty by default, MCP and the launcher are off, and restart remains manual. This creates
a persistent fresh core, not device or collector setup and not old-state adoption.

For the separately approved local Mac Codex connection, follow the
[hook enrollment guide](mac-codex-hook-qualification.md#installed-qualification).
It adds only one helper-derived `BUNNY_INGEST_SOURCE` to the selected Compose
copy and its matching private ingest-only credential. Preserve the existing
volumes, take a stopped backup and recreate only the selected stopped service;
do not run fresh provisioning again. Omitting the source keeps the empty-client
default and intentionally refuses any nonempty credential list. The bearer
never belongs in Compose. Device control and browser checks remain unchanged.

This is **trusted-local browser sign-in**, not password/identity verification.
The normal same-origin session flow issues its HttpOnly/SameSite=Strict cookie;
never print, copy or publish it. No API token is generated or imported. Another
program trusted on the host may access that local sign-in. The container socket
binds its private network interface, while allowed Host/Origin values remain
only `127.0.0.1:18788` and `localhost:18788` with the existing browser checks.
Only host `127.0.0.1:18788` is published. The dedicated `local` bridge is an ordinary
bridge, with outbound connectivity permitted, IPv6 disabled and not attachable;
no other container belongs on it. This is not an outbound-isolated profile. A reachable
container could forge Host/Origin headers, so this network is part of the trust
boundary. Do not attach Tronbyt, enable host networking, add ports, or widen the
host address. This profile supplies no LAN or remote-PC ingress.

Before creation, verify that project `bunny-mac-personal`, its `_state`, `_config`,
`_secrets` volumes and `_local` network do not exist, and port 18788 has no listener.
An access/connection error is not absence. Use another unused project name only
after reviewing its ownership; do not reuse retained acceptance resources.
Select the reviewed image ID and copy `compose.local.yaml` to an owned separate
file, changing only `image:` to that immutable ID. In the following commands,
replace `LOCAL_COMPOSE` and `IMAGE_ID` with that file and image. Use that same
file for every operator invocation, from the matching reviewed source checkout.

```text
docker compose -f LOCAL_COMPOSE -p bunny-mac-personal create --no-build --pull never core
node scripts/bunny.mjs status --project bunny-mac-personal --compose LOCAL_COMPOSE
```

Keep it stopped. Verify the image revision/user and actual resolved mounts,
network, exact loopback port, disabled control and no restart policy. These new
image-initialized volumes use UID1000, mode700 directories and mode600 files.
Provision only this new instance's public-shape browser config with the reviewed
one-shot helper. It refuses any non-seeded config, pre-existing credential file,
extra entry, unsafe mode or link; a partial failure is preserved for inspection
and cannot be blindly retried. Never use this command on existing personal volumes.

```text
docker run --rm --pull never --network none --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --mount type=volume,source=bunny-mac-personal_config,target=/etc/bunny --mount type=volume,source=bunny-mac-personal_secrets,target=/run/secrets/bunny --entrypoint node IMAGE_ID /opt/bunny/deploy/container/provision-local.mjs
node scripts/bunny.mjs start --project bunny-mac-personal --compose LOCAL_COMPOSE
node scripts/bunny.mjs status --project bunny-mac-personal --compose LOCAL_COMPOSE
docker compose -f LOCAL_COMPOSE -p bunny-mac-personal ps -q core
docker exec CONTAINER_ID node /opt/bunny/deploy/container/entrypoint.mjs status
```

The helper writes `runtime-config/1.0` with `modules: {}` and an edge referring
to `/run/secrets/bunny/edge.json`, `browserAccess: trusted-loopback`, `launcher:
false`, `mcp: false`. The referenced `edge-credentials/1.0` document has an empty
`credentials` list. No private source is discovered or imported. Runtime startup
refuses device sections, another credential path or an unselected client grant in
this profile. It accepts only the [admitted module sections](#admit-a-module-that-reaches-no-device)
and the explicitly selected single ingest grant in the hook enrollment guide. Normal core
startup initializes its own private state.

Open the local URL and use its existing sign-in. Require actual rendered core
navigation and healthy core-only status, not just a listening port. Verify actual
Docker metadata has one effective loopback TCP binding, one ordinary project-only network
and no other attached container. Wrong Host and cross-origin requests must refuse.
If isolation differs, stop only this new owned instance and preserve its volumes
for inspection. The operator checks configured admission before start and effective
publication after it; it also
retains a stop path when an owned profile has a bad binding. Do not widen access
to repair a failed browser test.

Use the ordinary manual stop/status and named-volume backup below, supplying
`--compose LOCAL_COMPOSE` every time. The operator permits only this exact opted-in
binding/network; all private volume, stopped/PID-zero, image, lease, integrity and
empty-restore checks remain. Maintenance workers still run with network `none`.
For a requested separate restore, use an unused project, the same local Compose
and image, and the same fresh public-shape provisioning before restore; do not
start its target before restoration. No restore or migration is part of initial
everyday activation. PC stays stopped until a separately selected manual handoff.

### Admit a module that reaches no device

The profile keeps device control disabled. It accepts a section in the private
`runtime.json` only for a shipped module that declares no device simulation, and
it starts the core and each module that has a section, in shipped order. Today
those modules are `companions`, `weather` and `wispr`. Startup refuses with the fixed
refusal, before state effects, for:

- a section for a shipped module that declares a device simulation, or for an
  unknown name;
- a section with a `secrets` member;
- a section whose module starts after a module without a section;
- an accepted configuration that names a device.

The Codex Desktop module declares a simulation, so its released local section is
refused here. A section whose sources are all remote, with no `home`, is admitted
through its registration's `hostLocal` predicate (Hub #567): the module then reads
no local file and the collector on the other computer feeds it. Any `home` in the
section refuses startup as before. The collector's own ingest credential and its
remote ingress need the [private-access profile](../apps/runtime/PRIVATE-ACCESS.md):
the host-local profile admits exactly one ingest credential, the selected local
hook's, and no remote entry, so a collector on another computer cannot reach it
and a second ingest grant is refused there. The Volcano module's section is admitted
the same way (Hub #615), because the module reaches no device, and its collector's
credential has the same limit.

Art also declares a simulation for disposable provider tests. Its `hostLocal`
predicate admits a valid section without secrets. An empty section starts the
private catalog with no provider keys; paid generation needs the production
profile and its explicitly configured secrets. This admission adds no device
module or physical writer.

A future module that sends device commands without declaring a simulation needs
review against this rule before it ships. Device modules on the Mac wait for the
one-writer cutover in [Hub #568](https://github.com/jimmie-potts/agent-device-hub/issues/568).

The stopped backup below accepts an absolute path in `runtime.json` only under
`/run/secrets/bunny`, and it records each such file. Any other absolute path
makes every later backup refuse until the section is removed. `companions` needs
no path for its synthetic default, and an empty `companions` section keeps that
default; a hosted model provider needs its API key file as a section secret,
which only the [production profile](#production-device-profile) admits.
`wispr` needs two absolute source-file paths, and this profile mounts
no Wispr source, so it is admitted by the rule but has no qualified source here.
Do not configure it on this profile until a source mapping is qualified.

The file may also carry the runtime's optional `diagnostics` section (Hub #811),
`{"level": "info", "modules": {"companions": "debug"}}`, which sets the log's
floor and one module's own; the profiles admit it unchanged. The runtime refuses
a level outside `debug`, `info`, `warn` and `error`, or another member, with
`config-invalid` before any state effect, and a module it does not host, which
on these profiles is any module without a section of its own, at startup before
any module starts. Lowering a module's floor affects the records written after
the restart that reads the file.

Adding a section is the owner's manual private edit; the provisioning helper still
writes `modules: {}`. Keep the complete new `runtime.json` outside every checkout
and cloud-sync folder. Its edge section stays exactly as provisioned. Stop the
profile and take the stopped backup below. Then replace the file through a
one-shot container that mounts only the config volume. The script prints a fixed
refusal for input that is not JSON and syncs the file and its directory:

```text
docker run --rm -i --pull never --network none --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --mount type=volume,source=bunny-mac-personal_config,target=/etc/bunny --entrypoint node IMAGE_ID -e "const fs=require('node:fs');let next;try{next=JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')));}catch{console.error('refused: the input is not JSON');process.exit(2);}const file=fs.openSync('/etc/bunny/runtime.json.next','wx',0o600);fs.writeFileSync(file,next);fs.fsyncSync(file);fs.closeSync(file);fs.renameSync('/etc/bunny/runtime.json.next','/etc/bunny/runtime.json');const dir=fs.openSync('/etc/bunny','r');fs.fsyncSync(dir);fs.closeSync(dir);" < PRIVATE_RUNTIME_JSON
```

Start the profile with the operator, then read health. It must list `core`
running and each admitted module. A module that refuses its section or fails to
start shows `refused` or `failed`. The core and the other modules keep running,
and health is `degraded`, so `entrypoint.mjs status` exits non-zero until the
owner fixes or removes that section. To remove a module, write the file again
without its section. Its private state stays in the state volume. An image from
before this rule refuses any section, so remove every section before returning
to such an image.

### Replace the initial stopped profile without replacing its data

Set the [start hold](#hold-the-core-stopped) first, and remove it once the new
container is verified.

If the initial internal-network attempt was already created, its network cannot
be changed in place. Replace only that new profile's stopped container and
dedicated network after the owner approves the ordinary-bridge arrangement.
Do not use `down -v`, `rm -v`, prune, or remove any data volume.

First select the reviewed replacement image and matching source, and prepare the
separate Compose file as above. Use operator `stop` and `status`; independently
inspect the exact old container ID, project/service labels, PID zero, stopped
state and `restart=no`. Record its three named mounts and confirm they are
distinct ordinary local volumes with the expected read/write directions. Inspect
the exact old project network ID and require zero attached containers. An
unexpected owner, member, running process or Docker read error stops replacement.

Only after those checks, remove that exact stopped container with `docker rm
OLD_CONTAINER_ID` (without `-v`) and that exact empty network with `docker network
rm OLD_NETWORK_ID`. Retain the recorded image and all three volumes. Recreate the
same project with the new Compose file:

```text
docker compose -f LOCAL_COMPOSE -p bunny-mac-personal create --no-build --pull never core
node scripts/bunny.mjs status --project bunny-mac-personal --compose LOCAL_COMPOSE
```

Verify the recreated container uses exactly the recorded state/config/secrets
volumes and the selected immutable image. Do not run the fresh-provisioning helper
again, import credentials or replace configuration. This profile change does not
change the runtime storage format. Start only after source review, then verify
actual `NetworkSettings.Ports`, browser access, core health and strict local
admission. Preserve the data and stop the new profile if verification fails.

## Production device profile

Use this explicit profile after the selected source writer has stopped and its
restart actors are excluded under the owning cutover. A local state lease cannot
exclude another computer's writer. #568 owns the fresh-state device handoff.

Prepare an owner-only Compose file outside Git from the local and production
definitions, then pin its reviewed immutable image as for the local profile:

```text
docker compose -f deploy/container/compose.local.yaml -f deploy/container/compose.production.yaml config > PRIVATE_PRODUCTION_COMPOSE
```

The override selects `BUNNY_ACCESS=production`. Control defaults to `disabled`.
Set `BUNNY_CONTROL=enabled` explicitly when rendering the selected cutover
configuration after its writer handoff. An image replacement alone changes
neither profile nor control mode. Use the same private Compose file and project
for every operator command.

The gateway stays on host `127.0.0.1:18788` through the existing private HTTPS
forwarder. Keep the existing `edge.privateProxy`, credential path
`/run/secrets/bunny/edge.json`, `browserAccess: "trusted-loopback"`,
`launcher: false` and no Wi-Fi proxy. With `BUNNY_CONTROL=enabled`, `mcp` may
be `true` or `false`. MCP serves loopback client credentials only, and the
gateway refuses `/mcp` from the private-proxy origin. Its Host allowlist is the
gateway listener's, `127.0.0.1` and `localhost` on its port. Turning it on in an installation is the owner's
configuration change in stage 2 of
[#1595](https://github.com/jimmie-potts/agent-device-hub/issues/1595). With
control disabled, and on the host-local and private-proxy profiles, `mcp` stays
`false`. Private-profile credential
scope rules and the optional local producer's ingest-only grant remain enforced.
The private-proxy and production profiles also admit credentials with the
coding worker's own `coding-worker` role ([Hub #502](coding-worker.md)) and the
Mac Music producers' `music-producer` and `music-playback-producer` roles
([producer guide](../apps/music-producer/README.md)). The runtime binds each role
to its fixed source with no scopes. The BB-8 role, any robot ID and the
host-local profile still refuse them. Images from before Hub #1594 admit only the
coding worker's role and refuse the whole file at start.
Only production with device control enabled and a configured `blisslights`
section admits the zero-scope `blisslights-mac` role. The [Sky Lite helper](../modules/blisslights/README.md)
uses Bluetooth on the Mac. The container needs no Bluetooth access.

Host-local and private-proxy profiles keep device control disabled and refuse
named devices. The operator and entrypoint refuse startup with a retained
`BUNNY_CONTROL=standby` selection. If the container is already running, a
start request leaves it alone. A stopped container with valid legacy production
or private-proxy metadata still supports backup and restore through the existing
isolated worker.

### Grant a credential to the running core

The running core reads `edge.json` again on SIGHUP, but the entrypoint checks it
only at container start. A grant the profile refuses therefore works until the
next start, then stops the core from starting (Hub #1594). Check every grant
before reloading it:

1. Keep an owner-only copy of `edge.json` beside it in the secrets volume.
2. Write the grant with the runtime's `grantCredential`, in a one-shot container
   of the core's own image with the secrets volume writable and no network.
3. Run the start-time credential check in the running core. It reads the core's
   own configuration and the file just written, and prints the admitted count:

   ```text
   docker exec CORE_CONTAINER node /opt/bunny/deploy/container/entrypoint.mjs check-credentials
   ```

4. On a refusal, restore the copy and neither reload nor restart the core. An
   image from before Hub #1594 refuses the command itself; do not grant a role
   credential on such an image.
5. Otherwise send SIGHUP and confirm one `runtime.edge.reloaded` record with
   `bunny.outcome` `succeeded`.

Add only wanted shipped module sections to the private runtime configuration.
They start in shipped order, with a section for every declared prerequisite.
Unknown names refuse before state effects. Unconfigured modules stay inactive.
Existing non-device modules and remote-only Codex Desktop can remain configured.
With control disabled, only the existing non-device admission path is available.

Use each module's existing supported-model and configuration contracts. Secret
references must be canonical absolute paths beneath `/run/secrets/bunny/`,
backed by owner-only files in the read-only secrets volume. Unsafe references
refuse before state effects. Invalid module input or unavailable dependencies
retain their normal refused, failed or unavailable result.

No host dependency mount is supplied. The operator refuses extra mounts,
device passthrough, added capabilities, a writable root and privileged mode.
ONN is hibernated after device retirement (#1464); omit its configured section from new active profiles. Retain its private stores and the backup compatibility described below. Historical ADB setup is dormant. Roborock's selected
private target/session remain #565/#568 inputs. Admission or health does not
qualify those dependencies or physical behavior.

### Optional Pixoo hosted-GIF listener

The selected hosted-GIF profile needs a separate device-facing HTTP listener.
Select the Mac's actual private IPv4 in `BUNNY_PIXOO_BIND` and append
`deploy/container/compose.pixoo.yaml` when rendering enabled production Compose.
This adds only `PRIVATE_MAC_IPV4:41240:41240/tcp`. Never guess the address or
select a wildcard, loopback, IPv6 or public host address.

The private Pixoo section must match:

```json
"hostedGif": {"bind": "0.0.0.0", "port": 41240, "origin": "http://PRIVATE_MAC_IPV4:41240"}
```

Replace the placeholder privately. The container-side listener binds within
its namespace; its published host address remains the selected private IPv4.
Missing/mismatched selection refuses startup. Other Pixoo profiles need no
override. The gateway remains loopback-only. Device fetch reachability and
authorization need their separate physical check.

The operator checks configured and effective publication and the dedicated
ordinary project bridge before and after start. It stops its selected running
profile when isolation checks fail. State/config/secrets remain distinct ordinary
local volumes with their existing read/write directions. Maintenance workers
still use network none and never activate devices.

### Required network paths

The container reaches the home network through its dedicated bridge and Docker
Desktop's address translation. Outbound TCP and unicast UDP connections work and
their replies return to the same connection or socket; only published ports
accept inbound connections. Broadcast and multicast discovery are unavailable on
this profile and unneeded for these explicit targets. Each module needs only the
paths below, to the targets its private section names. Addresses stay private,
and reaching a physical device remains #568's exact-target check.

| Module | Path |
| --- | --- |
| Playback | Outbound HTTP to each configured Sonos control URL and Sony Audio Control endpoint at their configured ports (typically TCP 1400 and TCP 10000), and to the same Sony receiver at TCP 58080 for artwork. Sonos artwork stays on the configured origin. |
| LIFX | Outbound unicast UDP 56700 to each configured bulb address; replies return to the module's socket. |
| Tidbyt | Outbound HTTPS to `api.tidbyt.com`. |
| Pixoo | Outbound HTTP (TCP 80) to the configured device. With the hosted-GIF profile, inbound HTTP from the device to the published private IPv4 at TCP 41240. |
| Nanoleaf | Outbound HTTP (TCP 16021) to each configured controller address. |
| ONN | Hibernated after device retirement. The shipped registry excludes it; remove its active configuration during the owning deployment and preserve retained private stores. Historical ADB setup does not select active support. |
| Wemo | Outbound HTTP (SOAP) to each configured plug at its configured port, which must be in 49151 to 49159. |
| Roborock | Outbound TCP 58867 to the selected device address for the local protocol and MQTT over TLS (TCP 8883) to the session's broker. The regional `roborock.com` HTTPS API serves only the interactive session setup tool, not the container. Read-only, with the existing private target and session files. |
| Art | Outbound HTTPS to `api.openai.com` and `api.anthropic.com`, only for keys its section names. |
| Companions | Outbound HTTPS to `api.anthropic.com` only when the section selects the Anthropic provider for the B.U.N.N.Y. conversation; the synthetic default makes no outbound connection. |
| Weather | Outbound HTTPS to `api.weather.gov`. The section's coordinates go only there. |
| Presence Pro | Outbound TCP to each exact configured Native API endpoint, normally port 6053, using its configured Noise/plaintext and optional password. Read-only subscriptions; no multicast discovery. |
| Codex Desktop, companions | None. Remote Desktop evidence arrives through the private HTTPS route. |

## Diagnostics stack

The Mac-local log and trace viewer for the personal runtime
([#813](https://github.com/jimmie-potts/agent-device-hub/issues/813)) is one
owned Compose project, `bunny-diagnostics`, defined in
`deploy/diagnostics/compose.yaml`: an OpenTelemetry Collector, Loki, Tempo and
Grafana, each pinned by its multi-architecture image digest. It runs from its own
fixed folder, `~/.local/share/bunny/diagnostics/current`, not from a runtime release
or checkout, and updates separately from the runtime. With `restart: unless-stopped`
it returns with Docker Desktop after sign-in, in any order with the runtime, and a
deliberate `stop` holds across engine restarts. Only two ports exist, on the
Mac's loopback: Grafana at `http://127.0.0.1:3000/` and the Collector's OTLP/HTTP
receiver at `127.0.0.1:4318`. Nothing is published on the LAN, and the viewer is
never reachable through the private remote entry; the dashboard's Connections
page links it only when the runtime's configuration names it.

The runtime container reaches the Collector through Docker Desktop's
`host.docker.internal`, the name a container gets for its host's own loopback,
so the runtime keeps its own `local` network and the operator checks are
unchanged. Logs and spans travel on one path each (OTLP), from the runtime's
own log writer and span pipeline; the stderr journal stays as it is and is never
scraped into the same backend.

Everything the stack stores is diagnostic data the owner has agreed to lose:
seven-day retention in Loki and Tempo, enforced by their compactors; admission
limits that bound a week's worst case (Loki 1 MiB/s with a 4 MiB burst and
16 KB lines, Tempo 2 MiB/s with 5 MiB per trace); a Collector that retries a
refusing backend for 30 seconds and then drops; a runtime whose bounded queue
drops what the Collector will not take within a second and counts it
(`telemetry.dropped`, `runtime.stopped`). Memory limits are 256 MiB for the
Collector and 768 MiB each for Loki, Tempo and Grafana, about 2.5 GiB at most
beside the runtime's 4 GiB, within the Linux engine's 8 GiB (Grafana idles near
400 MiB).
Nothing here backs up, restores, spools or replays; an outage is a gap in the
viewer, never a change to an application result, and a missing record is never
proof that nothing happened. This retention and deletion applies to the three
`bunny-diagnostics_*` volumes only, never to the runtime's state, configuration
or archives.

### Set up once

From any checkout that holds the commit, install one revision. It copies
`deploy/diagnostics` at that commit to the fixed folder, keeps the last copy as
`previous` beside it and recreates the containers from the new copy, pulling any
missing pinned image. The three data volumes stay. Run the same command to update
or to move an installation off an older path:

```bash
node scripts/mac-host-install.mjs diagnostics "$(git rev-parse origin/main)"
```

`revision.txt` in the folder names what is installed. To go back, install the
earlier revision.

Point the runtime at the Collector and name the viewer for the dashboard by
adding to the private `runtime.json`, through the one-shot replacement in
[Admit a module that reaches no device](#admit-a-module-that-reaches-no-device),
stopped and backed up first:

```json
{
  "diagnostics": {"export": {"collector": "http://host.docker.internal:4318"}},
  "edge": {"placeLinks": {"grafana": "http://127.0.0.1:3000/"}}
}
```

(`diagnostics` and `placeLinks` join the existing sections; keep the rest of the
file as it is.) The runtime accepts only that alias or a numeric loopback origin
for the Collector and refuses anything else with `config-invalid`. Start the
runtime again after the edit; the export begins at startup, and the Connections
page shows **Open Grafana · Local**.

### Start, stop and inspect

```bash
docker compose -f ~/.local/share/bunny/diagnostics/current/compose.yaml start
```

```bash
docker compose -f ~/.local/share/bunny/diagnostics/current/compose.yaml ps
```

```bash
curl -s http://127.0.0.1:3000/api/health
```

```bash
docker compose -f ~/.local/share/bunny/diagnostics/current/compose.yaml stop
```

`ps` shows the four containers `Up`; Grafana's health answers
`"database": "ok"`. Read actual storage with
`docker system df -v`, under the `bunny-diagnostics_loki-data`,
`bunny-diagnostics_tempo-data` and `bunny-diagnostics_grafana-data` volumes;
the figures recorded at installation are in #813. Loss shows in three places:
the Collector's own log (`docker compose -f
~/.local/share/bunny/diagnostics/current/compose.yaml logs collector`), the runtime's `telemetry.dropped` records, and the
`runtime.stopped` record's counts.

In Grafana, **Dashboards → B.U.N.N.Y. → B.U.N.N.Y. diagnostics** holds the
starter queries: records by module, severity, event and outcome, failures and
warnings, and one trace's records and spans by trace ID. **Explore → Loki**
takes any query, such as
`{service_namespace="bunny"} | bunny_module="companions" | severity_text="WARN"`;
labels are the contract's three (`service_namespace`, `service_name`,
`deployment_environment_name`), and everything else, `trace_id` and `span_id`
included, is structured metadata. A record's details offer **Open trace** on
`trace_id`; a span in **Explore → Tempo** offers **Logs for this span**, which
runs the Loki query for that trace. Grafana itself is reached without a
password, as the dashboard's trusted loopback sign-in is, as an anonymous
Editor: that role keeps Explore (a Viewer has no `datasources:explore` in
Grafana 12) and may save dashboards, which are diagnostic data too, but cannot
add a data source, so no program on this Mac can turn Grafana's proxy into a
relay. Grafana 12 warns that a later release will support only Viewer for
anonymous access; a future image pin may then need a signed-in Editor. Another
program trusted on this Mac may open Grafana, so keep the port on loopback.

#### Hourly history warnings

Open **Connections → Diagnostics → Open Grafana**, then **Explore → Loki**.
Set the time range to include the current and previous UTC hours. Replace the
lower bound below with the previous hour's start in epoch milliseconds and
the upper bound with the current hour's start. The bounds are one hour
(3,600,000 milliseconds) apart.
The example covers 11:00 and 12:00 UTC on October 1, 2026.

```logql
{service_namespace="bunny", service_name="runtime"}
  | bunny_module="core"
  | event_name="history.entity.noisy"
  | bunny_history_hour_start_at_ms >= 1790852400000
  | bunny_history_hour_start_at_ms <= 1790856000000
```

Open a record's details for the writer, family, entity ID, hour, count and
threshold. Each received record reports the threshold crossing. Filtering,
disabled export or lost telemetry can leave gaps in the view.

To discard every diagnostic record and start again, which the owner accepts:

```bash
docker compose -f ~/.local/share/bunny/diagnostics/current/compose.yaml down -v
```

That removes only this project's containers, network and the three
`bunny-diagnostics_*` volumes.

## Prepare history before activation

A forward [qualified batch](#deploy-a-qualified-batch) performs this step
automatically. Use the operator from the selected release. Include the
[space and time estimate](../apps/runtime/UPGRADE.md#plan-space-and-downtime)
in the forward assessment. Keep the start hold in place. The operator
checks PID zero and the preserved volumes, then runs the qualified image
without networking. It mounts only state and the read-only archive.
The worker holds the existing core lease while comparing the backup's
core database and sidecars with the stopped copy, preparing history and
checking the committed definitions on reopen. It releases the lease
before the operator removes the stopped container. The private batch
record binds the result to the image, revision and manifest digest.

For manual forward replacement, first [back up the stopped instance](#back-up-a-stopped-instance)
to a named volume. Use the same project, Compose file, archive volume
and snapshot. When the old image predates preparation, select the
qualified forward helper against that exact stopped baseline. If backup
used a qualification request, use a new request ID for preparation.
The hosted download directory belongs to one request only.

```sh
node scripts/bunny.mjs prepare-history UNIQUE_SNAPSHOT --project SELECTED_PROJECT --compose PRIVATE_COMPOSE --archive-volume PRIVATE_ARCHIVE_VOLUME --qualification-request PRIVATE_FORWARD_REQUEST
```

Omit `--qualification-request` only when the selected stopped container
already uses the intended image with preparation support. For local
Compose replacement without a hosted helper, retain the original backup,
create the reviewed replacement stopped, verify its identity and volumes,
then take another stopped backup with that image and prepare against that
new snapshot before the first start. A new empty volume needs no upgrade.
Direct container starts, sign-in, CLI and simulated runtimes all use the
core's schema check. Standalone state directories use the
[standalone command](../apps/runtime/UPGRADE.md#history-read-indexes).

Require a successful exit and a complete result. No reply, a stale
backup, a failed check or a changed writer means stop. Preserve the
latest state and WAL, inspect the phase and actual process and image
identity, then reconcile any pending batch. For a manual preparation, inspect the
private `~/.local/state/bunny-operations/<project>.pending.json`. After confirming
the worker has exited and the original container is still stopped, use
its pending operation ID with the same project.

```sh
node scripts/bunny.mjs reconcile-history PENDING_ID --project SELECTED_PROJECT
```

The operator checks the worker, stopped container ID, image and volume
mounts before releasing the hold. Reconciliation records that observation
only. Leave the runtime stopped until preparation succeeds. Correct the
cause and use
a new request and fresh verified backup for an explicit retry. A retry
checks the latest schema even when a previous commit lacked a receipt.
Never restore an old snapshot to retry preparation.

## Replace an image

Set the [start hold](#hold-the-core-stopped) first, and remove it once the replacement
is verified, so a reboot during the window cannot start a core that is mid-replacement.

`start` resumes the selected existing container; it does not apply a changed
Compose image. First stop and verify PID zero, take and verify a consistent
backup, and assess the replacement's actual storage changes as described above.
Record the exact owned container ID, immutable image ID, project/service labels,
state/config/secrets volume names and network. Keep the old image and backup.

Prepare the owned Compose file with the reviewed replacement image ID and use
operator scripts from that same revision. Remove only the verified stopped
container with `docker rm OLD_CONTAINER_ID`, without `-v`. Retain its volumes and
network. Recreate the same project using that Compose file's `create --no-build
--pull never core`, as in the selected profile's creation example. Do not run
fresh provisioning again. Before starting, inspect that the new container uses
exactly the recorded private volumes, intended image, network, admission settings
and `restart=no`; stop on an ownership mismatch or an unreadable result.

Complete [history preparation](#prepare-history-before-activation) for a
forward replacement before starting. Use the operator's explicit
project/Compose selection to start, then verify
process state, runtime health and the selected client path. If verification fails,
stop the owned replacement and preserve its latest state for diagnosis. Returning
to an old image or snapshot requires the separate compatibility and recovery
decision above; deleting volumes is never part of ordinary replacement.

## Prepare private persistent volumes

The examples use `bunny-core:local` and two new project names: `bunny` and
`bunny-restore`. Choose unused names so existing state and configuration stay
intact. Inspect the selected image before creating either instance:

```text
docker image inspect bunny-core:local
docker compose -f deploy/container/compose.yaml -p bunny create --no-build --pull never core
```

Check the image's full `org.opencontainers.image.revision`, architecture and
`1000:1000` user. If the reviewed image has a different local tag or image ID,
copy `deploy/container/compose.yaml` to a separate file and change only its
`image:` value. Use `-f FILE` for every Compose command and `--compose FILE` for
every operator command below, on both the source and restore projects. Do not
replace an unrelated image tag or use a different revision for restore.

`create` leaves the container stopped. Docker initializes its three new named
volumes from the image's private directories: state, configuration and secrets,
owned by UID 1000 with mode 700. The initial `runtime.json` is mode 600 and contains
`{"schema":"runtime-config/1.0","modules":{}}`. This is sufficient for the
core-only health path; no real credentials or device configuration are supplied.
Use `docker compose -f deploy/container/compose.yaml -p bunny ps -a` to inspect
the stopped container. Never remove volumes to repair an ordinary startup failure.

## Start, stop and inspect

Start the prepared instance and inspect its process state:

```text
node scripts/bunny.mjs start --project bunny
node scripts/bunny.mjs status --project bunny
```

The Compose service is `core`, running as `1000:1000`, with no automatic restart
and no published ports. Its listener is `127.0.0.1:8788` inside the container.
`status` reports Docker process state; it does not claim runtime health. For a
running instance, get its single `core` container ID, then replace `CONTAINER_ID`
in the health command with that ID:

```text
docker compose -f deploy/container/compose.yaml -p bunny ps -q core
docker exec CONTAINER_ID node /opt/bunny/deploy/container/entrypoint.mjs status
```

Require a successful health command and the real `core` module in `running` state.
If it is still starting, inspect again before treating startup as healthy.
Stop explicitly when finished with `node scripts/bunny.mjs stop --project bunny`.
Authenticated workflow probes also run inside it using explicitly supplied
credentials. A browser on the host cannot reach this internal-only listener.

The fixed locations are:

| Location | Purpose |
| --- | --- |
| `/opt/bunny` | Reviewed image source and build |
| `/var/lib/bunny` | Private persistent state volume, read/write |
| `/etc/bunny/runtime.json` | Existing `runtime-config/1.0`, config volume mounted read-only |
| `/run/secrets/bunny` | Explicit existing credential files, volume mounted read-only |

Keep directories mode 700 and files mode 600, owned by UID 1000. Configuration
can omit the edge for core health; authenticated sessions need its explicit
credential reference. The isolated acceptance rehearsal provisioned synthetic
`edge-credentials/1.0` files at `/run/secrets/bunny/edge.json` and identical
configuration/reference bytes in the source and separate restore volumes before
either runtime started. Its config used
`"edge":{"credentials":"/run/secrets/bunny/edge.json"}`. That rehearsal does not
provision an installed client or real credentials. Keep existing private
configuration and its exact external reference files separately available; never
put them in the image, checkout or command output. No credential is generated by
the operator commands. The image starts with device control disabled and
instantiates only the real session core.
Enabling shipped modules is an explicit separate configuration choice.

Before enabling device control on another host, manually stop and verify the old
host's device writer, including any restart actor. The local state lease prevents
two cooperating processes from opening the same volume; it cannot prevent two
hosts with separate volumes from controlling one device. Do not use a copied
volume or a control flag as proof of a device handoff. An already accepted device
command can still finish; no maintenance command replays it.

## Back up a stopped instance

Use the same simple named-volume backup path on Mac and Windows.
Native Windows manual `start`, `stop`, and named-volume `backup` and `restore`
retain the existing Docker operator checks. They use manual writer coordination,
not the POSIX batch lock on the selected Mac below, and cannot participate in a Mac batch
operation. This preserves the existing route without adding Windows qualification.
Native Windows host-directory export remains refused.

Choose a new archive volume name distinct from both projects' state, config and
secrets.
First check that it does not already exist; an existing volume must be preserved
and a different name selected. A connection/permission error is not evidence
that the name is unused.

```text
docker volume inspect bunny-archives
```

After Docker specifically reports that this volume does not exist, create it.
The first mount at the image's existing private `/var/lib/bunny` directory uses
Docker's image copy-up to initialize the new root as UID 1000, mode 700. The
unprivileged helper verifies that ownership, mode and emptiness; it does not
chown anything or bind a host path. Stop if it fails.

```text
docker volume create bunny-archives
docker run --rm --pull never --network none --read-only --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 4g --cpus 2 --mount type=volume,source=bunny-archives,target=/var/lib/bunny --entrypoint node bunny-core:local -e "const fs=require('node:fs'),assert=require('node:assert/strict');const s=fs.statSync('/var/lib/bunny');assert.equal(s.uid,1000);assert.equal(s.mode&511,448);assert.equal(fs.readdirSync('/var/lib/bunny').length,0)"
node scripts/bunny.mjs stop --project bunny
node scripts/bunny.mjs backup snapshot-1 --archive-volume bunny-archives --project bunny
```

Use the same selected image tag/ID for this helper if you changed the Compose
image. This helper is not a test job: run it as written, whatever test work is
running ([Test work on the Mac](development.md#test-work-on-the-mac), item 2).
Reuse the archive volume for later snapshots, each with a new name; do not
repeat its empty-volume initialization after creating a snapshot.

The archive volume must already exist, use the local driver without driver options,
and be separate from state, configuration and secrets. Those three input volumes
must also be distinct local volumes without driver options. Provision its root as
UID 1000, mode 700 as above. The operator helper never creates or changes its
permissions. A snapshot name is a single relative name
starting with a letter or digit, followed only by letters, digits, dots, hyphens
or underscores (at most 128 characters). The worker mounts only that selected
archive volume at `/backup`, read-only for restore, with no host bind mount. All
archive integrity, state-lock and empty-target checks below still apply. Native
Windows host-directory export remains unsupported. This volume is local storage;
keeping it on the same Docker disk does not protect against loss of that disk.

Private POSIX-directory export is a separate Mac option: stop first, then use
`node scripts/bunny.mjs backup /ABSOLUTE/PRIVATE/BACKUPS/snapshot-1 --project bunny`.
The existing parent must belong to you, have mode 700, be reached without
symlinks and be outside every checkout. Native Windows host-directory export
remains refused pending ACL qualification; use the named-volume path above.

The helper inspects the exact selected container: stopped, no remaining PID,
no restart policy, expected private volume mounts and no published ports. A
default one-shot worker from that exact image takes the runtime's existing SQLite
state lease. The explicit qualified maintenance-helper route below can instead
use its reviewed newer image while retaining the old source attribution and the
same lease. A competing runtime or maintenance worker refuses. Keep other operators,
Compose updates, legacy starts and restart actors out of this maintenance window.

The resulting directory archive contains `manifest.json`, `runtime.json` and
`state/`. It retains every regular private state file, including inactive module
data, SQLite WAL/journals, assets and internal request-digest keys. Keys stay
paired with their database and are checked through the SDK's existing verifier;
no missing key is generated. The empty core coordination file is recreated on
restore, and the launcher socket is omitted. Reading the held coordination file
would risk dropping its POSIX lock, so the backup never opens it.

External credentials are not copied. The private manifest records their selected
paths and hashes. Keep those exact private files separately available for restore.
Other absolute configuration paths remain refused, except the three declared
fields in a valid `modules.onn` section: `adbSocket`, `hostExecutable` and
`hostKeyDirectory`. The repaired worker records their exact configuration
locations and original paths as external host dependencies. It never stats,
opens, hashes, copies or activates those dependencies or `adbkey`. The declared
executable fingerprint remains part of the original configuration; backup does
not recalculate or qualify it. No directory is exported or path rewritten.
Actual secret references keep their existing file/hash verification. A declared
dependency that lexically overlaps a secret reference refuses before reference
I/O, so that second role cannot cause dependency access. This comparison performs
no filesystem resolution. Missing secret references still refuse completion.

The repaired worker writes `bunny-container-backup/2`. Its manifest records the
old runtime `revision`, separate maintenance `helper` image/revision, exact
`externalHostDependencies`, original config hash, secret references and state
inventory. Version 1 archives retain their legacy verification rules. Old readers
refuse version 2; use the repaired reviewed helper to verify it. A declared
external dependency is unverified, and a complete backup does not establish ADB
availability, pairing, host compatibility or physical behavior. Existing archives
are preserved unchanged. An earlier archive that omitted ONN is not retroactively
qualified as a complete standalone recovery artifact.

Files are copied with integrity checks and synchronized before success. Database
checks run on disposable copies so SQLite recovery cannot alter the archive.
An error leaves partial output for inspection and does not count as a backup.
Keep archives, manifests, keys and raw evidence private and outside Git, GitHub,
build contexts and shared artifacts. This local backup is not encrypted.

## Select a qualified maintenance helper

An older installed image may still contain the ONN backup refusal. A host-source
update alone does not repair that image's embedded worker. Select a successfully
qualified candidate containing the repair through the same private qualification
request used by [qualified batch deployment](#deploy-a-qualified-batch):

```text
node scripts/bunny.mjs backup UNIQUE_SNAPSHOT --project SELECTED_PROJECT --compose PRIVATE_COMPOSE --archive-volume PRIVATE_ARCHIVES --qualification-request PRIVATE_REQUEST
```

The request identifies the observed old container/image/revision, candidate,
qualification run/attempt and focused whole-change assessment. Use a new request
ID and snapshot name. The operator first reads authenticated main once and proves
the candidate is its ancestor against that exact pinned revision. Unavailable,
diverged or contradictory comparisons refuse before artifact download or image
load; the candidate workflow cannot approve its own integration. A later main
advance preserves a valid pinned comparison. The operator reads authentic hosted qualification and
artifact evidence, verifies the archive and loaded immutable ARM64 image, then
admits a process-local helper bound to that exact old target. A raw image value,
serialized capability or local receipt assertion cannot select it. Recheck the
actual old target and helper source/platform before invoking the fixed worker.
The private manifest and operation evidence distinguish old source from helper
source. A helper without the new matching success receipt refuses completion.

The worker keeps the existing private mounts, read-only configuration/secrets,
no-network execution and actual state lease. It never starts the runtime or
changes the full configuration. The qualified batch uses its already validated
candidate for this helper automatically. All installed checks and the designated
writer handoff still belong to the coordinating deployment operation.

The same explicit helper selection is available to the existing separate
empty-target `restore` command when its archive requires the repaired reader.
It preserves exact old-source/config/reference checks, a stopped empty target,
latest failed-state preservation and the explicit snapshot/data-gap decision.
This source capability does not select or qualify an installed restore, data
transfer or broader recoverability under #1168.

The new helper route is qualified only on the selected Mac/POSIX ARM64 lane.
Native Windows retains its existing manual same-image commands and refuses
`--qualification-request` before any new helper work.

A refusal prints one canonical JSON error body, for example
`{"error":{"code":"invalid-request","retryable":false,"detail":"Maintenance stage configuration refused. Preserve partial output and inspect the selected instance."}}`.
The shared registry supplies `retryable`; the detail contains only an allowlisted
stage and fixed guidance. The host accepts only exact known worker bodies.
Raw exceptions, configured paths, credential bytes and other subprocess stderr are never echoed.
Preserve partial output and inspect it before an explicitly selected next step.

## Restore into a separate empty instance

Set the [start hold](#hold-the-core-stopped) on the failed instance first. After a
handoff, keep that hold and install with `signin PROJECT` for the restored project,
or the next sign-in starts the old instance beside it.

Preserve the failed/latest instance and its state. Create a separate stopped
Compose instance with an empty state volume, the same reviewed source revision,
and the exact archived configuration and external credentials. Do not run the
new instance before restore. Copy configuration and credentials only through the
explicit private provisioning procedure; the helper does not discover or rotate
them. For an archive made with the unchanged seeded core-only configuration,
the new image-seeded config already matches and there are no external references.
For a customized archive, the exact private config/reference files must be
provisioned before restore; the default config cannot stand in for them.

Create a different, unused project with the same selected image. This creates
its private volumes without ever starting a runtime or initializing its state:

```text
docker compose -f deploy/container/compose.yaml -p bunny-restore create --no-build --pull never core
node scripts/bunny.mjs status --project bunny-restore
node scripts/bunny.mjs restore snapshot-1 --archive-volume bunny-archives --project bunny-restore
node scripts/bunny.mjs status --project bunny-restore
```

Require restore to report `status: complete` and `startup: stopped`; the subsequent
process status must still be stopped (`created` or `exited`). Do not run `start`
before restore. For the optional POSIX archive path, replace the restore arguments
with the absolute snapshot directory instead of `snapshot-1 --archive-volume ...`.

Restore validates the entire archive and configuration/reference pairing before
writing. It refuses a different source revision, corruption, unsafe files,
missing keys, occupied state or a previous partial restore. It then holds the
same state lease, writes `.restore-pending`, copies the state and verifies it.
Startup must refuse while that marker exists. Only a successful, synchronized
restore removes it. Failure leaves the partial target for inspection; preserve
it and use another empty target after correcting the cause. Never remove the
marker merely to make a partial restore start.

Restore leaves the instance stopped. Check it first with device control disabled
and inspect the selected records/assets. Snapshot restoration loses changes
since `createdAt` in the private manifest. State the actual data gap before an
owner-selected live handoff; retaining the original avoids destroying that later
state. There is no automatic rollback, schema conversion or command replay.

For the isolated core-only rehearsal, explicitly start the restored project,
check health using its own container ID, inspect retained records, then stop:

```text
node scripts/bunny.mjs start --project bunny-restore
docker compose -f deploy/container/compose.yaml -p bunny-restore ps -q core
docker exec CONTAINER_ID node /opt/bunny/deploy/container/entrypoint.mjs status
node scripts/bunny.mjs stop --project bunny-restore
```

Keep the original stopped instance and all its volumes. Do not enable another
host's device controller as part of this rehearsal.

For an ordinary image replacement, stop, take and verify a backup, select the
reviewed replacement manually, then start and check. Assess any actual storage
format change before starting it. Older readers are not assumed safe. The
established WSL installation still follows [its upgrade procedure](../apps/runtime/UPGRADE.md).

## Source validation

Build with Node 24, then run:

```text
npm run build
npm run lint:js
npm run typecheck
node --test scripts/tests/bunny.test.mjs scripts/tests/bunny-backup.test.mjs deploy/container/tests/context.test.mjs deploy/container/tests/entrypoint.test.mjs deploy/container/tests/runtime.test.mjs deploy/container/tests/provision-local.test.mjs deploy/container/tests/production-acceptance.test.mjs
```

Linux tests exercise real lease contention, committed WAL records, retained
assets, database/key pairing, unsafe files, corrupt archives and interruption
with a pending marker. The host wrapper tests exact Docker selections.

Run the production acceptance test with `BUNNY_CONTAINER_ACCEPTANCE=1` only
inside an owned disposable Linux container with networking disabled, no host
ports/files/credentials and a fresh writable `/run/secrets/bunny` directory:

```text
node --test deploy/container/tests/production-acceptance.test.mjs
```

It uses the production selector with the existing simulated factories and fresh
synthetic state for household modules, companions and remote Desktop. It also
checks honest missing-dependency refusals. There is no production simulation
flag. Ordinary source runs report this explicit exercise skipped.

The same file's second exercise, `production modules qualify on this host`,
records what a Mac release can establish without a device before #568 activates
a module (#565). It records the image's architecture, kernel, Node and SQLite
versions, the compiled packages the image carries, and that `sharp`, the compiled
dependency Pixoo, playback and Tidbyt share, renders. Then, for each
selected module on fresh synthetic state with simulated transports, it records
startup, owner-only store and folder modes with the log present, the lease and
second-start refusals that separate child processes observe while the runtime
runs, with the competing runtime's per-module states, a port-conflict refusal
that creates no store, a clean stop that checkpoints every log and leaves the
lease free for another process, a reopen on the same stores, and the real
build's honest outcome for an empty section. The in-process stop releases the
lease because the exercise owns its runtime; the container entrypoint holds its
ownership until its process exits. It prints one
`production-module-qualification/1.0` JSON record naming module and platform
facts only. Compare its `arch` with `docker version --format '{{.Server.Arch}}'`
to establish native rather than emulated execution. Keep the run's log with the
release's private evidence. Simulated transports establish no physical result.

Run both exercises against the exact image in a disposable container of it,
with no network, host mount, published port or credential:

```text
docker run --rm --pull never --network none --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 --memory 4g -e BUNNY_CONTAINER_ACCEPTANCE=1 --entrypoint node IMAGE_ID --test deploy/container/tests/production-acceptance.test.mjs
```

The container's own writable layer supplies the fresh `/run/secrets/bunny` and
temporary directories, and nothing persists after it exits. On the Mac it is not
a test job: run it as written, whatever test work is running
([Test work on the Mac](development.md#test-work-on-the-mac), item 2). An image
built before an exercise existed can still be recorded: create the container
stopped, copy the exercise file into it with `docker cp`, then start it. Attribute that record to
both the image revision and the exercise's revision.

Actual
operator acceptance is separate from those source tests. At code revision
`b7d7e488f1c4c9087a6455cfd1030dd78f437e33`, Windows-hosted Linux AMD64 and
Mac-hosted Linux ARM64 each passed 47 focused Linux tests and an independent
10-check operator journey, including a stopped backup and restore into a separate
empty instance on that same architecture. The journey also checked authenticated
synthetic ingestion, anonymous refusal, restart persistence
with explicit uncertainty, and clean shutdown. These results do not qualify
transferring an archive between architectures, a native Windows/macOS core,
host browser access, real collectors/devices or live deployment. No full
verification harness is required for this lane.

## Deploy a qualified batch

`npm run deploy:batch -- deploy --request /ABSOLUTE/PRIVATE/request.json` is the
bounded image replacement route for the established Mac. Run matching reviewed
operator scripts from the qualified revision, with Node 24, Docker Desktop and
an authenticated GitHub CLI. It fetches the exact successful release qualification
and image artifacts from GitHub, verifies their run, revision, job and hash binding,
loads that image and inspects its Linux ARM64 identity. It does not build, pull,
choose newest main, change private settings or select a physical test.

Before executing the batch, retain matching built Node 24 host source in the
selected private release outside development and preview checkouts. Run the batch
and subsequent maintenance from that stable source. For the project installed
in the Mac sign-in agent, place the source at
`~/.local/share/bunny/releases/<revision>/source` or retain the historical
`<revision>/build/source` layout. The revision directory uses the full image
revision. If the retained source is a Git checkout elsewhere, register it with a
`source` symlink in the revision directory. Its HEAD must match the revision and
its tracked files must be clean. If both paths exist, they must resolve to the
same operator. The batch verifies this selection before stopping the core and
checks it again against the replacement container's labels before recording
success. A missing or conflicting selection refuses the batch.

Loading a container image does not update the host operator. Retained older
operators do not participate in the new shared operation lease.

Prepare a mode-600 request outside Git in an owner-only directory. Select the
whole included batch and assess its actual stored-format changes and affected
installed clients before executing it. Keep the request and operational evidence
private. This is the public-shape request format; replace every synthetic identity
with the selected target's observed value:

```json
{
  "schema": "bunny-batch-deployment/1.0",
  "operation": "forward",
  "id": "batch-example",
  "owner": "designated-deployment-task",
  "project": "selected-project",
  "compose": "/ABSOLUTE/PRIVATE/compose.yaml",
  "containerId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "previousImage": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "previousRevision": "cccccccccccccccccccccccccccccccccccccccc",
  "candidate": "dddddddddddddddddddddddddddddddddddddddd",
  "runId": 123,
  "runAttempt": 1,
  "includedIssues": ["https://github.com/jimmie-potts/agent-device-hub/issues/1365"],
  "requiredModules": ["core"],
  "client": "trusted-browser",
  "forward": {
    "assessment": "Focused assessment of the whole selected change set.",
    "evidence": "Private reader/write/reopen evidence for actual changed formats."
  },
  "recovery": {"status": "unknown"},
  "backup": {"volume": "selected-private-archive-volume", "name": "unique-snapshot"}
}
```

The selected Compose directory must be owner-only, outside every checkout and
without symlink traversal. Prepare the existing ordinary private archive volume
using [stopped backup](#back-up-a-stopped-instance). Use a new request ID and
snapshot name each time. The authenticated qualification intake also admits the candidate as the fixed
maintenance helper for the observed old target. The operator renders that exact Compose selection,
preserves its environment, private volumes, network and bindings, and writes an
owner-only replacement Compose JSON beside it with only the qualified image
changed. The replacement is named after the request ID alone,
`<request id>.compose.json` in the same directory, and is created exclusively, so
an existing file at that path refuses the batch. It pins its source hash and checks
the actual selected container again before stopping. No arbitrary command or
callback is accepted from the request.

The next request's `compose` is the active Compose file: the last successful
record's `replacementCompose`. The running core's
`com.docker.compose.project.config_files` label names the same path, and sign-in
starts from that label. Read both and use the path only when they agree. Because
the name comes from the request ID, it stays the same length however many batches
chain from one directory. A `compose` with an older operator's longer
replacement name works the same way, and its replacement gets the short name.

On the selected Mac host, every cooperating write uses one private POSIX directory,
`~/.local/state/bunny-operations`, outside Git. Each project has one empty SQLite coordination file ending in
`.operation-owner`, a pending marker and a records directory. Deployment, manual
maintenance and reconciliation use the runtime core's same lease helper on that
file. Process death releases the OS lease, while the pending marker remains. Manual `start`, `stop`, `backup`, `prepare-history` and `restore`
commands use the same guard; `status` stays read-only. Do not bypass an active
operation with direct Docker/Compose commands, an old operator revision or another
host. The lock coordinates these host commands; the runtime still owns its actual
store/device leases. No lock claims to exclude a different computer.

The operator records intent before stop, backup, forward history preparation,
removal, creation, start, health and client verification. It verifies PID zero before backup/removal, removes only
the selected stopped container without its volumes and starts only the exact
replacement after checking its preserved resources. Health must identify every
`requiredModules` entry as running. The fixed client probe signs into the local
browser protocol, verifies its session and logs out without device commands.
That protocol check does not replace any affected real-client/browser journey
selected by the batch. The coordinating deployment task records those checks in
the private deployment evidence and public sanitized batch summary.

Success records the exact revision, image, new container, backup identity, checks
and writer release after actual unlock. Feature issues link that same public batch
result and reuse its verified release. Keep any unfinished real-client or physical
obligation open. Operational records contain native identities and private paths;
publish only sanitized summaries and source/check links.

The completed private handoff must name the retained host source and operator
path, exact revision, project, shared operation-root path and the record's actual
`replacementCompose`, together with the verified checks and writer release.
Future maintenance uses those references under the same host user and home.
Retain the source and the directory containing the active Compose file, including
an older release directory when the replacement file is stored there. Remove a
task checkout only after reading back the stable-source handoff; otherwise record
that checkout as an installed dependency and keep it.

A failed start or check stops only the owned failed replacement where possible,
preserves latest data and leaves the last intended phase pending. When writing the
replacement Compose file fails, the record's `failedPhase` is `preparing-compose`,
its `failedStep` is `writing-replacement-compose` and its `failedFileError` names
the file-system code, such as `EEXIST` or `ENAMETOOLONG`, or `other`. Nothing has
been stopped at that point. A stop that cannot be verified is uncertain. There is
no retry, oscillation or automatic rollback. Sign-in leaves a failed replacement stopped until a later deployment
replaces it, even after a reconcile. If you remove or recreate a container by hand,
[set the start hold](#hold-the-core-stopped) first. Inspect the record, Docker identity/state and private latest stores
before explicitly running:

```text
npm run deploy:batch -- reconcile --request /ABSOLUTE/PRIVATE/request.json
```

Reconciliation refuses a held lease, records actual target
identity/process state and releases the hold. It performs no image selection,
restart, snapshot restoration or automatic continuation. Prepare a new request
against the observed current identity for a later fix forward. If a process died
after creation but before its container ID was recorded, reconciliation permits
only the recorded candidate image and project/service ownership. Preserve the
latest volumes and all failed-state evidence. If no container remains after an
interrupted removal, inspect the record's pinned `replacementCompose`, its
qualified image and preserved volumes before an explicit manual `start` with
that exact Compose file. This uses the same guard and does not repeat the failed
deployment or restore a snapshot.

An explicit previous-image return uses `"operation": "return"`, a matching
qualified release for that previous image and `"recovery":{"status":"qualified"}`.
Supply `--compatibility /ABSOLUTE/PRIVATE/compatibility.json`. Its mode-600
`bunny-image-return/1.0` receipt must name `outcome: compatible`, the exact `image`
and `revision`, `stateSha256`, `configSha256` and a nonempty `evidence`
reference. Establish that reader/configuration on the latest state using an owned
copy and the affected readers, then bind the receipt to the stopped backup this
operation verifies. `stateSha256` is SHA-256 of the JSON object containing the
manifest's `configSha256`, `references`, `directories` and `files`, in that key
order. It excludes the snapshot timestamp and revision. First stop and back up to
a separate preliminary snapshot, qualify the previous reader on its copy and
prepare this receipt. The operation's new snapshot must have identical contents;
a changed latest store refuses the stale receipt. Unknown, incompatible or stale evidence refuses return before
image replacement. It never restores an older snapshot or deletes current data.
Unknown recovery permits an otherwise qualified forward operation. Snapshot
restoration retains its separate explicit owner decision and data-gap disclosure.
