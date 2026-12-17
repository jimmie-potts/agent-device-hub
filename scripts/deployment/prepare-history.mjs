import {operatorRefusal} from '../operator-refusal.mjs';

const refused = () => operatorRefusal('history', 'unavailable');

// Only the candidate process loads the built core. It never starts a
// participant, reads credentials, initiates recovery or runs a device module.
export async function prepareStoppedHistory({state, archive, revision, image, candidate, expectedManifest}) {
  if (!/^sha256:[a-f0-9]{64}$/.test(image ?? '') || !/^[a-f0-9]{40}$/.test(candidate ?? '')) throw refused();
  const {acquireRuntimeOwnership} = await import('../../apps/runtime/dist/src/runtime-ownership.js');
  const {prepareHistoryIndexes, PreparationCapacity} = await import('../../apps/runtime/dist/src/core/history-migration.js');
  const {fullDisk} = await import('@jimmie-potts/sdk');
  const {checkHistoryBackup} = await import('../bunny-backup.mjs');
  const started = performance.now();
  const owner = await acquireRuntimeOwnership(state).catch(() => {throw operatorRefusal('ownership', 'unavailable');});
  try {
    // This process owns its container. Charge the sort against its starting
    // budget, before reading the archive fills the cgroup's reclaimable file
    // cache. The estimate already reserves 128 MiB for the process.
    const memoryBytes = process.availableMemory();
    const manifestSha256 = await checkHistoryBackup(state, archive, revision);
    if (expectedManifest !== undefined && expectedManifest !== manifestSha256) throw refused();
    const result = await prepareHistoryIndexes(state, {owner, memoryBytes});
    return {operation: 'prepare-history', status: 'complete', image, candidate, manifestSha256,
      ...result, durationMs: Math.ceil(performance.now() - started)};
  } catch (error) {
    if (error instanceof PreparationCapacity || fullDisk(error)) throw operatorRefusal('history-space', 'unavailable');
    throw refused();
  } finally {owner.releaseBeforeStartup();}
}

// Success is reported only after Docker has seen a clean exit. Bind the
// result to this exact stopped backup as well as the selected image.
export async function runHistoryPreparation(run, {image, candidate, state, archiveMount, archive, revision, manifestSha256, workerName}) {
  const args = ['run', '--rm', '--pull', 'never', ...(workerName ? ['--name', workerName] : []), '--network=none', '--read-only', '--user', '1000:1000',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--cpus', '2', '--memory', '1250m', '--memory-swap', '1250m',
    '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=64m,mode=700,uid=1000,gid=1000',
    '--mount', `type=volume,source=${state},target=/var/lib/bunny`, '--mount', archiveMount + ',readonly',
    '--env', 'BUNNY_MAINTENANCE_IMAGE=' + image, '--env', 'BUNNY_MAINTENANCE_REVISION=' + candidate,
    ...(manifestSha256 === undefined ? [] : ['--env', 'BUNNY_HISTORY_MANIFEST=' + manifestSha256]),
    '--entrypoint', 'node', image, '/opt/bunny/scripts/bunny.mjs', 'worker-prepare-history',
    '--archive', archive, '--revision', revision];
  const response = await run(args);
  let result;
  try {result = JSON.parse(response);} catch {throw refused();}
  if (result?.operation !== 'prepare-history' || result.status !== 'complete' || result.image !== image || result.candidate !== candidate
    || !/^[a-f0-9]{64}$/.test(result.manifestSha256 ?? '') || manifestSha256 !== undefined && result.manifestSha256 !== manifestSha256
    || typeof result.history !== 'boolean' || !Number.isSafeInteger(result.built) || result.built < 0 || result.built > 5
    || !Number.isSafeInteger(result.durationMs) || result.durationMs < 0) throw refused();
  const {built, history, durationMs} = result;
  const receipt = {image, candidate, manifestSha256: result.manifestSha256, built, history, durationMs};
  if (built === 0) return receipt;
  const {diskBytes, memoryBytes, scratchBytes, estimatedSortSeconds} = result.budget ?? {};
  if (!history || ![result.rows, diskBytes, memoryBytes, scratchBytes, estimatedSortSeconds].every(n => Number.isSafeInteger(n) && n >= 0)) throw refused();
  return {...receipt, rows: result.rows, budget: {diskBytes, memoryBytes, scratchBytes, estimatedSortSeconds}};
}
