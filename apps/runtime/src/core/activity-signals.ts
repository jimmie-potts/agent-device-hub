import type {ActivitySignalRead} from '@jimmie-potts/companions';
import {MessageValidator, errorBody} from '@jimmie-potts/event-contracts/v2';
import {PRESENCE_SOURCE, SIGNAL_SCHEMA, SIGNAL_TYPE, type SignalBatch} from '@jimmie-potts/event-contracts/v2/presence-data';
import {registerPresenceFamilies} from '@jimmie-potts/presence-pro';
import type {CoreModule} from './core.js';
import {maxSignalBatches, ReceiptCapacity} from './signal-receipts.js';

const limit = 500;
/** Private, read-only handoff. Only validated Presence Pro receipts inside the selected windows can cross. */
export function activitySignals(page: CoreModule['history']['page']): ActivitySignalRead {
  let validator: MessageValidator | undefined;
  return async (windows, signal) => {
    if (!validator) {
      validator = new MessageValidator();
      registerPresenceFamilies(validator);
      validator.seal();
    }
    const batches: SignalBatch[] = [];
    const start = performance.now();
    if (windows.length > 64) return errorBody('capacity');
    if (windows.length === 0) return [];
    // The index selects whole messages by receipt time. Filter individual
    // readings again because a batch can straddle a window boundary.
    let beforeSeq: number | undefined;
    for (;;) {
      if (signal.aborted || performance.now() - start > 4000) return errorBody('unavailable');
      let block;
      try {
        block = await page({source: PRESENCE_SOURCE, kind: 'occurrence', limit, signalWindows: windows,
          ...(beforeSeq === undefined ? {} : {beforeSeq})});
      } catch (error) {
        return errorBody(error instanceof ReceiptCapacity ? 'capacity' : 'unavailable');
      }
      if ('error' in block) return errorBody(block.error.code);
      if (block.rows.length > limit) return errorBody('invalid-message');
      for (const row of block.rows) {
        if (row.type !== SIGNAL_TYPE) continue;
        const result = validator.validate<SignalBatch>(row.record);
        if (!result.ok || result.value.dataschema !== SIGNAL_SCHEMA || result.value.subject !== row.subject ||
            result.value.id !== row.messageId || row.source !== PRESENCE_SOURCE || row.kind !== 'occurrence') return errorBody('invalid-message');
        const batch = result.value.data;
        const readings = batch.readings.filter(({receivedAtMs}) =>
          windows.some(({fromAtMs, toAtMs}) => receivedAtMs >= fromAtMs && receivedAtMs < toAtMs));
        if (readings.length > 0) batches.push({...batch, readings});
        if (batches.length > maxSignalBatches) return errorBody('capacity');
      }
      if (signal.aborted || performance.now() - start > 4000) return errorBody('unavailable');
      if (block.rows.length < limit) break;
      const first = block.rows[0]?.seq;
      if (first === undefined || first < 1 || first >= (beforeSeq ?? Number.MAX_SAFE_INTEGER)) return errorBody('unavailable');
      beforeSeq = first;
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    return batches.sort((a, b) => a.receivedAtMs !== b.receivedAtMs ? a.receivedAtMs - b.receivedAtMs :
      a.sensorId !== b.sensorId ? a.sensorId.localeCompare(b.sensorId) : a.sequence - b.sequence);
  };
}
