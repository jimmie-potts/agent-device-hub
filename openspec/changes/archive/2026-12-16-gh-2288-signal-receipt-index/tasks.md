## 1. Select by receipt time

- [x] 1.1 Show the former reader materializes 2,001 rows for one selected batch.
- [x] 1.2 Check that the indexed reader decodes only that batch, handles delayed and shared messages and rejects a request exceeding 8,192 batches.

## 2. Prepare existing history

- [x] 2.1 Verify stopped preparation, fresh initialization, transaction rollback, reopen and conflict refusal in disposable stores.
- [x] 2.2 Check the operator receipt, build, types, lint, existing consumers and workflow.
