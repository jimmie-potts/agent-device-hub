## Context

The core owns one exclusive WAL connection. HTTP and MCP share its page reader. A synchronous scan prevents timers, including MCP's deadline, from running. Indexing a large store can also exceed a module start deadline.

## Goals / Non-Goals

Keep the main loop responsive, retain all facts and preserve the existing sequence order. The inbox, fact log, device power projection, watchdog and device behavior stay unchanged.

## Decisions

- Use the oldest returned sequence as the exclusive boundary for the next page. Sequences are immutable and time stamps need not increase. Keep the response schema and the 500 maximum. The owner chose 200 by default.
- Find candidates by indexed time or by each of the three session representations. For broad queries, filter on a compact sequence index that includes time, kind and source so skipped rows require no JSON reads. Merge by sequence and deduplicate before counting. Break large searches into finite chunks with event loop turns. A second live reader would violate the exclusive database contract.
- On a prior store, prepare additive indexes in a worker before module starts, with the existing ownership rules, watchdog and private file checks. The worker closes its connection before the runtime opens its own. Use a transaction and the same definitions for fresh stores.

## Risks / Trade-offs

A failed migration rolls back. On a full disk the core keeps its lease and retries the worker on demand after backoff. Other migration errors refuse startup. Preserve the stopped backup and fix forward. Private synthetic measurements must cover WAL, temporary space, peak growth and first-open time before rollout. Installing this change is separate. Page rows are ordered by commit while the open spans reflect the current read. Readers keep the same filters between pages. A read timeout must never produce a partial page or an action.
