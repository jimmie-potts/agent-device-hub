#!/usr/bin/env node
// Explicit operator commands. Qualified helper intake is separate; no automatic restart, migration or device handoff.
import {execFile} from 'node:child_process';
import {isDeepStrictEqual, promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve, isAbsolute} from 'node:path';
import {realpathSync} from 'node:fs';
import {lstat, realpath} from 'node:fs/promises';
import {containerOptions} from '../deploy/container/entrypoint.mjs';
import {operatorRefusal,refusalMessage} from './operator-refusal.mjs';
import {prepareStoppedHistory, runHistoryPreparation} from './deployment/prepare-history.mjs';
import {maintenanceHelperDetails} from './deployment/maintenance-helper.mjs';

const execute = promisify(execFile);
const composeDefault = fileURLToPath(new URL('../deploy/container/compose.yaml', import.meta.url));
const refuse = (stage='selection') => {throw operatorRefusal(stage);};
export const usage = 'node scripts/bunny.mjs <start|stop|status|backup DESTINATION|restore ARCHIVE|prepare-history ARCHIVE|reconcile-history ID> --project NAME [--compose FILE] [--archive-volume NAME] [--qualification-request FILE]';
export async function docker(args) {
  const result = await execute('docker', args, {encoding: 'utf8', maxBuffer: 1024 * 1024});
  return result.stdout.trim();
}
export function parse(argv) {
  const {values, positionals} = parseArgs({args: argv, strict: true, allowPositionals: true,
    options: {project: {type: 'string'}, compose: {type: 'string'}, revision: {type: 'string'}, destination: {type: 'string'}, archive: {type: 'string'}, 'archive-volume': {type: 'string'},'qualification-request':{type:'string'}}});
  const command = positionals[0];
  if (['worker-backup', 'worker-restore', 'worker-prepare-history'].includes(command)) {
    if (positionals.length !== 1 || values['qualification-request']!==undefined || values['archive-volume'] !== undefined || values.project !== undefined || values.compose !== undefined
      || !/^[0-9a-f]{40}$/.test(values.revision ?? '')
      || (command === 'worker-backup' ? values.destination === undefined || values.archive !== undefined : values.archive === undefined || values.destination !== undefined)) refuse();
    return {command, ...values};
  }
  if (!['start', 'stop', 'status', 'backup', 'restore', 'prepare-history', 'reconcile-history'].includes(command) || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(values.project ?? '')
    || values.revision !== undefined || values.destination !== undefined || values.archive !== undefined
    || positionals.length !== (['backup', 'restore', 'prepare-history', 'reconcile-history'].includes(command) ? 2 : 1)) refuse();
  if(values['qualification-request']!==undefined&&!['backup','restore','prepare-history'].includes(command))refuse('arguments');
  if (command === 'prepare-history' && values['archive-volume'] === undefined) refuse('arguments');
  if (values['archive-volume'] !== undefined && (!['backup', 'restore', 'prepare-history'].includes(command)
    || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(values['archive-volume'])
    || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(positionals[1]))) refuse();
  return {command,qualificationRequest:values['qualification-request'], archiveVolume: values['archive-volume'], project: values.project, compose: resolve(values.compose ?? composeDefault), path: positionals[1]};
}
export function stopped(info) {
  if (!['created', 'exited'].includes(info.State?.Status) || info.State.Running !== false || info.State.Restarting !== false || info.State.Pid !== 0
    || info.HostConfig?.RestartPolicy?.Name !== 'no') refuse();
}
export function container(info, project) {
  if (!/^[0-9a-f]{64}$/.test(info.Id ?? '') || !/^sha256:[0-9a-f]{64}$/.test(info.Image ?? '')
    || info.Config?.Labels?.['com.docker.compose.project'] !== project || info.Config?.Labels?.['com.docker.compose.service'] !== 'core'
    || info.Config?.User !== '1000:1000' || info.HostConfig?.RestartPolicy?.Name !== 'no') refuse();
  const destinations = ['/var/lib/bunny', '/etc/bunny', '/run/secrets/bunny'];
  const overlaps = (a, b) => a === b || a === '/' || b === '/' || a.startsWith(b + '/') || b.startsWith(a + '/');
  if (!Array.isArray(info.Mounts) || info.Mounts.some(m => typeof m.Destination !== 'string'
    || (!destinations.includes(m.Destination) && destinations.some(path => overlaps(path, m.Destination))))) refuse();
  const mounts = info.Mounts.filter(m => destinations.includes(m.Destination));
  if (mounts.length !== 3 || new Set(mounts.map(m => m.Destination)).size !== 3 || new Set(mounts.map(m => m.Name)).size !== 3
    || mounts.some(m => m.Type !== 'volume' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(m.Name)
      || m.RW !== (m.Destination === '/var/lib/bunny'))) refuse();
  return mounts;
}
function localBinding(ports, pixooBind) {
  const bindings = ports?.['18788/tcp'];
  const pixoo = ports?.['41240/tcp'];
  return ports !== undefined && ports !== null && Object.keys(ports).length === (pixooBind === undefined ? 1 : 2)
    && Array.isArray(bindings) && bindings.length === 1
    && bindings[0].HostIp === '127.0.0.1' && bindings[0].HostPort === '18788'
    && (pixooBind === undefined || (Array.isArray(pixoo) && pixoo.length === 1
      && pixoo[0].HostIp === pixooBind && pixoo[0].HostPort === '41240'));
}
export async function access(info, project, run, {stoppedMaintenance = false} = {}) {
  const ports = info.HostConfig?.PortBindings ?? {};
  const value = name => {
    const entries = (info.Config?.Env ?? []).filter(entry => entry.startsWith(name + '='));
    if (entries.length > 1) refuse();
    return entries[0]?.slice(name.length + 1);
  };
  const profile = value('BUNNY_ACCESS') ?? 'isolated';
  const ingestSource = value('BUNNY_INGEST_SOURCE');
  const pixooBind = value('BUNNY_PIXOO_BIND');
  const control = value('BUNNY_CONTROL');
  const legacyStandby = control === 'standby';
  if (legacyStandby) {
    if (!stoppedMaintenance || !['production', 'private-proxy'].includes(profile)
      || ingestSource !== undefined || pixooBind !== undefined) refuse();
    stopped(info);
  }
  if (profile === 'production' || legacyStandby) {
    const env = Object.fromEntries(['BUNNY_ACCESS', 'BUNNY_CONTROL', 'BUNNY_PORT', 'BUNNY_STATE_DIR', 'BUNNY_CONFIG',
      'BUNNY_INGEST_SOURCE', 'BUNNY_PIXOO_BIND'].flatMap(key => value(key) === undefined ? [] : [[key, value(key)]]));
    // Validate only the selected container's metadata. The maintenance worker runs in isolation.
    containerOptions(legacyStandby ? {...env, BUNNY_CONTROL: 'disabled'} : env);
  }
  if (pixooBind !== undefined && profile !== 'production') refuse();
  // A Docker network-mode identifier, not an evidence outcome.
  const isolatedNetwork = 'none';
  if (profile === 'isolated') {
    if (ingestSource !== undefined || Object.keys(ports).length !== 0 || info.Config?.Labels?.['io.bunny.access'] !== undefined
      || info.HostConfig?.NetworkMode !== isolatedNetwork
      || Object.keys(info.NetworkSettings?.Networks ?? {}).some(name => name !== isolatedNetwork)) refuse();
    return;
  }
  const name = project + '_local';
  const networks = info.NetworkSettings?.Networks;
  if (profile === 'production') {
    if (info.HostConfig?.Privileged === true || info.HostConfig?.ReadonlyRootfs !== true
      || JSON.stringify(info.HostConfig?.CapDrop) !== JSON.stringify(['ALL'])
      || JSON.stringify(info.HostConfig?.SecurityOpt) !== JSON.stringify(['no-new-privileges:true'])
      || (info.HostConfig?.CapAdd ?? []).length !== 0
      || (info.HostConfig?.Devices ?? []).length !== 0
      || info.Mounts.some(m => !['/var/lib/bunny', '/etc/bunny', '/run/secrets/bunny', '/tmp'].includes(m.Destination)
        || (m.Destination === '/tmp' && m.Type !== 'tmpfs'))) refuse();
    for (const mount of info.Mounts.filter(m => m.Type === 'volume')) await ordinaryVolume(mount.Name, run);
  }
  if (!['host-local', 'private-proxy', 'production'].includes(profile) || info.Config?.Labels?.['io.bunny.access'] !== profile
    || (ingestSource !== undefined && !/^bunny\/parts\/hub-[0-9a-f]{32}(?![\s\S])/.test(ingestSource))
    || (profile !== 'production' && control !== 'disabled' && !legacyStandby) || value('BUNNY_PORT') !== '18788'
    || ![undefined, '/var/lib/bunny'].includes(value('BUNNY_STATE_DIR'))
    || ![undefined, '/etc/bunny/runtime.json'].includes(value('BUNNY_CONFIG'))
    || !localBinding(ports, pixooBind)
    || (info.State?.Running && !localBinding(info.NetworkSettings?.Ports, pixooBind))
    || info.HostConfig?.NetworkMode !== name || !networks || Object.keys(networks).length !== 1 || !networks[name]) refuse();
  const selected = JSON.parse(await run(['network', 'inspect', name]));
  const network = selected[0];
  if (selected.length !== 1 || network.Name !== name || !/^[0-9a-f]{64}$/.test(network.Id ?? '')
    || network.Driver !== 'bridge' || network.Scope !== 'local' || network.Internal !== false
    || network.Attachable !== false || network.EnableIPv6 !== false
    || Object.entries(network.Options ?? {}).some(([key, value]) => key !== 'com.docker.network.enable_ipv4' || value !== 'true')
    || network.Labels?.['com.docker.compose.project'] !== project || network.Labels?.['com.docker.compose.network'] !== 'local'
    || Object.keys(network.Containers ?? {}).some(id => id !== info.Id)
    || (networks[name].NetworkID && networks[name].NetworkID !== network.Id)
    || (info.State?.Running && networks[name].NetworkID !== network.Id)) refuse();
}
export async function ordinaryVolume(name, run) {
  const volumes = JSON.parse(await run(['volume', 'inspect', name]));
  if (!Array.isArray(volumes) || volumes.length !== 1 || volumes[0].Name !== name
    || volumes[0].Driver !== 'local' || volumes[0].Scope !== 'local'
    || Object.keys(volumes[0].Options ?? {}).length !== 0) refuse();
}
export async function selected(plan, run) {
  const raw = await run(['ps', '-aq', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + plan.project,
    '--filter', 'label=com.docker.compose.service=core']);
  if (raw === '') return undefined;
  const ids = raw.split(/\s+/); if (ids.length !== 1 || !/^[0-9a-f]{64}$/.test(ids[0])) refuse();
  const rows = JSON.parse(await run(['inspect', ids[0]]));
  if (!Array.isArray(rows) || rows.length !== 1) refuse();
  container(rows[0], plan.project); return rows[0];
}
export async function privateHostDirectory(path) {
  // Windows ACL qualification belongs to its host lane; a POSIX-looking mode alone is insufficient there.
  if (process.getuid === undefined || !isAbsolute(path) || resolve(path) !== path || await realpath(path) !== path) refuse();
  const info = await lstat(path);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o7777) !== 0o700) refuse();
  for (let at = path; ; at = dirname(at)) {
    const git = await lstat(join(at, '.git')).catch(error => {if (error.code === 'ENOENT') return undefined; throw error;});
    if (git !== undefined) refuse();
    if (dirname(at) === at) break;
  }
}
function historyTarget(info, project) {
  if (!info) refuse('history');
  stopped(info);
  const mounts = container(info, project).map(({Destination, Name, RW}) => ({Destination, Name, RW}))
    .sort((a, b) => a.Destination.localeCompare(b.Destination));
  return {id: info.Id, image: info.Image, mounts};
}

