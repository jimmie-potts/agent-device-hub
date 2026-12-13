import {run} from '../../modules/blisslights/dist/src/mac/host.js';

try {
  await run(async () => (await import('@stoprocent/noble')).default);
} catch {
  process.stderr.write('Sky Lite helper unavailable. Check private enrollment, writer ownership and gateway access.\n');
  process.exit(1);
}
