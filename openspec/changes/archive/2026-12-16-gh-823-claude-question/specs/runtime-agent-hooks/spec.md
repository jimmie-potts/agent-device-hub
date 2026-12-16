## ADDED Requirements

### Requirement: Claude question cards

The current hook SHALL report a Claude `PermissionRequest` with the exact own data string `tool_name` of `AskUserQuestion` as a question without a request ID. It SHALL mark only the same tool's valid root `PostToolUse` or `PostToolUseFailure` with a known turn and tool-use ID as completion of a question dialog. The hook SHALL read no question, answer, tool input or tool result, make no decision and retain its silent deadline.

#### Scenario: Question or permission
- **WHEN** Claude asks a question, requests Bash or ExitPlanMode, or omits or malforms the tool name
- **THEN** only the exact question maps to a question card. All other requests remain approvals. Codex classification stays unchanged.
