# Local Wemo plugs

The fixed TypeScript runtime module controls one or two owner-qualified Wemo Mini
F7C063 plugs on the local network. It uses bounded HTTP/SOAP and a pinned XML
parser, with no cloud account, Wemo app, discovery, subscription listener or
additional service. Physical model and firmware qualification remains separate
from API identity, source tests and transmitted command evidence.

## Private configuration

Give `modules.wemo.plugs` one or two entries in the runtime's private configuration:

```json
{
  "id": "desk-lamp",
  "label": "Desk lamp",
  "model": "F7C063",
  "address": "192.0.2.60",
  "port": 49153,
  "mac": "000000000001",
  "firmware": "owner-qualified-firmware",
  "configurationRevision": 1
}
```

This is a synthetic example. Enter the actual local address, advertised service
port, independently read device MAC and qualified firmware privately. The router's
network MAC can differ from the device API MAC; do not infer one from the other.
Requalify a changed device/address/firmware and increment its configuration
revision. Runtime setup does not provision Wi-Fi, reset the plug, inspect/change
its native saved rules or upgrade firmware. Avoid competing app/rule writers.

The module verifies identity and same-origin service paths before every power
write. Each plug has its own bounded queue and private writer lease. Five-second
reads publish observed power through device state, unavailable or stale evidence never
means off. The shared Wemo card selects On/Off from plug-reported power and keeps
desired power, observation age and transmission evidence separately in its
collapsed Device evidence disclosure. Its lamp/plug illustration identifies the
load. A successful SOAP reply establishes transmission, not visible lamp output.

A failed power call records a bounded phase and reason on its
[private trace](../../docs/observability-contract.md#wemo-power-failure-details-profile-113).
A lost reply still leaves the effect uncertain and preserves the existing hold.

Commands use generic `power-set/2.0` through the core's tracked dispatcher. Durable
request fences prevent duplicate effects and restart replay. After an
acknowledged core write, the same queue reads the plug once with a two-second
budget. A queued shutoff takes priority and can make readback unavailable. The owner publishes the result and the exact request binding through
`device/2.6` while it has recent readbacks. On restart an interrupted read
retires as unavailable and the acknowledged transmission remains saved. A write whose reply
is lost creates a persistent hold. Polling, startup and schedules cannot clear it.
The card's explicit **Release Wemo hold** command carries the exact held request,
configuration revision and generation; it performs a fresh identity/power read
and clears the hold without sending power or retrying the old request. Inspect
current evidence before issuing a new power command.

## Scheduling and maximum-on limits

Weekly schedules belong to the shared core Automation editor. This module has no
scheduler. A manual off or maximum-on shutoff does not cause an on-window to
continually turn the lamp back on.

The shared Wemo card offers an independent optional maximum-on limit for each
plug. Saving duration does not enable it. The Hub stores the original continuous
run start and one shutoff-attempt identity; repeated on commands, duration edits
and restarts do not grant a fresh duration. A fresh off observation ends a run.
If an enabled limit sees on without a trustworthy start, it requests off. This
includes startup/reconnect with unknown elapsed time. Turning a limit off sends
no device command. A blocked or uncertain attempt is never automatically retried.

Enforcement requires the Hub running and a reachable plug. This feature provides
no device-resident or offline shutoff guarantee. An accepted or transmitted off
request is not evidence that a lamp physically went dark.

## Verification

Use Node 24 from the repository root. Run `npm run test:wemo`,
`npm run test:wemo:browser`, the shared build/type/lint/contracts/workflow checks
and the runtime scenarios. Tests use loopback SOAP or synthetic plugs. The
`wemo-power-limit` scenario exercises the production module, core, gateway and
SDK state across restart; browser checks include page-closed enforcement and
independent plugs, with desktop/phone layout.

For a complete diff confined to modifications of
`modules/wemo/tests/module.test.ts` and ordinary Markdown, the standalone-test
exception runs Node 24 setup, build, typecheck, lint, Workflow/docs checks and the
**entire** `npm run test:wemo:built` suite. Its exact-head execution must include
the changed compiled test with nonzero successful tests and no skips. Independent
review and disposable acceptance remain required. Any product, helper, fixture,
contract, policy, added/deleted/renamed or uncertain path retains the broader
validation above; this exception selects no physical device.

The owner-admission success case waits for available state and a completed
outcome under one bus/module test clock. Its request retains a 100 ms lifetime;
readiness and completion use finite real-time checks. A separate case advances
the clock before the final writer guard and requires zero sends after expiry.

These source checks do not activate real devices. Installation needs exact
release/latest-state/recovery admission under the runtime upgrade procedure.
Physical schedule/maximum-on acceptance needs a separately authorized named-device
sequence. Keep private configuration and original physical receipts out of Git
and GitHub.
