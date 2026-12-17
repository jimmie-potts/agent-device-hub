# B.U.N.N.Y. dashboard on the runtime

The B.U.N.N.Y. dashboard served by the [runtime](../README.md)'s gateway
([Hub #922](https://github.com/jimmie-potts/agent-device-hub/issues/922)). It is
a copy of [`apps/dashboard`](../../dashboard/README.md), which remains in the
stopped old Hub for manual return until separately authorized retirement (#839); [PROVENANCE.md](PROVENANCE.md) lists
what was copied, from which commit, and what changed. The React/TypeScript page
reads the core's agent sessions through the SDK's sync and follows their live
changes ([ADR 0012](../../../docs/decisions/0012-bunny-event-platform.md)). It
polls nothing and replays nothing: after a lost stream it syncs again and shows
the core's current state.

The runtime copy includes:

- the Quiet glass shell, its retained hash routes and Places links inside Settings;
- browser sign-in on the runtime's gateway: a bookmark with trusted loopback
  sign-in, or the launcher's one-time code;
- the agent sessions, synced from the core, with a finished turn shown unread
  until the session record clears it;
- general device cards and guarded controls, music, declared module pages and a running build readout;
- the home that the owner-approved mockup lays out ("Recommended (d)", owner
  decision 7, 2026-10-06), with the Hub mode (#924) as a hero above the cards
  (#1930) and the inbox panel (#923).

Nanoleaf's existing light card and Pixoo's Display face include Work, Free and
Quiet choices. These save an individual exception; choosing the Hub's mode
returns that device to the global choice. Home's hero keeps the mode word and
three choices, with a neutral collapsed summary when saved exceptions or fresh
native differences exist. Expanding it shows the choices, available device
request evidence and links to device controls. It makes no physical-mode claim.
Failures that open an Inbox item keep using Check Inbox; a mode change refused
for a stale revision opens none and shows its refusal on the page (#1657). Native Monitor/Media, scene, power, brightness
and media controls keep their own meaning and never create saved exceptions.
All placements use the same controls and existing shell copies; opening,
navigating, reconnecting and reloading send no mode command.

The module-owned Wispr page and numeric home widget read selected collector files
on demand when browser exposure is enabled (#927). They do not subscribe to an
analytics event family. Home uses the module's reusable Quiet line card: captured
words/speaking minutes, seven selectable reporting dates with missing-date gaps,
compact stale/unavailable evidence and explicit Refresh/Open Wispr. The full
analytics page remains available; adding the card does not activate collection.

Automation opens on **Routines**, with **Rules** and **Settings** beside it.
New/Edit opens a form; switching tabs keeps its draft, and Cancel discards it.
Confirmed saves close the editor. Weekly routines select weekdays, a Hub-clock
time and ordered device actions. When the browser's zone differs from the Hub's,
each routine card, its next run and the editor's Time field also show the next
occurrence in the browser's zone (#1585); the saved time stays Hub-local. New routines and event rules remain disabled
until explicitly enabled; **Run now** is a separate action. **Preview** beside
it reads, from current records, which actions a run would send and which it would
block, with the reason and failing guard. It needs read scope, sends nothing,
writes no attempt, and clears on the next refresh or edit (#1586). The Hub runs enabled
routines while the page is closed and skips missed times. It must be running
and able to reach the target. **Recent attempts** expands admission, completion
and effect evidence; accepted commands never establish observed device state.
Reads and tab changes send no device command. A lost mutation reply keeps the
draft and locks further changes until explicit refresh, without retry.
Device maximum-on protection remains a separate feature.

The same dashboard can use the optional [home-Wi-Fi HTTPS entry](../WIFI.md).
It keeps the existing controls and browser sessions; its HTTPS cookie is Secure.
The forwarder's owner password prompt precedes the ordinary dashboard sign-in.
Actual phone/certificate verification is separate from desktop browser tests.

## Pages, routes and widgets

The rail has **Home, Companions, Rooms, Devices and Automation**, each with an icon.
Four are links; Devices is a button that opens the Devices menu (#1889).
Companions (#1950) takes Habitat's place: `#/companions` is an overview that links
Habitat, the companion profiles, Preferences and Companion knowledge
(`companions-overview.ts`, `companions-page.tsx`). `#/habitat` and the companion
pages keep their addresses, select Companions and show it as their parent. The
conversations stay in the rail.
Settings, the feed indicator and the control mode sit at the bottom of the rail
(#1887). Settings and the indicator share one row there in the full rail and
the drawer, and the indicator sits under Settings in the icon rail (#1890): it
is an icon whose details name the feed first. Settings contains Connections
(including build/operator tools), Places and Disconnect. The rail stays in view while a page scrolls, and a destination chosen from a
navigation link opens at the top of its page. Its toggle
collapses it to icons that keep their names for assistive technology and show
them on hover or focus. It starts collapsed below 1200px and expanded from
1200px up, and the toggle's choice is kept in this browser for each of those two
window sizes (`rail-preference.ts`); it is never core or module state. At phone
width the rail is a drawer behind a menu button, closed by a chosen destination,
Escape or an outside tap, each of which returns focus to the button; the page
behind the open drawer is inert. An ended browser session shows the full rail
and still offers **Sign in again** globally, in the phone bar when the rail is a
drawer. A window too short for the rail lets it scroll with the page, with its
parts kept together at the top of the page; the shell
measures whether the rail fits, because fonts wrap its text differently from
one computer to the next. Home links Timeline and Audio, and both select Home.
The Devices directory (`#/devices`, #1950) lists the configured hardware only, in
Displays, Lighting and Appliances sections laid out as the owner's selected
device-only prototype has them: a card for each module, and for a lighting brand
a card that opens its overview with its lights directly under it. A module is
hardware when it serves or holds device records or is a known hardware module,
so a module that is down keeps its card and its state. Companion features,
Audio, art, Wispr and test fixtures are not listed; the jump palette and the
pins still reach them, and the page of a module that is not hardware selects
Home, whose cards reach it, and names Home as its parent. Task pages stay inside the device pages as tabs. Devices
are named by the label their record publishes, then by the Nanoleaf kind (Lines
or Panels) the module observes, then by their ID read as words
(`device-names.ts`). Unavailable catalog or observation evidence stays explicit.
Browsing sends no device command.

Displays have views of their own (`feature-navigation.ts`). Tidbyt opens its
Status and Content card with no page tabs. Pixoo opens **Display**, its device
page, which links **Advanced playback** (Player) and **Device settings**
(Settings), beside **Media** (Library and Playlists) and **Agent status**
(Monitor). Every existing address opens its view, and a linked page that is open
is a tab of its own. A light's page leads back to its brand.

The jump palette (#1888) opens any page from the keyboard. **Command and K** or
**Control and K** opens it from anywhere, and so does a **slash** typed outside
a text field and outside an open menu, list or dialog. A slider or a checkbox
is not a text field. On a Mac, Control and K
in a text field keeps its meaning there, deleting to the end of the line. The
rail's **Jump to…** field and the phone bar's search button open it as well. It
lists up to three pages visited most recently in this page session, the hub's
destinations with Timeline, Audio, Habitat, Settings and Connections, every
hardware page of a running module, each light's own page included, and then
every other page a running module declares (`destinations.ts`). Typing narrows the list to names and
hints that contain every typed word, the arrow keys move the choice and bring
it into view, Enter opens the page at its top, and Escape, the same key again or a
click outside closes it and returns focus to where it was. The page behind it
is inert while it is open, and the browser's back or forward closes it. While
open it reads its keys wherever focus is, keeps focus in its field when a
heading or the footer is pressed, and leaves a list scrolled by touch or wheel
where it was put. It is drawn above everything the page draws, including the
full-window visualizer. The palette only navigates: it sends no command,
sync, upload or provider request, and the recent pages are held in memory, not
in storage. Its keys do nothing while a modal dialog is open or an element is
shown full screen, since it could only open out of sight. A key pressed inside a framed module page does not reach
the shell, so there the field and the button are the way in.

The Devices row (#1889) opens a menu of the hardware the directory lists
(#1950): Displays in one column, Lighting and Appliances in the second, under a
head with its own close button, with **All devices** kept at its foot while the
lists scroll. Beside the rail it opens level with the Devices row and moves up,
no closer than 8px to the window's top, when it would not fit under it. Pixoo and
Tidbyt have one entry each. Nanoleaf and LIFX are disclosures over their lights
and their overview; they start collapsed, and the one that holds the open page
starts expanded. A module with several devices is a heading over them, and one
with a single destination is that destination under the module's name. A
module that is not running is named with its state and offers no page there,
and one whose observations are stale says so; the directory keeps the full
warnings. **All devices** opens the directory, which keeps its address. The
menu opens with focus on the open page's entry. The arrow keys, Home and End
move through the shown entries, skipping a collapsed brand's lights; Enter,
Space and the right arrow expand a brand and the left arrow collapses it.
Escape closes it with focus on the row, and a press outside
it, a chosen page or focus moving elsewhere closes it too; a press inside a
framed module page counts as outside. A page change under the open menu closes
it and hands its focus to the row. A chosen page opens
at its top with focus on the page. At phone width the menu covers the drawer as
one scrolling column with its own close button, which leaves the drawer open.
A destination stays marked on every page under it; its box moves to the
page's own row when the page has one among the pinned pages or the
conversations, as Companions does on the Conversation page.

Device, lighting-brand, Audio and module pages have a **Pin to rail** toggle in
their header; the Conversation page does not. Pinned pages are listed in the
rail under the destinations in the order they were pinned, each with a
two-letter mark, its name and, for a page of a module with several pages, the
module's name. A pinned row shows an unpin button when it is pointed at or the
button has keyboard focus. The page that is open and not pinned is a dashed
temporary row with a pin button. A row for a page whose module is not running
shows that module's state. The list scrolls inside the rail when it is
longer than the room above the foot, and the rail always has room for the
list's heading and one row. With nothing to list the heading stands alone, with
no line of explanation under it (owner direction, 2026-11-18); the rail keeps
the room for one row, so a page that shows a temporary row never changes
whether the rail fits. In the icon rail a pinned page is its mark, named
by the link's title, and unpinning uses the page's own toggle. Pins are saved
in this browser (`pins.ts`) and follow a change from another tab; they are
never core or module state. Refused or missing storage leaves them working for
the open page. A pin whose page the catalog does not declare now is not shown
and stays saved, so it returns with the page. The menu and the pins navigate,
or change that list, and nothing else: they send no command, sync, upload or
provider request.

The rail lists the chat profiles under **Conversations**, above Settings, on
every page (#1890): B.U.N.N.Y., Reachy and MicroDuck, the last two labelled
Demo. A row opens the Conversation page on that profile and is marked as the
current page while that conversation is open. A dot on a profile's tile, with
"Needs your answer" in the row's name, says the conversation waits on the
owner's answer or approval; at phone width the menu button carries the same dot
when that conversation is not the open one. The group is the companions
frontend's own component (`ConversationRail`), which the shell mounts in its
own module scope with no control authority while the catalog declares the
Conversation page of a running companions module. The shell imports that
component and `useConversationWaiting` and nothing else of the module's
conversation. The component emits the rail's own classes and ships no
stylesheet for them: `rail-label` for the heading, and in each link `rail-mono`
for the tile, `rail-text` for the name, `rail-need` for the need's words and `rail-attention` for the dot. `shell.css`
lays them out in the full rail, the icon rail and the drawer. With the
conversations the full rail needs about 710px to stay in view on a Mac and
about 730px with the Linux test container's fonts.

`navigation.tsx` shares native anchor navigation and containing-destination
selection. `directory.ts` projects the hardware inventory and `destinations.ts`
every declared page from the existing copies, without acquiring state.
`rail.tsx` owns the rail's collapse state, its icons and the measurement of whether it fits the window. `jump.ts` projects the palette's list and holds its key rules; `jump-palette.tsx` is the list. `device-menu.ts` projects the Devices menu and holds its key steps; `device-menu.tsx` is the menu. `pins.ts` holds the pinned list and the pages it can name; `pins.tsx` is the rail's list and the header toggle. `skins/quiet-glass.css` supplies light/dark semantic values over the retained
fixed attention/art tokens; `shell.css` owns shared responsive geometry. The
legacy dashboard and documentation keep their own skins. Settings can follow
displayed art colors, lock the current colors or restore Quiet glass. These
browser-local choices preserve fixed semantic colors, typography and geometry.
Additional skin selection remains separate scope.

Every page has a hash address: `#/` (also `#/home` and `#/activity`) for the
home, `#/devices`, `#/settings`, `#/lights/<brand>` and `#/rooms` for lighting, `#/audio`, `#/connections`, `#/component/<device>`, `#/music/<source>` and
`#/module/<module>/<page>`. `src/routes.ts` parses a hash into a discriminated
route, so built-in pages and component aliases are distinct kinds and an alias
of `activity` or `connections` opens only that component
([#247](https://github.com/jimmie-potts/agent-device-hub/issues/247)). A
navigation link applies its route in the click event, ahead of the browser's
deferred `hashchange`, so two pages are never shown at once, and the back button
walks the history. An address that names nothing shows a not-found message and sends nothing. The launcher's
`#launch=` fragment is not a route: the page removes it before it exchanges the
code.

`src/widgets.ts` declares the core widgets and their default sizes. `src/home-catalog.ts`
adds the current reusable device, light/group, room and Music instances, together
with availability and supported sizes. The editor reuses the existing adapters,
shared authenticated connection and module-owned frontend entries.

The optional Reachy and MicroDuck cards use the companions frontend through that
same scope on Home and their module pages. Add either through **Edit Home**;
opening a card enables neither text nor speech. Reachy has Latest, Controls and
Voice faces, with full evidence, fixtures and coding suggestions on its page.
MicroDuck's Conversation face can choose or clear a stored Reachy–Duck exchange
through the existing revision-checked owner command; More conversations reads
further bounded pages. Companion knowledge retains its selection controls. The
card shows one latest meaning and its original time; **View conversation** opens
bounded history separately. Selection and records remain with companions. Reads
produce no output; stale or denied content is hidden, and playback stays unknown
without qualified evidence. See the [module guide](../../../modules/companions/README.md#duck-home-widget).

### Customizable Home

Choose **Edit Home**, then **Add card** to search by name or category and combine
that search with the category buttons. Empty results offer **Reset filters**.
Neutral icons identify cards without loading private media or mounting control
adapters in the picker. Unavailable sources keep their reason; Add/Show changes
only the draft. Closing the picker returns focus to Add card. Move cards with the
handle or the earlier/later buttons; arrow keys on the handle provide the same
ordering. On Desktop, choose the card's shape from the ones it offers, Hide or
Remove. Hidden cards remain in the saved arrangement and can be shown again;
removal affects only that arrangement. Desktop and Phone have independent
orders. Adding a card appends it to the other arrangement if absent.
**Cancel** discards the draft, **Reset** restores that breakpoint's built-in
defaults, and **Done** saves both through the core's revision-guarded
`home-layout-set` command.

Wide layouts place cards on one unit grid (#1672): columns of at least 220px
with 16px gaps share the width, each row is one column tall, and every card is a
Small square (1×1), Wide (2×1), Tall (1×2) or Large square (2×2). That gives 3
columns at a 1100px window, 5 at 1440px and 7 at 1920px. `src/home-shapes.ts`
places cards in saved order, each at the first free position where it fits, so
a later card can fill an earlier hole; the page and Tab order stay the saved
order. Edit Home shows the real placement and marks empty cells. Phone layouts,
the Phone editor preview and windows narrower than two units stack cards in one
column at content height with full content.

In Edit Home on the grid, each card's bar shows its name and move handle; its
Options button opens Earlier, Later, the shape choice, Hide and Remove below it.
Lists calculate how many rows their card holds from its shape and the grid's cell size, with fixed row heights (`listFit` in `src/paging.ts`); rows sit at the top and the pager at the bottom, a short list leaves the rest of the card plain and an empty Inbox centres its message. No list measures itself. The built-in layout shows each card in its Standard shape; the Inbox's is Wide. A room or group with no lights says so where its artwork would be and offers Small square and Wide; a saved Tall or Large square shows as Wide until it has lights.

Each card offers only shapes its content fits at the 220px unit (`widgets.ts`
and `homeCardShapes` in `home-catalog.ts`); `tests/home-shapes.browser.ts`
measures every card in every offered shape. Inbox, Agent sessions,
Timeline, light, room and Nanoleaf cards show compact content for their shape.
Pixoo, Tidbyt and Wispr draw their own compact content in every shape: their
module frontends read the optional `presentation` field (shape and card size)
that `src/module-page.tsx` adds to the SDK frontend context while the card is on
the grid, and keep their full card without it. A Pixoo or Tidbyt card whose
module does not serve its card, or an unavailable Wispr card, shows the generic
face in one unit and keeps its saved shape (`src/module-cards.ts` holds the one
rule `main.tsx` mounts these module cards by). A card whose options menu is open
is raised above the cards after it, so the whole menu takes a pointer. A light,
room or group with lights in Small square is a ring dial, and a Wemo plug in one
unit is a press panel (see [Ring dial and press panel](#ring-dial-and-press-panel)).
Other cards show a generic face in one unit: the name, the current state and
**Open**, which leads to the card's existing device, Music or module page.
A placement saved before shapes shows Small as Small square or Tall, Standard as
the card's Standard shape and Wide as Large square or Wide. Loading never
writes; the next Done or art chip stores a shape and an agreeing width for every
placement it draws.

A release from before #1672 reads a stored layout with shapes but refuses every
Home save from its dashboard (`invalid-request`, nothing changes), because its
save schema has no `shape` and its dashboard copies the saved placements. A
width-only save is accepted and removes the shapes: in that release's dashboard
choose Edit Home, Reset with Desktop selected, Reset with Phone selected, then
Done. The runtime upgrade guide records the same under Home arrangement state.

Inbox, Agent status and Timeline page their lists through one shared pager
(`src/paged-list.tsx`, #1658), so a long list never makes its card taller than
one page of rows plus its heading and pager. **Previous**, **Next** and
"Page x of y" appear once a list needs a second page. Rows per page are fixed in
`src/paging.ts`: Inbox 5, Timeline 5 on Home and 20 on `#/timeline`, and Agent
status two rows of tiles at the card's current column count. Paging covers only
the records the page already holds and sends no request. The Inbox heading shows
the total on every page, and **Check Inbox** in the hero shows the page
holding its item. On the unit grid, rows per page are calculated from the card's
size and the fixed sizes in `src/paging.ts`, and an opened entry takes the page, with the pager hidden
until it closes; elsewhere entries open in place. Dismissing the only item on the last
page moves back a page. Agent status lists sessions that need you first; when
they fill more than a page, the page label says so. A new Timeline category or
period returns to the first page. When focus is in a list and paging or a
removed row would leave it on the page body, focus moves to a control in the
list; focus that has left the list stays where it is.

### Home hero

A fixed hero above the cards (#1930, owner decision 5 of epic #1927) shows the
hub mode as a large word under a small "Hub mode" label, a Work, Free and Quiet
switch and short chips. It replaces the Hub mode and Art cards: `heroPlacement()`
in `src/home-catalog.ts` keeps their saved placements out of the grid, the picker
and the built-in layout, and every save keeps them as they are, Reset included, so
a layout that lists them stays valid and a dismissed art stays dismissed.

`HubMode` (`src/hub-mode.tsx`) is the same adapter as the card's, so the switch
sends the same guarded `mode-set` command with the current revision and shows
Stale, Not observed, Read only, pending, Not applied, Result unknown, Check Inbox
and the mode exceptions with their device links as before; nothing is sent again.
`src/hub-mode-hero.tsx` draws it. The switch is one Tab stop: arrow keys, Home and
End move between segments and Enter or Space selects, so moving sends nothing. The
selected segment carries `data-glass-thumb`; the glass layer draws the thumb
there. Without the layer the segment has its own fill. On the layer every
segment's label takes the full text color, since the thumb marks the selection;
the label and word, the switch and the status line are veils; the chips' own fills
keep them readable, since every veil adds to each frame in software WebGL. The hero is inert while Home is
edited.

The chips, in order: lights on and plugs on from the observed device records the
shell holds (`src/home-hero.ts`; a stale copy, an unavailable device, unobserved
power or a plug reading older than its card's 15 seconds counts as unknown, never
as off), each linking to Devices; the art's forecast notice, which the art
module's `PresentedArtNotice` states in its widget's words for the artwork Home
presents and clears when it expires, linking to Automation; and, while the art
Gallery is served, **Open Gallery**, **Pin art** or **Unpin art**, and **Dismiss
art**. The art chips change only the saved art placement of the shown arrangement
through the revision-guarded save, as the Art card's controls did. Pin and Unpin
keep the saved flag; with the art as the backdrop it changes nothing drawn on
Home. Dismissed art leaves Home: the layer draws the Quiet glass wash and the hero
offers **Restore art**. Art chips send no art feedback.

The module-owned Art Gallery requests art for the visibly selected targets,
favorites and varies saved work, records explicit feedback, and pages through
the shared collection. Revisit reads existing browser art without a display
command. Provider allowance, job results and uncertain spending remain visible.
The browser uses a completely decoded rich still before changing the canvas;
failed/stale images remain labelled and controls lock without fresh authority.
If only display art was saved, the Gallery previews a frame from Pixoo or
Tidbyt and labels its source. The preview cannot supply Home, theme colors,
scheduled notices or a browser show. The Recent requests list explains
provider refusals and identifies locally rendered art.

While the art module runs, Home mounts the art module's `ArtBackdropSource` once
through the same module frontend scope. It decodes the presented artwork for
Home's backdrop and draws nothing itself; the shell reads it with
`useArtBackdrop` and reports what it drew with `useShowArtBackdrop`. A hidden
`data-art-backdrop` element states its status and identity for browser checks.

The versioned `home-layout` record lives in `modules/core.sqlite`, with IDs,
sizes, shapes and flags only. Reload, another browser and restart read the same state;
no layout is stored in localStorage. A concurrent change requires loading and
reviewing the current layout. An accepted reply is not a saved result: the page
waits for synced metadata and successful completion, and an uncertain save is
never repeated automatically. Existing light grouping/ungrouping and room Home
actions reconcile saved placement in their original core transaction.

Editing makes card controls inert. Moving, resizing, hiding, removing, Cancel
and Reset send no command; Done changes metadata only. Hidden module cards
unmount their scoped reads and subscriptions. Core-wide evidence remains synced,
so unresolved Inbox items and agent attention keep their ordinary cards visible
until cleared. There is no separate notices section. A source that disappears
stays unavailable; a retired widget definition is omitted with one report per
saved revision and no automatic repair write. Wispr appears as available only
when its existing browser exposure is enabled.

The reusable `HubModeCard` receives the synced choice, matching mode artwork,
three action callbacks and concise exception evidence from `HubMode`. Clicking
the selected mode explicitly reapplies it. Routine request text, device lists,
Latest request and a separate Reapply control are omitted. Related unhandled
mode issues appear as a corner **! Check Inbox** control, with the Hub surface
unchanged. Opening it expands and focuses a related Inbox entry without handling
it. Handling clears the indicator after shared removal; a later selection clears
it only after definitive success for the affected scope. Acceptance or a saved
choice alone cannot clear it, and historical Inbox entries remain until handled.
Stale copies retain known issues. Local refusals without an Inbox item stay
explicit. No adapter acquires another connection or changes backend ownership.
If recent operation projections retire, a retained device-mode issue stays
reviewable after reload. Its corner explanation and accessible feedback say
when the link to a Hub selection is unavailable. A known independent native
request is excluded while its evidence exists; absent evidence cannot prove
independence. Later target success must come from a successful Hub request sent
after that issue was created. This conservative fallback adds no history read
or persisted browser state.


`InboxCard` and `InboxItemCard` supply reusable presentation over `InboxPanel`'s
existing synced records and guarded actions. Concise device/action/result faces
expand for evidence, Send again and Dismiss. Native disclosure and warning
navigation send no command. Accepted handling waits for shared removal and a lost
reply stays uncertain without automatic retry. Read-only sessions inspect evidence
without write controls. Device holds, display dismissals and agent unread turns
retain their separate meanings. Reload, reconnect and restart never resend.

## Reusable Wemo card

Home in one column and existing Wemo device routes use the same `WemoCard`
presentation and `WemoDeviceCard` adapter; on Home's unit grid the adapter shows
the press panel instead. A large generic desk lamp and smaller Wemo plug remain
visible while Power and Auto-off tabs switch only the controls. Both panels stay
mounted and share their layout space, preserving drafts and card dimensions.
The selected On/Off button follows plug-reported power; desired state and command
acceptance do not select it. Unknown, stale, unavailable and held evidence remain
explicit. Read-only sessions can inspect both tabs without editing.

The adapter retains the existing tracked power/hold-release commands and uses
`PowerLimitPanel` with concise presentation. Saving is explicit; changing tabs
sends nothing. Weekly schedules stay in Automation. Routine power/reporting,
Smart plug, Armed and standing warning text are omitted from the control face.
Collapsed **Device evidence** retains observation age, desired versus observed
power, outcomes, run/deadline/attempt evidence and Hub/reachability limitations.
The illustration identifies a load; it does not establish visible lamp output.
General placement and plug-to-room assignments remain separate work.

## Reusable Music card

`MusicCard` supplies the glass presentation. `PlaybackCard` adapts the existing
playback observation, capabilities, authenticated artwork and retained command
attempt. `PlaybackWorkspace` composes it on Home, Audio and selected Rooms;
`#/music/<source>` deep links remain valid. Album stays below artist, with audio
output below transport. Output is **Not reported** because the playback contract
does not identify the presented speaker. Stale observations retain last-known
text with an exclamation header; unavailable observations clear metadata.
Unsupported controls stay disabled, including Sony resume from pause.

On Audio, **Show in rooms** saves explicit card placement in existing rooms.
It can place the same shared playback card in several rooms; this does not select
a speaker, change AirPlay output or create independent room playback. The core's
private `playback-layout` metadata survives browser and runtime restart. Current
lighting-layout room IDs remain authoritative, so deleted rooms render no card.
Read-only or stale copies and unresolved saves disable editing. After a failed
or uncertain save, refresh before editing again. Refresh reads
current records without replaying any save or playback command. General Home
layout editing and audio routing remain separate work.

## Music input measurement

Audio also has a separate **Music input measurement** card. It shows the core's
capture status, an input selector and explicit Start and Stop measuring controls.
Choose Music.app or the producer's configured microphone alias. Selecting an
input starts nothing. Opening Audio, another tab, reload and reconnect only read state.
The existing playback card and its transport controls are unchanged.

A configured microphone alias is not evidence of device presence or permission.

The raw meter uses current measurements for the selected input from the producer
endpoint and generation. Zero means measured silence; missing or expired data
shows **Input level unavailable**. Its visual scale ends at digital full scale,
while the RMS and peak numbers retain measured values above that scale.
Full-scale crossings report the fraction of samples at or above full scale.
These values do not establish speaker volume or physical timing.

A core sync request and its receipt bound the meter's clock estimate. Excessive
latency, a local clock jump or lost state freshness hides the measurement.
When a sync's round trip is too slow to qualify the clock, as on a loaded page
load, the card shows **Checking measurement timing again.** and reads again
after 0.25, 0.5, 1 and 2 seconds, stopping once one read qualifies (#1580).
Each recheck keeps the current state and controls in place and replaces them
only once its read completes; a recheck that gets no answer counts as one more
slow read. If all four fail, timing stays unavailable until **Refresh capture status**,
which performs one read to qualify it again and starts a new set of rechecks. It never
restarts capture or clears an uncertain command. Start and Stop retain separate
tracked attempts, so a permitted Stop remains available during an unresolved
Start. Read-only access, stale command records and unavailable producer state
disable actions. A stopped session does not invent a result for an older
uncertain Start; that Start remains locked until its tracked outcome resolves.

The microphone response section offers an explicit five-second quiet interval,
its digital baseline and a heuristic gate suggestion. Completing it leaves the
saved settings unchanged. Sensitivity, frequency emphasis, smoothing and the
gate remain a draft until **Apply response settings** succeeds. Another editor's
saved revision leaves the draft intact and requires **Keep my draft** or **Load
saved settings** before another Apply. Measurement, Cancel, Apply and Stop use
separate tracked attempts; an uncertain edit never disables an otherwise permitted Stop.

**Response preview** uses committed settings and the browser-safe Nanoleaf
response implementation, with one smoothing stage. **Input level** remains raw
linear RMS/peak. Gate-off and explicit manual thresholds are labeled uncalibrated;
a retained enabled gate is visibly inactive after its capture binding retires.
Reload reads saved settings and current qualification without restarting capture
or calibration. The browser accepts state 2.0, 2.1 and 2.2 explicitly and retains
no measurement history.

This card controls no lights. It cannot enable a missing Mac producer or grant macOS
permission. `MusicCaptureFeed` owns one state copy and one feature subscription
on the existing dashboard participant and closes them when Audio unmounts or
its connection ends.

The numeric-only source fixture in `tests/music-capture.browser.ts` exercises
the real disposable core and gateway. It runs through both the Music-card
browser entry and hosted smoke. Its screenshots are
source evidence; installation and physical acceptance remain separate.

## Music visualizer

Audio shows a **Music visualizer** (#1619) above the measurement card. It draws
the derived capture features that the measurement card reads: the applied
response values when the core has them, otherwise the measured level and bass,
mid and treble bands. It reads them through the same read-only capture scope as
the measurement card: `src/music-capture-scope.ts` keeps one scope per page
connection, which never runs more than one capture sync at a time, so a sync's
clock check is not slowed by a concurrent one. Moving between Audio, the full view and Home within the page
hands the synced scope to the next surface without a new sync. A scope the
connection has already closed is replaced, and a surface that mounts later
resyncs an unsynced view unless a sync or the feed's own clock recheck is in
flight. That recheck runs once per shared scope, so a visualizer-only page, such
as the full view or Home, recovers from a first sync that misses the clock bound
without a reload. It sends no command, starts no capture and controls no lights.
Effects draw on a canvas at the display's frame rate and ease toward the newest
feature window without replaying skipped ones. When measurement is off, idle,
starting, stale, stopping, uncertain or without fresh windows, or while the
clock is being checked again, the canvas shows a still resting scene and the
panel says why.

The first effects are **Spectrum bars** and **Bass pulse**. Each is one entry in
`visualizerEffects` (`src/music-visualizer-effects.ts`); a new effect is appended
there and needs no change to the others or to the engine in
`src/music-visualizer-model.ts`. The **Effect** choice is a per-viewer preference
in this browser's local storage (`bunny.music-visualizer.effect`), followed across
its tabs. It is not a shared setting and has no message format. Without storage,
the choice lasts for the page.

**Fill window** opens `#/audio/visualizer`, which covers the page chrome. Its
**Full screen** button uses the browser's Fullscreen API, which is how the Mac's
browser fills a 4K television. Its controls fade after three still seconds and
return on movement or a key. **Exit full view** or Escape returns to Audio. The
**Music visualizer** Home card is in the Audio category of Add card. It is not on
Home by default. It shows the chosen effect, why it rests when it does, and
**Open full view**.

`tests/music-visualizer.test.ts` drives both effects with a fake feature stream
through the real `CaptureProjection`. `tests/music-visualizer.browser.ts` runs from
the Music-card browser entry against the numeric producer fixture. It checks
the Audio panel at 1440, 390 and 320 px and the Home card at 1440 and 390 px.
Layout editing runs at 1440 px, and the full view at 1440 px and 3,840 × 2,160.
At 3,840 × 2,160 it records frame timings for the live effects beside a resting
and a blank-canvas baseline from the same run. These headless, software-rendered
timings do not qualify AC6 either way; whether the full-screen view drops frames
is judged at the owner's installed TV check. Set `VISUALIZER_EVIDENCE` to a private directory to keep its
screenshots and frame timings. This is source evidence; the owner's view of the
installed dashboard with Music playing remains separate.

## Music lighting

Below Music input measurement, the **Music lighting** card (#722) has one section
per light in the core's synced `music-lighting-state` records. See
[Music lighting sessions](../README.md#music-lighting-sessions). Each section
shows the session status, the saved preset in use and the last ending, in plain
words. The ending includes its reason, its restoration (restored, skipped, none
or uncertain) and any error code. Opening Audio, reload, reconnect and record
changes only read. Nothing restarts a session after any ending.

The card keeps three kinds of evidence apart:

- **Start/Stop request** is the operator command's outcome. Completion means the
  core saved the request, not that the light did anything.
- **Light work** is the light module's answer to the core's work command, found
  by the request ID the core derives. A written frame is still not physically
  observed.
- **Session status** comes from the light's own report through the core. Only
  **Active** means the light reported playing.

Choose a saved reactive preset from the private Nanoleaf library, read with the
Wall page's own follower. With no saved preset, the card links to the Music
effect preview and Start stays disabled. **Start Music lighting** sends one
tracked `music-lighting-control` start. It carries the record's revision, the
chosen preset and the current Music.app capture endpoint and generation. Start
needs active Music.app measurement, so a microphone session is never offered.
The light must be on and already in Free; whatever it shows can be the base
(#1614). A light outside Free is refused, never switched. From the Nanoleaf
module's `nanoleaf-wall` record, which the shell already syncs, each section
explains what an ending will and won't put back. Before Start it uses the last
read selection, unless the base was put back after that read. During a session
and after its ending it uses that session's base. Stop, an alert or lost Music
input puts back a scene saved on the light or a plain colour, and leaves
anything else on the last Music frame. The card names no scene. The card notes a saved mode other than
Free, and the light's refusal appears as the recorded ending. **Stop Music
lighting** stays available for starting, active, stopping and uncertain
sessions, independent of an unresolved Start. Start and Stop keep separate
tracked attempts per light, and every disabled control states its reason.

**Start saved show** plays the immutable version selected for one light.
Save a version on the Nanoleaf **Saved shows** page, then select it in Audio.
A decorative show begins at zero and uses its own clock. A measured excerpt
begins at the current position of the associated Mac Music library item and
follows observed pause and seek. The light refuses a start when the item or
position is unavailable, and ends a running excerpt when its playback context
changes or expires. **Stop Music lighting** uses the active generation. The
light must be on and in Free. Only a saved version can start playback.

A failed read or a lost connection keeps the last fresh records as **Last
known**, with controls disabled until a fresh read. A reconnect reads again on its
own and sends nothing, and so does a restarted copy; after a failed read,
**Refresh lighting status** reads again. A lost Start reply stays locked across reload and is never resent.
`MusicLightingFeed` owns the lighting copy and both catalog followers on the existing
participant, and closes them when Audio unmounts or the connection ends.

`tests/music-lighting.browser.ts` runs the real disposable core, gateway and
Nanoleaf module on simulated Lines and NL22 Light Panels controllers with the
numeric producer fixture. It covers the passive lifecycle, the stopped, source-lost,
refused-outside-Free and light-off endings, the ending explanations, stale reads,
a lost reply, read-only access and microphone exclusion. It also starts and stops
the NL22 from its own section while the Lines stay idle (#1272). The saved-show
case pins an earlier version, exercises refusal and Stop, and reloads without
starting the show again (#1911).
It runs in the Music-card browser entry and hosted smoke. This is source
evidence only; installed and physical acceptance belong to #725.

## Reusable Pixoo controls

Home, the Pixoo device page and Player mount the module's `PixooDisplay` through
`ModuleFrontend`. They share the shell's connection, authentication and retained
command attempts. The module owns media reads, playlist drafts and playback
controls; the shell owns the glass styles. Display/Content tabs retain artwork
and drafts, with keyboard navigation and reduced motion. The device and Player
pages retain advanced controls, and other module pages remain reachable.
All controls for one target share the shell's pending attempt, including a lost
HTTP reply without an operation record. Opening advanced controls or switching
pages preserves that lock; a completed older request cannot clear its identity.

See the [Pixoo frontend guide](../../../modules/pixoo/README.md#frontend) for
bounded animated previews, populated playlist creation, looping and explicit
restart. Source browser checks use synthetic media and simulated devices;
installation and physical-display evidence remain separate.

## Reusable lighting

Rooms also reads manually prepared private 3D models from the core. A room's
3D button opens local orbit/zoom and cutaway inspection. Fixture buttons select
the existing individual LightCard using current room membership, unique device
identity and exact owner; an unbound, missing or reassigned fixture stays visible
with its reason and cannot send a command. Stale layout/device copies retain
the ordinary lighting guards. Selection, camera changes and reconnect send no
light command. Reported power is shown schematically; neutral materials do not
mirror per-zone animations, scene colors or physical illumination. WebGL failure
retains the fixture list and existing controls.

For the whole-apartment view, see [Prepare and publish the private
apartment](../APARTMENT.md). It uses shared meter coordinates, placed
furnishings, prepared artwork and the same current room and light evidence.

### Prepare a private model

Under the runtime state directory, the core owns
`modules/core/room-models/catalog.json` and `<model-id>.json`. Keep the original
GLB and editing source in an unserved `source/` folder beside those files.
All real geometry, measurements, names and bindings stay outside Git, build
output, GitHub and CI. Use owner-private directories (0700) and single-link
regular files (0600), with no symlinks. Do not read the live core SQLite file
from another process. Create/assign a room using the existing Rooms interface
or its revision-guarded layout command.

The catalog is `room-model-catalog/1.0` with at most 32 distinct `{id, roomId}`
entries, one model per existing room ID. Prepared files use `room-model/1.0`
with the same `id` and `roomId`, `calibration` (`wallLengthMeters`, measured or
estimated `source`, and `otherDimensions: estimated`), `anchors` and `scene`.
Each anchor has a stable `id`, display `label`, meter `position: [x,y,z]`,
mesh `group`, and either both `deviceId`/`owner` or both `null` for unbound.
Aliases never rename routing IDs. A device may bind only once per model.

`scene` supplies positive meter `width`, `depth`, `height`, up to 64 materials
(`color: [r,g,b]` in 0–1 and `roughness` in 0–1), and up to 128 batches.
Each batch has `group`, material index, triangle index `count`, and base64
`vertices`/`indices`: little-endian interleaved Float32 position XYZ/normal XYZ
(24-byte stride), and Uint16 triangle indices. Use +Y up. Semantic wall groups
`wall-left`, `wall-right`, `wall-front`, `wall-back` support cutaway at X=0,
X=width, Z=0 and Z=depth. Fixture groups match their anchors. There are no
external URLs, scripts or textures. Prepared JSON is capped at 2 MiB and
100,000 triangles; each batch has at most 65,535 vertices. Invalid files leave
ordinary room controls available. The pure validator in `src/room-model.ts`
under the runtime owns the exact closed data contract.

Authenticated core content references are `room-model-catalog` and
`room-model-<id>`; they accept no query fields. Refresh 3D models rereads private
content explicitly, while device state follows the existing SDK connection.
The page never exposes a filesystem path. Installation and physical acceptance
use their separate existing procedures.

`LightCard` renders the same glass surface on Home, brand pages and Rooms.
It receives a resolved target, capabilities, artwork, options and an action
callback. Power, Color, Scenes and Timer tabs replace only the controls; the
artwork stays mounted. Arrow keys, Home and End select tabs, and reduced motion
removes the flip. On brand pages a drag handle and the Group with selector
perform the same layout edit; Home uses the fuse drag instead (see
[Fuse: grouping lights and plugs](#fuse-grouping-lights-and-plugs)). Each brand
has its own grouping scope; Home permits mixed brands and plugs.

`lighting.ts` resolves device, custom-group and current room membership and
prepares guarded actions only after every member passes freshness, ownership,
capability, hold and operation checks. `LightingWorkspace` owns composition and
binds each light to the existing retained-attempt hook. It never creates a
second participant or retries an uncertain action. Per-light outcomes remain
separate: a group is not an atomic device transaction. Advanced device and
module routes retain mode selection, hold recovery and wall editing.

The core owns `lighting-layout` and the tracked operator command
`lighting-layout-set`. Rooms, assignments, groups and Home selections live in
its private database, with revision-checked atomic replacement. The empty layout
uses automatic discovery; explicit Home selections can include room cards.
A room resolves its current assignments even after adding it to Home. Removing
its Home card preserves the room. Missing device references stay visible and
block group commands. A conflict requires reading the current layout before a
new explicit save; lost replies retain their request identity without replay.

Only declared module capabilities enable controls. The qualified LIFX model
supports color and temperature; temperature preserves saturation, so Use white
is a separate explicit color command. Scenes are
native IDs common to every member in its current mode; no sample mood is sent
to hardware. The Timer tab explains that off timers are unavailable. Nanoleaf
exports its read-only artwork component through the public frontend entry and
uses saved geometry. Other artwork and missing geometry use labelled placeholders.

### Beam patterns

Open **Patterns** on a qualified Beam card. Choose a brush and drag across
numbered zones, or set **From** and **To** and choose **Fill range**. **Flip
view** puts the first zone at the other end of the preview. Choose colors and
band width before selecting **Bands**, **Gradient** or **Repeat**. Paint over
the result or use **Undo** to go back.

Choose **Chase**, **Fade** or **Scroll** for the selected range. **Preview
motion** runs in this browser. **Save copy** stores a named design in the
core's private library of up to 24 designs, shared across dashboards. Reopen one to update it or
give it another name to keep both. Neither action changes the light.

**Apply** sends the painted colors once. **Play** starts motion at the
selected cycle length. Neither changes power. **Stop** leaves the last frame
in place. **Restore** can return to the state before the last Apply or Play
while the module still has a complete, matching snapshot. A manual color
or power change takes precedence. Brightness scales the design.

## Module interfaces

The existing Nanoleaf Wall page embeds **Music effect preview**, with an Audio
link when that running module declares its Wall page. It offers five built-in
effects, an unsaved palette/intensity draft and fixed example Lines/NL22
arrangements. Only **Preview** reads the owning module's bounded synthetic
content. Scrubbing stays local; edits, disconnect and unmount invalidate results.
Read-only users can inspect examples. Generated-input labels distinguish this
from live measurements and configured geometry. Reactive preset persistence,
live execution and physical timing remain separate work.

Nanoleaf's **Decorative shows** page prepares private cue plans from deterministic
starters. Audio links to it when the running module declares the page. Edits
remain in memory until **Save new version**, which uses the shared tracked
command attempt and an expected-version guard. Saved versions remain immutable.
The cue storyboard shows timing, palettes and effect names; it plays no music
and sends no light command. Replay and synchronization are unavailable. The
existing Nanoleaf browser journey covers the authoring flow, conflict and
authority refusals, reload without resend, unchanged simulated device state
and light/dark desktop/phone layout.

The authenticated module catalog and static browser build jointly select each
React page. A missing component, unavailable module or undeclared route opens
no fallback destination. Module-owned browser entries export `frontend` from
their package's explicit `./frontend` subpath; the existing esbuild step collects
them without importing Node registrations. The SDK's type-only
`@jimmie-potts/sdk/frontend` entry defines their component context.

`src/module-page.tsx` supplies the shell's UI, connection evidence, scoped
authenticated API and tracked operation records, and on the Home grid the card's
shape and size as `presentation`. `DashboardConnection.openModule`
creates an inert page scope; its first read, sync or command registers it with
the connection. Unmounting or ending the session aborts reads and closes active
and late sync copies. Each copy follows that module's declared owner on the
existing participant. Opening a page creates no second connection or command.

The companions page can explicitly register one speech output endpoint through
its scoped `api.speech` handle. Only a browser with current read and control
access receives this grant. The handle accepts output commands from the
companions owner and can send only endpoint controls and playback observations.
Navigation, lost control authority or disconnection closes it, even if its
registration finishes late. Reconnecting never restores speech availability.

`src/command-control.tsx` holds the existing command-attempt behavior shared by
device cards and module forms: explicit send, retained request identity,
accepted versus completed/uncertain status, and no resend after reload. Feature
forms use the context's `Command` component and still require current control
authority and operation evidence.

Pixoo's Library form uses that same command component for a bounded binary
upload. Choosing a file changes only the draft; Add media sends once, and the
catalog refreshes from the completed owner operation. Files remain in page
memory and are not restored or resent on reload. Read-only callers can browse
the catalog but have no upload controls.

Pixoo also contributes Playlists, Player, Monitor and Settings. Referenced
previews stay within the feature pages. Draft edits and page opens send no
command; explicit saves and controls use tracked outcomes. Monitor dismissal
is Pixoo-only, and session labels use the shared Sessions page. Settings exposes
the safe configuration for inspection and keeps file-based setup separate from
brightness and screen commands.

Tidbyt exports the same read-only glass card on Home, its device page and
`#/module/tidbyt/display`. Status shows the owner's cloud availability and last
known transmission, with stale evidence marked; Content explains automatic status
and optional now playing. Its labelled 64×32 illustration stays mounted across
tabs. No display control or exact/physical preview is implied. The adapter closes
active and late copies through the existing shell scope. A refused or failed
copy whose code may clear is read again with the shell's 1 s to 30 s backoff
instead of waiting for Retry records; a final refusal still waits (#1483).

Module pages that follow their own copy use the SDK's shared `followCopy` for
the same backoff (#1540): Tidbyt, the Pixoo catalog, Art records, the Reachy
card, the Nanoleaf wall catalog and the MicroDuck controls. A refused read
keeps each page's stale or unavailable state and its Retry control, if it has
one. A refusal that may clear is read again on its own; a final one waits.
Only reads repeat; no command is resent. The hibernated ONN and BB-8 pages are
unchanged.

Passive pages keep their script-free frame. A declared trusted editor uses an
application frame under the gateway's trusted asset policy. It is reviewed
same-origin application code, not an untrusted extension sandbox. User media
remains on the separate non-executable content route.

## Reachy

`#/module/companions/reachy` opens the optional fixed-text companion page.
Its reusable card also appears on Home when selected. Latest, Controls and Voice
keep the illustration mounted and preserve tab geometry. Evidence & tools holds
the detailed record and synthetic fixtures. The Voice face remains mounted when
hidden; removing the card or navigating away withdraws its connection-bound
endpoint. Fresh enablement is required and missed alerts never replay.
Reachy defaults to disabled. Enablement, category mute, social snooze and labelled
synthetic arrival/visit fixtures use the existing tracked command component.
Cards show source/session, real coding metadata or simulated scenario, evidence,
fixed text and the last decision reason. A published card is not proof it was
seen; restored cards are history. Core session attention remains available on Home.
Spoken alerts have a separate, default-off enable control for one connected tab.
The page explains manual availability and muting before calls/media. Stop and mute
cancel locally before waiting for the runtime. Qualification, current policy and
live state gate output; navigation, disconnect and restart require fresh enablement.
The page reports playback separately from its tracked operation, without claiming
an alert was heard. The [companions guide](../../../modules/companions/README.md#browser-speech)
owns the private qualification receipt and bounded voice checks.
Run `npm run test:companions:browser` after the root build for persisted controls,
priority and attribution, reconnect, keyboard and narrow-screen checks.

## Agent sessions

`src/connection.ts` holds the page's one remote participant, acting as the
browser's session (`bunny/parts/dashboard`) through
`@jimmie-potts/sdk/remote`. It syncs the core's `session` family and follows its
live changes:

- **Sync.** The first sync, and every sync after a lost stream, replaces the
  page's copy with the core's records at its revision. Except when the browser
  session has ended, a refused sync or a copy that stops because a later sync
  failed is tried again after 1 s, doubling to
  30 s; the page keeps showing the last records it had, marked stale.
- **No replay.** A lost stream reconnects in the SDK, and the copy syncs again.
  Occurrences the page missed, such as a turn's end, are not played back: the
  page shows the current records, which carry each finished turn's unread state.
- **A session that ended.** When the runtime refuses the browser's session, as
  after Disconnect in another tab, an eviction, its expiry or a runtime restart,
  the SDK client reports `remote.refused`. The page then stops, keeps its last
  records, says the session ended and offers **Sign in again**. An
  `unauthenticated` or `forbidden` sync answer ends the link too. It never signs in
  by itself.

`src/sessions.ts` derives names, chip priority and evidence from each session's
shared view (`@jimmie-potts/event-contracts/v2/session-view`, #1865). The copy
reads every record into that view once, and the rows, Habitat and the notice
override read only the view: they show the hub's status and apply only the
dashboard's acknowledgment and read policy. A status detail this version does
not know falls back to its class, so an unknown attention detail shows **Needs you**.
`AgentStatusCard` takes a derived row, live evidence, a clock and an optional
action slot; it acquires no connection and sends no command. `AgentStatusSummary`
can render independently. `AgentSessions` composes both with search, provider
filtering and the existing guarded label editor over the shell's one session copy.
Home supplies its widget frame; other containers can reuse the components without
starting another feed.

Card faces show the label (then title or native ID), project/client, state and
how long ago the hub last heard from the session (**Heard 3m ago**, or **3m ago**
on a closed Home tile, Hub #1947).
A native conversation's session (Hub #2054) also names its companion: a neutral
chip such as **Reachy**, read as "Companion: Reachy", leads the first line in
place of the client, which the expanded facts keep as **Client**. A session that
names several companions, such as a shared room, tags the first and counts the
others (**+2**, read as "and 2 more companions: Reachy, MicroDuck"). The tag
shortens to an ellipsis before the evidence age does, so the line stays one
line, and it is no taller than a line without a tag. An untitled session already
named by its persona shows no tag, so the name never appears twice. The expanded
facts add a **Companion** row (**Companions** for several), and the search
matches a companion's name or ID, so `bunny` finds B.U.N.N.Y. Sessions without
companions look as before.
The page computes that age against its own clock from the record's
`lastEvidenceAtMs`, which the core publishes to the minute, so a stuck
"working" session can be told apart from real work without another read or any
polling. Approval, input and question attention add amber highlighting and
text. Home and Habitat say **Check approval** when local Codex reports
only unidentified approvals and the hub marks attention unconfirmed. An
automatic review can produce the same hook. The card keeps its priority
and still counts under **Needs you**. An identified approval on that turn
restores **Waiting for approval** until that request ends.

Native card disclosure repeats the evidence age, attention lines, retained notices and their acknowledgments,
source/session/work/read/parent/child evidence, any companions and optional label editing.
Collapse and filtering retain drafts; replacing a generation retires them.
Read-only callers see the same evidence without label controls. A card is
uncertain only when the hub's status is unknown, its working status has
unconfirmed work (**Unconfirmed**, in the working chip's color), which a core
restart or lost or ambiguous activity evidence on running work leaves, or the
copy is not synced (**Stale**). Silence never makes
a session uncertain; its evidence age shows it instead. Uncertain cards retain their last-known state in the
expanded evidence and contribute no current Working count. Needs you and Unread
counts describe retained evidence across the full copy, independent of filters.
No separate attention box is placed on Home. Inspecting a card never clears a notice.

A finished turn shows **Finished · unread** until its record carries positive
read evidence, any consumer's acknowledgment, or a later known turn. Ending the
session removes the row. Missing read evidence or an unknown turn never counts
as read. The page never clears a finished turn itself or on a timer, and has no
row acknowledge button (owner decision, 2026-10-08). Clearing a notice on every
device is the confirmed **Clear this notice on every device** override in Connections' **Operator
tools** section (#1009). Select a session and confirm its current notice. Control authority, a
synced copy and a session the dashboard does not mark uncertain are required, with no freshness
term, so a finished session stays clearable however long it is silent; a changed notice or
revision is refused. Requested
state, the accepted or uncertain reply, operation completion and the synced consumer acknowledgments
remain separate. The result comes from those records, never an accepted reply alone. The override
acknowledges all configured consumers atomically, preserves consumer self-acknowledgment, and proves
no provider readership or physical-device result. Lost replies, reload and reconnect never resend
it.

## Sign-in

Sign-in, launch exchange, logout, authority reads and Places reads each carry a
fresh W3C `traceparent` from the SDK's browser-safe trace helper. The gateway
continues it only after authentication, ownership and input checks. Missing or
invalid context starts a root; context never grants authority. The five calls
have bounded server spans, with no cookie, launch code or request body recorded.

The gateway serves the page at `/` without a session, and every route after
that needs one. A browser session is an `HttpOnly`, `SameSite=Strict` cookie that
all tabs of the origin share, so the page never holds a token. On load the page
asks whether the browser already holds a live session
(`GET /api/v2/authority?scope=read`), so a reload or a second tab opens no new
one. Without one it asks for a browser session from trusted loopback or the authenticated home-Wi-Fi entry
(`POST /api/v2/browser/session`) when the runtime's edge section sets
`browserAccess` to `trusted-loopback` or the request uses the authenticated Wi-Fi entry, and otherwise shows the launcher's page.
The launcher opens the page with `#launch=<code>`, which the page removes from
the address and exchanges once (`POST /api/v2/browser/launch`). Every change
the page makes carries `bunny-request: 1` and its own `Origin`.

**Disconnect** ends the browser's session (`POST /api/v2/browser/logout`), in
every tab of the origin; the page then offers **Sign in**. If both tabs sign in
again, they reuse the same live session, so a later Disconnect still ends both.
When the gateway creates a replacement session, it ends the old cookie's session
and streams first. The old dashboard
logged a page's own session out as it unloaded; with one shared session the
runtime copy does not, since that would sign out every other tab.

A link on another local app's page with the same host name, such as the wall's
B.U.N.N.Y. link, opens the page signed in. Another site's page, a frame and a
fetch from another local app are refused, and the page's opener policy keeps a
page that opened it from driving it again (Hub #561).

## Session labels

Each current session row offers **Edit label**, **Save label**, **Clear label**
and **Cancel**. The editor starts with the explicit label; a provider title is
only the displayed fallback. Save and clear use the authenticated generic
command route with a fresh request ID and the synced session revision. Clear
restores the provider title or native session ID and acknowledges no notice.

Requested, accepted and confirmed by the synced record are distinct. Stale
copies disable writes; a conflict keeps the draft for another explicit attempt.
The page never retries or resends a write after a lost reply, reconnect or reload.
A replaced session generation retires the old editor. Labels survive runtime
restart through the existing core owner storage.

## Places

The Places navigation inside Settings reads `docs/skins/places.json`. Public places link to the
published guide. On the installed runtime, which serves B.U.N.N.Y.'s own place
port, a Local place links to the runtime's place link for it
(`GET /api/v2/links`) or else to the manifest's address. Anywhere else, such as
a disposable verification run, the page is a preview (Hub #495): a Local place
appears only where the runtime's links name it, so a preview never leads to an
installed service.

## Visual foundation

The [application UI style guide](../../../docs/application-ui-style-guide.md)
records the shared semantic roles and fixed state meanings. The runtime's
[`Quiet glass skin`](src/skins/quiet-glass.css) supplies the accepted light/dark
shell values over its retained Neon base. Layout CSS reads role and private
token names. The session dot and chip keep fixed-meaning attention colors;
colored chips have a contrasting surface while neutral Idle uses the ordinary
inset surface. Device artwork keeps its own material and status meanings.
Control faces retain their card-flip motion without fading text below contrast;
reduced-motion appearance removes the animation.

**Artwork colors** in Settings follows the palette of a ready, visibly decoded
artwork. The shell maps bounded hex colors to decorative surfaces, borders,
action/link colors and two static background washes. Fixed text, focus,
attention, warning, error, pending and device colors do not change. Loading,
stale, hidden or unavailable art retains the last valid theme; it supplies no
new palette. No generated CSS, script, texture URL or extra image is accepted.

The artwork supplies only a hue and how strong the tint is. Each decorative
role keeps a fixed lightness step close to Quiet glass in light and dark
appearance, so the page background, inset, panel and raised surfaces stay
apart for every palette (Hub #1920). The tint comes from the first palette
color that has a hue and does not read as black; the next one tints the second
wash. A near-black color with a hue comes after every lighter one: it tints
the interface only when no lighter color has a hue, and it can tint the second
wash when one lighter color has a hue.
A palette with no hue (black, white, grey and a few near-grey shades) gives
neutral surfaces on the same steps. Card and control edges keep the 3:1
contrast against their panel that every art theme has had, so they are
stronger than the default skin's edges.

**Lock current colors** freezes the current palette, including a default with
no palette. **Restore default** keeps Quiet glass until **Follow artwork** is
selected again. These explicit preferences use the versioned browser-origin
key `bunny.art-theme.v1`, containing only the mode and an optional locked
palette. They survive reload and runtime restart and synchronize across tabs
of that origin. They do not change Home layout, catalog preferences or device
state. Invalid stored data preserves a valid current/default theme and shows
a notice; failed storage writes apply only for the current page and say that
the preference was not saved. Theme changes make no model or device request.

`card-chrome.css` applies the shared frame spacing, compact titles, tab track and
selection, actionable corner targets and footer links after the shell styles
(#1217). Its private `--card-*` values live in the Quiet glass skin. Cards retain
their module-owned artwork, content dimensions and state semantics; agent tiles
keep their separate attention surface. The shared rules apply on Home and feature
pages without changing saved placement or acquiring another source. Music and
Wemo fill their selected Home slot while keeping their feature-page width limits.
Music omits the neutral initial command placeholder; its existing live feedback
region still shows command progress, errors and results.

### Glass layer

Home draws on a glass layer (#1929, the Clear reference in
`docs/design-references/home-clear/`): WebGL 2 under the page draws the
presented artwork unblurred, continuing behind the frosted rail, and flat,
transparent glass under every Home card, with a thin bevel, a soft shadow, a rim
and a lip of light past the far edge. Neighboring panels lean together. Card
contents are unchanged.

The layer draws two canvases with one program (#2023):

- `.glass-backdrop` is fixed to the window and as tall as the largest viewport
  (`100lvh`), so a phone's toolbar that shows or hides neither stretches it nor
  rescales the artwork. It draws the artwork or the wash, the veil over it and the
  veils of fixed or sticky elements (the rail and the phone bar).
- `.glass-layer` is a transparent canvas that scrolls with the page. It covers the
  window and 200 px above and below, so the browser moves the glass with the cards
  instead of a frame later. It draws the panels, their shadow, lip and light, the
  thumb, the page's veils and the light under the rail and phone bar, veiled as
  they are. Wherever it changes nothing it is transparent, and
  elsewhere it takes the least alpha that composites to the single picture. It is
  placed again when less than 150 px of its margin is left above or below the
  window, or when it would lengthen the page, and centred again whenever it is
  redrawn anyway, so a scroll of up to 150 px between two frames stays covered.
  Its width is its containing block's in CSS. Its `data-glass-drawn` boxes are in
  its own coordinates.

While the glass is drawn the page does not bounce past either end
(`overscroll-behavior-y: none` on the root), and the veil's depth and the wash keep
to the page's own scroll range, so the backdrop does not move or change at the top
or bottom of the page (#2023).

Without an artwork, a scroll redraws the backdrop's wash, and the glass only when
its canvas is placed again (about every 50 px). With an artwork the glass is
redrawn while the page scrolls, because it shows the artwork, which stays with
the window; so it is while a lamp within 800 px of the rail or the phone bar is
lit, since the glass draws that lamp's light under them, veiled as they veil the
backdrop. The backdrop never redraws for a light.

`GlassLayer` (`src/glass-layer.tsx`) is reusable. A page sets `data-glass` on its
root to the state the layer reports through `onState` and renders the layer inside
that root. Its options:

- `backdrop`: the picture behind the page (`bitmap`, `width`, `height`, `id`), or
  null for the Quiet glass wash. The caller keeps the bitmap open while it is the
  current value; `onBackdrop` reports the id actually drawn, or null.
- `fuse`: join neighboring panels with a smooth minimum (Home); without it they
  stay apart.

A switch's selected segment marked `data-glass-thumb` (Home's hero, #1930) is drawn
as a glass capsule. It is not a panel: two capsules follow the segment along the
switch at the reference's 30% and 12% per frame, converted to per-second rates in
`src/glass-thumb.ts`, and the shader joins them with a smooth minimum (`k = 16`),
so the thumb stretches while it travels. It travels only when another segment is
marked (the attribute's value names the segment); a resting thumb whose segment
moves, by a scroll, a resize or a repack, moves with it in the same frame. Reduced
motion moves it at once. The
canvas's `data-glass-capsules` holds the capsules last drawn.

The scene (`src/glass-scene.ts`) is read from the page once per frame:
`data-glass-panel="<id>"` marks an element whose box is a panel, with its corner
radius from `--glass-radius`, and `data-glass-veil` marks text on the backdrop
(the heading, the live notice, status lines, Edit Home's empty cells and the
footer). Its veil fades out within 16px of the box; `data-glass-veil="edge"` stops
at the box, for the frosted rail and phone bar. A veil that is hidden, such as the
closed phone drawer, or outside the window draws nothing. Every text that can sit
on the backdrop needs a veil or a fill of its own. Later stories add optional
panel fields parsed from more attributes, one texel each in the renderer's panel
table (`src/glass-renderer.ts`) and a term in the shader (`src/glass-shader.ts`).
The layer draws only while something changes or settles that can be seen: a box
moved or resized within the window and the reach of its shadow (a page that grows
below the window draws nothing, #1950)
(including by something added or resized above the page), a scroll, a window
resize, a mark or skin change, a new backdrop, a thumb still travelling, a panel
that is animating or settling, or the 700 ms first appearance. A panel element
with a running animation is read every frame while it runs. At rest it draws
nothing. After a window resize it waits until two reads of the boxes
agree, so it draws once, after the page has repacked. It caps the pixel ratio at
2; where the browser renders WebGL in software (SwiftShader and similar, marked
`data-glass-software` on the glass canvas), each canvas draws at most 250,000 pixels and the
browser scales them up, and the first appearance is one settled frame, because
the page's main thread waits for every software frame (#1965). It takes no pointer input, sends nothing, and loses its context when
the page is left.

The Devices directory, the Companions overview and the Pixoo and Tidbyt pages
(#1950) draw on the same layer through `useGlassPage` (`src/glass-page.tsx`),
which mounts it on the page's `main` while one of them is open: the Quiet glass
wash with no `backdrop` and no `fuse`, and without the first appearance, so a
page change costs one frame. Each directory or overview card is
wrapped in a `data-glass-panel` element, a display's device card and a
display's module page are one panel each, and the heading, section headings,
notices, the breadcrumb and the view pages under the tabs carry veils. The
Devices popout keeps its own fill over the layer.

`glass.css` keys everything on `data-glass="webgl"`: the outermost card surface
in each panel turns transparent (a surface with a state meaning, such as an
Inbox that needs attention, keeps its fill), the shell's background steps aside
and the rail and phone bar are frosted. In the initial `quiet` state, without
WebGL 2 or after a lost context, the page keeps its Quiet glass panels; the
canvas's `data-glass-fallback` says why (`no-webgl2`, `program` or `lost`).

Colors come from the skin: `--glass-veil` and `--glass-veil-deep` (over the
artwork, deeper as the page scrolls in dark appearance), `--glass-tone`,
`--glass-rim`, `--glass-shadow`, `--glass-edge`, `--glass-rail`, the hero's
`--glass-chip`, `--glass-chip-edge`, `--glass-track` and `--glass-halo`, and the wash's
`--bg`, `--shell-wash-start` and `--shell-wash-end`. A color's alpha is the amount
the shader uses. An automatic veil inside panels and under veil marks mixes in
just enough of the veil color to keep `--glass-ink` (the faintest text,
`--muted-dense`) at 5:1. Home's backdrop is the art module's `useArtBackdrop`
image (#1928); any state without an image, and dismissed art, draws the wash, and the rendition the
layer has drawn, or null, goes back through `useShowArtBackdrop`.

### Lit room

Lights and plugs that current records observe on light the room (#1931). A panel
marks one element as its lamp with `data-glass-lamp="<level>"` (0 to 1),
`data-glass-lamp-color="r g b"` (sRGB, 0 to 1) and, while the pointer holds it
down, `data-glass-pressed`; the lamp's center is where the light comes from. A
LIFX light's color is its observed `lifx-light` reading (`src/glass-light.ts`
converts hue, saturation and kelvin); a light whose module reports no color, and
a plug, use the skin's warm white `--glass-lamp`. Requested, stale and unknown
state draw no light. The renderer packs the light's linear color and eased level
and the lamp's position and eased press into two more texel columns; the shader
lights the panel's glass up to half its color, brightest near the lamp, spills
light on the backdrop that thins with the square of the distance and halves
behind another panel, and lights bevels that face the lamp. Its light loops visit
only the lit panels' rows (`uLightIndex`, at most `MAX_LIGHTS`, 16), the backdrop
takes light only where it shows, and a panel in the way is estimated from the
field and gradient the bevel already works out, so a lit room costs about what an
unlit one does in software WebGL (#1966 review). A pressed panel
brightens, widens its bevel and spills white light. Level and press ease on a
time base (16% and 24% of the gap per frame at 60 fps); the layer draws while
they ease, also past a frame that repeats the last timestamp, and nothing after. With every light off no light term runs. The
canvas's `data-glass-lights` lists what it last drew, as
`id:r,g,b,level,press,x,y`, for checks.

### Ring dial and press panel

A light, room or group card with lights in Small square (`src/light-dial.tsx`)
is a ring that shows the observed brightness, with the name, a state line and,
for a light that follows the hub mode, its mode line. Drag the ring up or down to
dim and press it to switch, by mouse, pen or touch; a drag on the ring does not
scroll the page. For the keyboard the ring is a slider (arrows, Page Up and Down,
Home, End; one request when the key is released) and its center a switch (Enter
or Space). It sends the card's existing guarded power and brightness commands. The
ring and the glow follow observed state. A LIFX bulb reports on its next read, so
the latest power or brightness request, when it succeeded after the bulb's last
report, shows in the state line ("Requested off · observed on") and, for
brightness, as a faint inner arc (`src/requested.ts`; a write of another kind
never revives an old power request). The switch shows that newest power and a
press switches away from it. A drag or key starts from the newest brightness, an
off light's stored one included, and a value that ends where it started is not
sent. While a request from the card is in progress or unresolved (sent, accepted,
awaiting its reply, uncertain or conflicting) the card carries
`data-command-busy`, for checks. The options menu sits bottom right; the top left holds the unfold arrow
(#1932) and the top right stays clear for the drag handle (#1933). On Home a
stale lighting layout's notice sits inside the card, one line under the state
with the full text in its title, rather than above the card.

A Wemo plug in one unit (`src/plug-panel.tsx`) is one toggle button with its
icon, name and observed state. A Wemo plug reports on its next poll, so its latest
power request, when it succeeded after its last report, shows as "Requested on ·
observed off" (a latest request that failed or is in flight does not),
and the pressed state follows it; pressing sends the existing power command for
the opposite of that newest power. It is disabled while the power is unknown or
a guard blocks it (stale, unavailable, held, read-only, a command in flight), a
result that needs attention shows under it, and **Open** leads to its page with
the full card. Its top right stays clear for the drag handle. Both work in Quiet
glass with their state in plain CSS.

### Unfold and liquid glass

On Home's grid a light, room or group dial in Small square has an arrow at its
top left (`src/home-unfold.ts`, `src/light-card.tsx`). It opens the card in place
to Large square, packed with the same first-fit packing: the dial with its name,
state, a link to its page (a light's component page, Rooms for a room, a group's
brand page) and its options, over the two-row card's tabbed controls (power and
brightness with the saved mode, color, scenes, timer). Focus moves to the first
tab; the arrow or Escape closes it and focus returns to the arrow. One card is
open at a time. The open card lives only in Home's memory: it is never saved,
sends nothing, and a reload, Edit Home, a narrow screen or the Phone arrangement
show none open. The cards whose boxes change ease from where they were (FLIP,
720 ms, `linear(0, .3 7%, .68 18%, .96 31%, 1.05 43%, 1.02 57%, .994 74%, 1)`);
with reduced motion they move at once.

While a panel animates (the unfold's eased move), the glass layer turns a panel
liquid by how fast its box changes (`src/glass-liquid.ts`); a box that jumps at
once draws one frame as before: `wob` from 0 to 1, full at 540 px/s (the reference's 9
per frame), rising half the gap per frame at 60 fps and settling by
`exp(-3.4 s)`, on a time base. Boxes are measured from the layer's root, so a
scroll or a notice above the page stirs nothing; a window resize rebases them,
and reduced motion keeps every panel still. The renderer packs `wob` beside the
corner radius; the shader rounds corners toward a capsule by up to 60%, moves
the edge by noise up to 17 px (computed only within 80 px of an edge, so a
pixel far from every edge costs nothing more) and widens the join to 2.3 times.
A frame with a repeated timestamp keeps the state and measures the move on the
next one. The canvas's
`data-glass-liquid` lists the liquid panels it last drew, as `id:wob`, for
checks.

### Fuse: grouping lights and plugs

On Home a light, plug or group panel has a drag handle at its top right
(`src/fuse.tsx`, #1933). It starts a pointer drag by mouse, pen or touch and
does not scroll the page or dim. The Home card follows the pointer by a
transform; the glass layer reads the moved box, so the smooth-minimum join fuses
it with the panels it nears. The card is marked `data-glass-dragged` while it
follows the pointer and eases home, and the layer's `panelAnimating()` counts it
as animating, so it turns liquid (#1932); the re-layout after a drop that groups
is a jump of one frame. While a card is dragged no card unfolds, and the unfold's
FLIP leaves the dragged card alone; an unfolded card shows no handle. The light, plug or group card under the pointer is
the target: it is marked `data-fuse-target` (an outline in Quiet glass) and
`data-glass-target`, which the layer lights up like a pressed panel, easing in
and out over 160 ms on a time base (`easeTarget`; the canvas's
`data-glass-target` reads `id:glow`). Rooms and other cards are never targets.
A drop on the target groups the two with `groupCards` and saves the lighting
layout through `lighting-layout-set`; a drop anywhere else, Escape or a
cancelled pointer eases the card back over 340 ms and saves nothing, and so do
a lost pointer capture and grouping becoming unavailable mid-drag. Near the
window's top or bottom edge a drag scrolls the page, so a card below the fold
can be reached by touch. The speed grows to 840 CSS pixels a second at the
edge, also for a mouse dragged outside the window, and is per millisecond,
not per frame (`src/edge-scroll.ts`, #2017), so a slow frame rate scrolls as
far in the same time. A frame counts for at most 250 ms, so a stalled page
does not jump. The scroll goes on while the pointer is in the zone, held still
included, and stops when it leaves the zone or the drag ends. A card that
leaves the page mid-drag, such as one another session hides, ends its drag.
A refused
or failed save changes nothing and Home's line says "Not grouped" with the
reason; every lighting save state on Home that needs attention (in flight, refused,
expired, failed, uncertain or conflicting, the settled and locked ones with
Refresh records) and every refusal a Home light card reports shows on that one
line, never above a card. `src/home-line.ts` decides it: the newer of a card's
note and the latest save's state, both stamped from one counter, except that
a save left uncertain or conflicting always shows. A grouping keeps every
other light card shown on Home, rooms included, in the lighting Home
selection. The keyboard path is "Group with" in a card's options, which offers
every other light, group and plug on Home. Light and plug cards have the handle
and "Group with" in every shape, their full cards on a phone included. Read-only sessions, stale records,
an unresolved save and Edit Home show no handle.

A Home group may hold Wemo plugs (`lighting-layout/2.1`: the group's `devices`
keeps every member and `plugs` names the plug members and their owner). The
core folds the members' Home cards into one Wide group card at the first
member's place and gives each member its own Small square back on Ungroup. A
group in the Wide shape, and a group that holds a plug in every shape, is the
group panel (`src/group-panel.tsx`): its name and member count, All on or All
off, Ungroup and one switch per member, which shows that member's power as the
ring dial does (a request that succeeded after its last report shows beside the
observed power). Every
switch and All on or All off sends each member its own existing power command
under that member's own guards (`memberPower` in `src/lighting.ts`: a light
through `prepareLighting`, a plug through the Wemo card's guards); there is no
group command, and a plug never receives a lighting command. A member a guard
blocks is not sent and says why while the others switch, and each member whose
last command was refused, not sent, unanswered or uncertain is named under the
switches.

## A card that fails

An error thrown while a part of the page renders, or from one of its effects,
stays in that part (#2139). These parts have their own boundary:

- each Home card, including the work that picks its content and its compact
  face's state;
- each device card on a component page, including the work that picks its card;
- a module page on its route;
- the Settings, Companions, Habitat, Timeline, Automation and Connections pages
  and the device directory (the Devices page);
- the rail's conversations and the art module's Home backdrop source.

A failed card or page keeps its place and shows its name, "*Name* failed to
show. Retry draws it again and sends nothing." and one **Retry**; a failed page
keeps its heading, and the rail and navigation keep working. The device
directory, mounted on every route, shows its failure on the Devices page and
draws nothing elsewhere; the backdrop source, which draws nothing, shows nothing.
The rail's failed conversations are one rail button, "Retry Conversations", with
the sentence as its title: the expanded rail and the phone drawer show
"Conversations failed" over it, and the collapsed rail shows only its icon, so
the rail never grows past the viewport or pushes Settings out of view.
A changed identity, such as another module page, starts the boundary again.

Not contained, so these still unmount the whole page:

- a fault in the shell itself: the rail's navigation, pins, menus and foot, the
  phone bar, the jump palette, the breadcrumb, Home's layout, hero and edit
  controls, a component or module page's heading, tabs and notices, the not-found and
  loading pages, and the lighting and playback workspaces;
- an error thrown from an effect's cleanup as its part leaves the page, for
  example a Home card's cleanup when the owner leaves Home: React passes it to
  the nearest boundary that stays mounted, and the part's own boundary leaves
  with it (#2160).

Errors in event handlers and async work never reach a boundary and, as before,
leave the page mounted.

Each failure forms one `dashboard.card.failed` record through the SDK's
`recordLog`, at ERROR, with `bunny.card` (the part's identity), `bunny.code`
`internal` and `error.type`; never the message. The record is formed in the page
and delivered nowhere yet: the page has no diagnostic route to the runtime, so it
stays in a bounded in-page log of 64 records and is lost with the page. Its
delivery through a browser relay, with the event and `bunny.card` registered in
the diagnostic catalog as the contract requires before a record is exported, is
a follow-up (#2159). The page also
passes the error to the browser's `reportError`, so an owner's browser shows it
only on its console; a browser without `reportError` is not told, and the failed
part and its record stay as they are.

A failed part carries `data-card-failed`, `data-error-type` and
`data-fault-count`. The journey harness's `feed()` and `copiesSynced()` fail on a
failed part a journey did not expect, and from a page's first such check the
harness records each failure as it happens: the world's `close()` fails the run
on one that no check reported (`tests/card-watch.ts`): it writes "a card failed:
*card* (*type*)" and the process exits 1. A page that never makes such a check is
not watched, so a part that fails there does not fail the run. A journey that
fails parts on purpose names them with `expectCardFaults(page, cards)`.
`tests/card-errors.browser.ts` throws from chosen parts in a test build
(`tests/card-faults.ts`) and reads the page's records there.

## Build and checks

`npm run build` builds the page with `apps/runtime/dashboard/build.mjs` into
the runtime's `dist/dashboard/`, after the SDK and the event contracts. The
source follows the runtime's [strict profile](../../../docs/development.md#strict-profile-for-new-code),
tests included; `src/` type-checks for the browser and `tests/` for Node, which
runs the tests' TypeScript as it is. See
[Runtime dashboard checks](../../../docs/development.md#runtime-dashboard-checks).

The focused label/reload journey runs with
`node apps/runtime/dashboard/tests/session-label.browser.ts` after a build.
It shares its label assertions with the full `browser.ts` suite and checks
conflict drafts, explicit retry, Clear and keyboard focus.

The focused artwork journey runs with
`node apps/runtime/dashboard/tests/playback-artwork.browser.ts` after a build.
It uses the real playback owner and decoder with synthetic speakers and PNG
bytes. Its pixel oracle and acquisition/command counters check the shared Home
and Audio card; synthetic browser evidence is separate from the installed
runtime identity and served browser build. The runtime and Playback run on a
clock the journey moves one speaker poll at a time (`worldClock` in
`tests/world-clock.ts`, Hub #1708), so no step waits for the real poll or
freshness timers. The page's clock starts at the world's time and moves with
each advance, but keeps running at real pace between advances, so the page's
own liveness, reconnect and retry timers still run. The art show journey uses
the same clock for the show's lead.

## Devices, music and operations

Roborock Home/device and module pages share the module's read-only quiet card
(#390). Status, Last run and Care keep the illustration and dimensions stable.
The existing Home editor places it at small or wider sizes without changing
saved source IDs. Its History link and the status page's Evidence disclosure
retain full run/sample observations. Unconfigured/refused sources stay visibly
unavailable. State/battery and care have separate evidence ages; the display
clock reads nothing. There are no vacuum controls or inferred replacement dates.

The Volcano's Home and device placements share the module's reusable card (#616).
Now, Timeline, Sessions, Totals and Gaps keep the illustration and dimensions stable,
and switching them reads and sends nothing. Its only command is the session threshold,
which never reaches the device. See the
[module guide](../../../modules/volcano/README.md#the-card).

The authenticated module catalog names every device owner. `runtime-feeds.ts`
keeps one SDK copy per owner, alongside core operations and playback, using the
existing participant. Desired state, device observation, queued kinds, last
transmission and held state stay separate. A failed owner remains visible as
unavailable; a lost stream keeps records stale until their own snapshot returns.

Home, Audio and assigned Rooms share optional playback artwork above the track,
artist and album. Music deep links use the same card.
The current synced SDK owner must map to one running catalog module that serves
playback. A native same-origin image uses the existing browser session and an
opaque generation/revision reference; it reads no receiver URL or inline image
payload. A new owner, a new generation or a record that stops admitting
artwork retires the image subtree and its callbacks. The owner's content route
serves only the record's current revision, so each revision requests the image
again. Within one owner generation the loaded picture stays visible while that
request loads hidden (#1569). Only the current request's load replaces the
picture, and an error shows the placeholder. Loading or refusal leaves text,
supported controls and operation evidence usable; image events send no command
or retry. Decorative artwork has empty alternative text and adds no keyboard stop.

Home keeps the existing mode/power quick controls; the device route exposes
brightness, scenes, zones, media and manual moments only where declared. Each
explicit general command includes the current configuration revision and generation.
Playback uses its current revision. Nanoleaf content requires Free and Pixoo
content requires Media; selecting content never changes mode. Nanoleaf Lines
advertises bounded moments over supported Work rendering or a restorable named
Free scene; other devices keep their declared capability limits. The module's
existing single writer owns moment playback and safe restoration.

Automation (`#/automation`) manages fresh event rules, the Work interrupt set,
quiet hours and budgets, and shows the log beside current tracked outcomes.
Creating a rule leaves it disabled until an explicit enable action. Reads on
entry or refresh send no device command; edits require control scope and never
retry after a lost reply. Rules run in the core even when the page is closed.

The existing authenticated action route sends each attempt once. The card shows
requested, then accepted, then the operation record's completion and effect
evidence. A local refusal means nothing was sent; a core refusal means the
request was refused without changing state. Transmitted success is not physical
observation. Failed, uncertain and conflicting results remain visible.

Uncertain attempts lock ordinary controls across navigation and reload. Session
storage keeps only attempt identifiers, not payloads or credentials. **Refresh
current state** resyncs records and sends no command. Definitive operation
evidence can release the lock. A held Nanoleaf device keeps its held warning and
offers its existing explicit guarded mode command to release the hold. Nothing
automatically retries or replays. Read-only sessions have no write controls.

## Module pages, build and disposable preview

Navigation takes only exact same-origin page paths from module declarations.
React pages use the shared shell context. Passive HTML uses a sandboxed frame
with scripts and forms forbidden. Trusted editor frames run reviewed, declared
application scripts under their separate content policy; they are trusted
same-origin code. The shell itself cannot be framed. Unknown pages show not
found. No private file or installed-service fallback is used.

Connections, reached through Settings or its retained bookmark, reads `/api/v2/build`: the serving process's frozen package version,
source revision, build time and dirty flag, with unavailable identity shown as
unknown. The build step creates that identity, not a Git command per request.
Its Diagnostics card (Hub #813) shows **Open Grafana · Local** when the runtime's
links name `grafana`, as the configuration file's `edge.placeLinks.grafana`
does for the [Mac-local diagnostics stack](../../../docs/bunny-container.md#diagnostics-stack);
without that link the card says no viewer is configured. The dashboard builds
no log table, trace view or query of its own: the link is the whole viewer
integration, and it is Mac-local, never routed through the remote dashboard.

Use the existing disposable adapter after a build:

```bash
npm run -s verify:runtime -- start --scenario dashboard-controls
# Open the run's own origin at /, then pendant-1, Sign preview and Connections.
npm run -s verify:runtime -- capture <run-id> scenario-dashboard-controls
npm run -s verify:runtime -- stop <run-id>
```

The run uses simulated LIFX bulbs and a synthetic sign. The adapter's existing
health screenshots remain health evidence; the focused browser journey provides
UI evidence. Run that journey with
`node apps/runtime/dashboard/tests/controls.browser.ts` after a build. It checks
accepted/completed timing, an uncertain lock after reload and explicit refresh,
no replay, declared-page navigation and keyboard operation.
Installation and physical acceptance remain separate.

## Inbox and timeline

Home syncs the core's shared inbox and shows failed, uncertain and conflicting
operations. A result whose only possible handling is Dismiss never reaches it
(#1657). Examples are a display refusing a scheduled art moment, a light
refusing core-dispatched Music lighting work, an unconfirmed companion speech
line and a mode change refused for a stale revision. Each stays in **Timeline**
history with its code and detail. **Send again** explicitly sends saved operation data as a fresh
tracked command and handles the old item; **Dismiss** only handles the item.
Both use its current revision. Stale copies disable actions; read-only sessions
show the records without controls. A handling reply is separate from the synced
removal and the new operation's completion. Device holds and display dismissal
remain separate. Nothing resends on reload, reconnect or elapsed time.

**Timeline** uses the same quiet card on Home and `#/timeline` (#1194). Add it
through **Edit Home → Add card**; existing saved arrangements are unchanged.
Short newest-first rows reveal evidence and an optional technical record when
selected. Today, Yesterday and Recent select retained history; category buttons
filter that snapshot locally. Every read requests the latest 200 matching
entries. “Latest N” identifies the loaded window, and the pager pages only
loaded entries. An empty category describes that window, not the whole archive. **Filters** preserves inclusive From/To, Kind,
Source and qualified Session filters. Entry, **Refresh history** and applied
filters read the existing authenticated gateway, without polling or commands.
Only the latest read can update results/status; superseded and unmounted reads
are canceled. A failed refresh retains earlier rows with an unavailable label.
Historical evidence never establishes current device state.
Rows that close a stretch of unchanged readings (#1773) say how long the
state held and how many readings history took. A gap row also describes the
silence that followed. A matching open span on an entity's newest row shows
its start and last reading as recorded instants. The dedicated Timeline lists
open spans with unknown starts separately by entity and family, using the
loaded entries and selected category. A Home-shape entry shows its row notes only when opened.
See [the runtime README](../README.md) for the exact wording.
After a build, `node apps/runtime/dashboard/tests/timeline-card.browser.ts`
checks saved Home placement, passive browsing, evidence, failed reads, keyboard
and light/dark desktop/phone layout. Unit checks cover malformed replies,
unknown evidence and reverse completion even when a transport ignores abort.
The focused synthetic journey is
`node apps/runtime/dashboard/tests/inbox-history.browser.ts` after a build;
it checks explicit resend, dashboard dismissal visible through MCP, timeline
filters, keyboard and read-only presentation.

## Shared habitat

`#/habitat` presents ten resident bunnies in one four-room home. It uses the shell's existing session copy; it opens no second participant and sends no agent or device command. Live mode retains stable assignments, fills free places from the newest eligible sessions and leaves overflow waiting. Known children stay with the root's existing activity projection. Disconnect or resync retains assignments and marks evidence uncertain. Otherwise a resident is uncertain by the session rows' rule: an unknown status or unconfirmed working, never silence alone (#1865). Demo mode and music are explicitly simulated.

The canvas geometry, sprite poses, furniture masks and routes retain the reviewed private prototype. The JavaScript renderer is scoped to its mount and returns a typed cleanup API; allocation, preferences and the shell adapter are TypeScript. Each mount owns its model, event listeners and animation frame. Navigation destroys them. Pause motion and reduced motion keep text and final poses available. If artwork or canvas is unavailable, a session list remains visible.

Select a bunny once to inspect it and again to open a qualified Codex Desktop conversation on Windows. The resident buttons provide the same deliberate keyboard activation. Unsupported providers or platforms explain their limit. Opening does not acknowledge unread notices or claim read evidence.

Settings are local to the browser origin. Use **Export habitat settings** in the private preview, then **Move your habitat settings → Import habitat settings** here. The bounded JSON transfer includes only room positions, apron colors, recovery preference and assignments; it never uploads a file. Import validates before writing and retains a browser-local backup. Storage failure keeps the current visit usable; assignments cannot be promised across reload without storage.

The focused `tests/habitat.browser.ts` journey runs through the real disposable runtime with synthetic sessions. It covers ten residents plus overflow, shared connection, lifecycle updates, reconnect, demo isolation, preference import, unmount cleanup, fallback and keyboard in dark/light desktop/phone views. It is included in both the local browser suite and hosted dashboard smoke entry. Unit policy and preference tests run in `test:runtime-dashboard:built`. These checks do not establish mobile app deep links or physical device behavior.

The Wall Music effect preview also lists private saved reactive presets. Saving
is explicit and requires control access and a current library; read-only users
can load a saved recipe into the local draft. Frozen effect-local parameters
remain visible and intact. Save/load changes no device and starts no capture.
The existing Nanoleaf page browser entry checks persistence, full-recipe preview,
stale/read-only refusals and no resend through reconnect or uncertain reload.
