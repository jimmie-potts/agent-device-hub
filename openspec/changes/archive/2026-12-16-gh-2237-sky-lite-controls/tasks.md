## 1. Controls
- [x] 1.1 Verify numeric motor edits and preserve Pause and Resume.
- [x] 1.2 Exercise simulator standby and wake and reject physical power operations.
- [x] 1.3 Check the browser commands, stale readings and uncertain recovery.

## 2. Verification
- [x] 2.1 Run module, runtime, browser and workflow checks.
- [x] 2.2 Verify the integrated change independently and record evidence.

## Evidence

The shipped simulator initially woke after a runtime restart. The regression reproduced the failure and passed after the simulator retained its settings and power separately from the last observation. Module, browser, Linux operator, runtime, scenario and workflow checks passed. Independent review verified the numeric motor setting, Pause and Resume, standby across restart, explicit wake and recovery from an unconfirmed request in a disposable simulator. Physical speed differences and hardware power remain unverified.
