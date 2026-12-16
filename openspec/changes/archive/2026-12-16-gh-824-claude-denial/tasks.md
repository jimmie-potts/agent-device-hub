## 1. Denial input

- [x] 1.1 Reproduce the missing event with a failing source contract test and a disposable hook exercise.
- [x] 1.2 Admit only prompt-bound denial interrupts. Verify that the source and adapter tests pass without reading or publishing private content.

## 2. Recovery and compatibility

- [x] 2.1 Verify the local session feed clears the matching wait while protecting a newer prompt, other sessions and identified requests across restart.
- [x] 2.2 Document the version boundary, limitations and recovery. Read back the procedure against the provider reference and run the shared contract and runtime checks.

## 3. Reordered delivery

- [x] 3.1 Reproduce approval resurrection and the loss of another turn's live wait in failing store tests.
- [x] 3.2 Guard only proven closed prompts and verify privacy, restart, bounds, other sessions, identified requests and Codex controls.
- [x] 3.3 Run focused checks, runtime validation and a disposable denial exercise with a delayed request.

## 4. Same-prompt continuation and retirement

- [x] 4.1 Reproduce blocked Stop followed by another permission, delayed Stop replay and a delayed start after session reuse.
- [x] 4.2 Restrict closed prompts to denials. Keep continued requests visible and verify that repeated Stops cannot clear them or publish another finish.
- [x] 4.3 Exercise retirement and restart through all supported SessionEnd shapes. Verify bounds, publication and unaffected sessions.
