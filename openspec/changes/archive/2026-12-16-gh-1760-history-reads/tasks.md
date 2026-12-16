## 1. Reproduce

- [x] 1.1 Show a failing default and paging regression with a synthetic store and check the existing release on large synthetic histories.

## 2. Implement

- [x] 2.1 Verify default, older pages, combined filters, invalid inputs, grant and redaction checks over both HTTP and MCP.
- [x] 2.2 Test indexed lookups, cooperative reads, old-store migration, unchanged facts, failure and reopen.

## 3. Verify

- [x] 3.1 Compare gateway time, memory and responsiveness at scale. Record synthetic first-open time, WAL, temporary space and peak growth privately.
- [x] 3.2 Check the documented read and upgrade procedure and run focused runtime checks.
