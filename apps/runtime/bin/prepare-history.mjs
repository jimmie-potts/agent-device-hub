#!/usr/bin/env node
// Run from the selected standalone release after stopping the writer and verifying its backup.
import {prepareHistoryIndexes} from '../dist/src/core/history-migration.js';
import {refusalMessage, operatorRefusal} from '../../../scripts/operator-refusal.mjs';

try {
  if (process.argv.length !== 3) throw operatorRefusal('arguments');
  const result = await prepareHistoryIndexes(process.argv[2]);
  process.stdout.write(JSON.stringify({operation: 'prepare-history', status: 'complete', ...result}) + '\n');
} catch (error) {
  process.stderr.write(refusalMessage(error, 'history'));
  process.exitCode = 1;
}