async function verifyHistoryTarget(plan, run, target) {
  const current = await selected(plan, run);
  if (!isDeepStrictEqual(historyTarget(current, plan.project), target)) refuse('history');
  return {id: current.Id, image: current.Image, status: current.State.Status, pid: current.State.Pid};
}

export async function operate(plan, run = docker, checkPrivate = privateHostDirectory, lease) {
  if (plan.command === 'reconcile-history' || (plan.command === 'prepare-history' && !lease)) refuse('history');
  if (plan.command.startsWith('worker-')) {
    if (process.platform !== 'linux') refuse();
    if (plan.command === 'worker-prepare-history') {
      return prepareStoppedHistory({...plan, state: '/var/lib/bunny', image: process.env.BUNNY_MAINTENANCE_IMAGE,
        candidate: process.env.BUNNY_MAINTENANCE_REVISION, expectedManifest: process.env.BUNNY_HISTORY_MANIFEST});
    }
    const {backup, restore} = await import('./bunny-backup.mjs');
    return plan.command === 'worker-backup' ? backup({...plan,helper:{revision:process.env.BUNNY_MAINTENANCE_REVISION,image:process.env.BUNNY_MAINTENANCE_IMAGE}}) : restore(plan);
  }
  if(plan.maintenanceHelper!==undefined&&(process.platform==='win32'||process.getuid===undefined))refuse('qualification');
  const helper=plan.maintenanceHelper===undefined?undefined:maintenanceHelperDetails(plan.maintenanceHelper);
  let info = await selected(plan, run);
  if (plan.command === 'status') return {operation: 'status', status: info?.State?.Status ?? 'not-created', health: 'not-checked'};
  if (plan.command === 'start') {
    if (info === undefined) {
      // Inspect the created configuration/network before any listener or runtime effects.
      await run(['compose', '-f', plan.compose, '-p', plan.project, 'create', '--no-build', '--pull', 'never', 'core']);
      info = await selected(plan, run); if (info === undefined) refuse();
    }
    // Refusing retired control must leave an already running container alone.
    if (info.Config?.Env?.includes('BUNNY_CONTROL=standby')) refuse();
    try {await access(info, plan.project, run);}
    catch (error) {
      if (info.State.Running && ['host-local', 'private-proxy', 'production'].includes(info.Config.Labels['io.bunny.access'])) await run(['stop', '--timeout', '30', info.Id]);
      throw error;
    }
    if (info.State.Status === 'running') return {operation: 'start', status: 'running', health: 'not-checked'};
    stopped(info); await run(['start', info.Id]);
    info = await selected(plan, run);
    if (info?.State?.Status !== 'running') refuse();
    try {await access(info, plan.project, run);}
    catch (error) {await run(['stop', '--timeout', '30', info.Id]); throw error;}
    return {operation: 'start', status: 'running', health: 'not-checked'};
  }
  if (info === undefined) refuse();
  if (plan.command === 'stop') {
    if (info.State.Status === 'running') await run(['stop', '--timeout', '30', info.Id]);
    const after = await selected(plan, run);
    if (after?.Id !== info.Id) refuse(); stopped(after);
    return {operation: 'stop', status: 'stopped'};
  }
  stopped(info);
  const mounts = container(info, plan.project);
  await access(info, plan.project, run, {stoppedMaintenance: true});
  for (const mount of mounts) await ordinaryVolume(mount.Name, run);
  const images = JSON.parse(await run(['image', 'inspect', info.Image]));
  const revision = images[0]?.Config?.Labels?.['org.opencontainers.image.revision'];
  if (images.length !== 1 || !/^[0-9a-f]{40}$/.test(revision ?? '')) refuse();
  let workerImage=info.Image,workerRevision=revision;
  if(helper!==undefined) {
    if(helper.baseline.project!==plan.project||helper.baseline.container!==info.Id||helper.baseline.image!==info.Image||helper.baseline.revision!==revision)refuse('qualification');
    const rows=JSON.parse(await run(['image','inspect',helper.image]));
    if(rows.length!==1||rows[0].Id!==helper.image||rows[0].Os!=='linux'||rows[0].Architecture!=='arm64'
      ||rows[0].Config?.Labels?.['org.opencontainers.image.revision']!==helper.revision)refuse('qualification');
    workerImage=helper.image;workerRevision=helper.revision;
  }
  let archiveMount, target;
  if (plan.archiveVolume !== undefined) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,127}$/.test(plan.archiveVolume)
      || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(plan.path)
      || mounts.some(m => m.Name === plan.archiveVolume)) refuse();
    await ordinaryVolume(plan.archiveVolume, run);
    archiveMount = `type=volume,source=${plan.archiveVolume},target=/backup`;
    target = '/backup/' + plan.path;
  } else {
    if (!isAbsolute(plan.path) || resolve(plan.path) !== plan.path || plan.path.includes(',')) refuse();
    const parent = plan.command === 'backup' ? dirname(plan.path) : plan.path;
    await checkPrivate(parent);
    archiveMount = `type=bind,source=${parent},target=/backup`;
    target = plan.command === 'backup' ? '/backup/' + plan.path.slice(parent.length + 1) : '/backup';
    if (plan.command === 'backup' && target === '/backup/') refuse();
  }
  if (plan.command === 'prepare-history') {
    const {Outcome} = await import('../packages/sdk/dist/src/evidence.js');
    const id = 'history-' + randomUUID();
    // Sign-in reserves targetImage for deployment records that replace a container.
    const record = {id, project: plan.project, operation: plan.command, phase: 'preparing-history',
      outcome: Outcome.uncertain, previous: historyTarget(info, plan.project), workerImage,
      candidate: workerRevision, archiveVolume: plan.archiveVolume, archive: plan.path, startedAt: new Date().toISOString()};
    await lease.record(record);
    const result = await runHistoryPreparation(run, {image: workerImage, candidate: workerRevision, revision,
      state: mounts.find(m => m.Destination === '/var/lib/bunny').Name, archiveMount, archive: target, workerName: id});
    const observation = await verifyHistoryTarget(plan, run, record.previous);
    await lease.complete({...record, historyPreparation: result, observation, phase: 'prepared', outcome: Outcome.succeeded});
    return {operation: plan.command, status: 'complete', ...result};
  }
  const mountArgs = mounts.flatMap(m => ['--mount', `type=volume,source=${m.Name},target=${m.Destination}${m.RW ? '' : ',readonly'}`]);
  const workerArgs = ['run', '--rm', '--pull', 'never', '--network=none', '--read-only', '--user', '1000:1000',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,nosuid,nodev,mode=700,uid=1000,gid=1000',
    ...mountArgs, '--mount', `${archiveMount}${plan.command === 'restore' ? ',readonly' : ''}`,
    '--env','BUNNY_MAINTENANCE_IMAGE='+workerImage,'--env','BUNNY_MAINTENANCE_REVISION='+workerRevision,
    '--entrypoint', 'node', workerImage, '/opt/bunny/scripts/bunny.mjs', 'worker-' + plan.command,
    plan.command === 'backup' ? '--destination' : '--archive', target, '--revision', revision];
  const result = JSON.parse(await run(workerArgs));
  if (result.operation !== plan.command || result.status !== 'complete') refuse('worker');
  if(plan.command==='backup'&&(helper!==undefined||result.manifestSchema==='bunny-container-backup/2')&&(result.manifestSchema!=='bunny-container-backup/2'||result.sourceRevision!==revision||result.helper?.image!==workerImage||result.helper?.revision!==workerRevision))refuse('worker');
  return result;
}
export async function maintain(plan,run=docker,checkPrivate=privateHostDirectory,root) {
  if(plan.qualificationRequest!==undefined&&(process.platform==='win32'||process.getuid===undefined))refuse('qualification');
  if(process.platform==='win32'||plan.command==='status'||plan.command.startsWith('worker-'))return operate(plan,run,checkPrivate);
  const {withOperation,operationRoot,reconcileOperation}=await import('./bunny-operations.mjs');
  if (plan.command === 'reconcile-history') {
    return reconcileOperation({project: plan.project, root}, async pending => {
      if (pending.operation !== 'prepare-history' || pending.project !== plan.project || pending.id !== plan.path
        || !/^history-[a-f0-9-]{36}$/.test(pending.id)) refuse('history');
      if (await run(['ps', '-aq', '--no-trunc', '--filter', 'name=^/' + pending.id + '$']) !== '') refuse('history');
      return verifyHistoryTarget(plan, run, pending.previous);
    });
  }
  return withOperation({project:plan.project,root},async lease=>{
    if(plan.qualificationRequest===undefined)return operate(plan,run,checkPrivate,lease);
    const {readRequest}=await import('./deployment/batch.mjs'),{hostedArtifact}=await import('./bunny-deploy.mjs');
    const {maintenanceHelperFor}=await import('./deployment/maintenance-helper.mjs');
    const request=await readRequest(resolve(plan.qualificationRequest));
    if(request.project!==plan.project || plan.command==='prepare-history' && request.operation!=='forward')refuse('qualification');
    let receipt;try{receipt=await hostedArtifact(request,root??operationRoot(),run);}catch{throw operatorRefusal('qualification','unavailable');}
    return operate({...plan,maintenanceHelper:maintenanceHelperFor(receipt)},run,checkPrivate,lease);
  });
}
async function main(argv) {
  try {
    const result=await maintain(parse(argv));
    process.stdout.write(JSON.stringify(result)+'\n');
    process.exitCode=0;
  }
  catch(error) {process.stderr.write(refusalMessage(error)); process.exitCode = 1;}
}
function isEntryPoint() {
  // Node resolves a symlink for import.meta.url but keeps it in argv, and a missed match would exit 0 having done nothing.
  try {return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);}
  catch {return false;}
}
if (isEntryPoint()) {
  // Never a top-level await: maintain() loads modules that import this one, and they wait for it to finish evaluating.
  process.exitCode=1; // A run that somehow doesn't settle must not read as success.
  void main(process.argv.slice(2));
}
