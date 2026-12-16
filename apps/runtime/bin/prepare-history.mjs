#!/usr/bin/env node
// Run from the selected standalone release after stopping the writer and verifying its backup.
import {fullDisk} from '@jimmie-potts/sdk';
import {prepareHistoryIndexes, PreparationCapacity} from '../dist/src/core/history-migration.js';
import {refusalMessage, operatorRefusal} from '../../../scripts/operator-refusal.mjs';

try {
  if (process.argv.length !== 3) throw operatorRefusal('arguments');
  const result = await prepareHistoryIndexes(process.argv[2]);
  process.stdout.write(JSON.stringify({operation: 'prepare-history', status: 'complete', ...result}) + '\n');
} catch (error) {
  process.stderr.write(refusalMessage(error, error instanceof PreparationCapacity || fullDisk(error) ? 'history-space' : 'history'));
  process.exitCode = 1;
}
