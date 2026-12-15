import {setTimeout as delay} from 'node:timers/promises';
import {createHash,randomUUID} from 'node:crypto';
import {errorBody} from '@jimmie-potts/event-contracts/v2';
import type {Command, Reply} from '@jimmie-potts/sdk';
import type {RemoteEndpoint, RemoteParticipant} from '@jimmie-potts/sdk/remote';
import {schemaOf, stages, type Observation, type Gesture} from './contracts.js';
import {reachyValidator} from './families.js';
import type {MoveEvent, ReachyTransport} from './transport.js';
import type {Operation, Program, Proof, Receipt, Route} from './usb-route.js';

export type PilotStep = {gesture:Gesture; automatic:boolean};
type PilotVendor = ReachyTransport & {check?(signal:AbortSignal, owned?:string):Promise<void>};
type Task = {operationId:string; uuid?:string; stopped:boolean; finished:Promise<boolean>; resolve:(ok:boolean)=>void};

/** One ordered, supervised pilot. A new connection never inherits any of these permissions. */
export async function serveUsb(client:RemoteParticipant, vendor:PilotVendor, revision:number, sequence:readonly PilotStep[],
  lifetime:AbortController, expiresAtMs = Infinity):Promise<void> {
  const validator = reachyValidator();
  const route:Route = {target:'mini-lite-usb',configurationRevision:revision};
  const {signal} = lifetime;
  const retire = ():void => lifetime.abort();
  const events = new Map<string, MoveEvent['type']>();
  const revoked = new Set<string>();
  const seen = new Set<string>();
  let latest:(Observation & {observedAtMs:number; serial:number})|undefined;
  let active:Task|undefined;
  let step = 0, serial = 0, published = 0, lastPublished = 0, lastCheck = Date.now();
  let endpoint:RemoteEndpoint|undefined;
  let registered = false;
  const fresh = ():boolean => {
    const now = Date.now();
    return now < expiresAtMs && !signal.aborted && registered && latest !== undefined && now >= latest.observedAtMs && now-latest.observedAtMs < 700 &&
      now >= lastCheck && now-lastCheck < 1500;
  };
  const eligible = (command:Command<Operation>):boolean => command.source === 'bunny/modules/reachy-mini' &&
    command.subject === endpoint?.id && command.data.target === route.target && command.data.configurationRevision === revision &&
    Date.parse(command.expiresat ?? '') > Date.now() && validator.validate(command).ok;
  const interrupt = async (command:Command<Operation>):Promise<Reply> => {
    if (!eligible(command) || command.dataschema !== schemaOf('reachy-usb-interrupt')) return errorBody('forbidden');
    if (revoked.size >= 128) {retire();return errorBody('capacity');}
    revoked.add(command.data.operationId);
    if (active?.operationId === command.data.operationId) {
      active.stopped = true;
      if (!await active.finished) return errorBody('uncertain-result');
    }
    return {status:'accepted'};
  };

  async function perform(command:Command<Program>, task:Task, receipts:Proof[]):Promise<Receipt['result']> {
    const {deadlineMs,gesture} = command.data;
    // The brain and Mac share a host. Reserve 100 ms for clock skew and
    // bound the same budget on a monotonic clock across a wall-clock change.
    const deadline = Math.min(expiresAtMs,deadlineMs,Date.parse(command.expiresat ?? '')) - 100;
    const limit = performance.now() + deadline - Date.now();
    const allowed = (budget = 0):boolean => !task.stopped && fresh() &&
      Date.now()+budget < deadline && performance.now()+budget < limit;
    let sent = false;
    try {
      const program = stages(gesture);
      for (const [stage,target] of program.entries()) {
        const remaining = 600 * (program.length-stage);
        if (!allowed(remaining)) throw new Error('pilot fenced');
        if (!endpoint) throw new Error('pilot fenced');
        const verified = await endpoint.request('reachy-usb-verify', {
          type:'org.bunny.reachy-usb.verify.requested',dataschema:schemaOf('reachy-usb-verify'),
          data:{...route,operationId:task.operationId,stage},
        },{requestId:randomUUID(),timeoutMs:500,parent:command});
        if (verified.status !== 'accepted' || verified.reply.source !== 'bunny/modules/reachy-mini' || !allowed(remaining))
          throw new Error('pilot fenced');
        let start = serial;
        // After remote permission, recheck the serial owner and daemon locally.
        // Let an in-flight POST return its UUID after Stop. Never repeat a missing reply.
        task.uuid = await vendor.move(target, AbortSignal.any([signal,AbortSignal.timeout(1800)]), () => {
          if (!allowed(remaining)) throw new Error('pilot fenced');
          start = serial;
          sent = true;
        });
        const proof:Proof = {task:createHash('sha256').update(task.uuid).digest('hex'),pose:null};
        receipts.push(proof);
        const end = Math.min(deadline,Date.now()+1800);
        let terminal:number|undefined;
        while (true) {
          if (!allowed() || Date.now() >= end) throw new Error('pilot interrupted');
          const event = events.get(task.uuid);
          if (event === 'move_cancelled' || event === 'move_failed') throw new Error('task lost');
          if (event === 'move_completed') terminal ??= Date.now();
          if (terminal !== undefined && latest && latest.serial > start && latest.observedAtMs >= terminal &&
              latest.antennas.every((value,index) => Math.abs(value-(target[index] ?? 0)) < .08)) {
            proof.pose = {antennas:latest.antennas,observedAtMs:latest.observedAtMs};
            break;
          }
          await delay(15,undefined,{signal});
        }
        events.delete(task.uuid);
        delete task.uuid;
      }
      return 'completed';
    } catch {
      if (!sent) return 'refused';
      if (task.uuid !== undefined && fresh() && events.get(task.uuid) !== 'move_completed') {
        try {
          await vendor.cancel(task.uuid,AbortSignal.any([signal,AbortSignal.timeout(1200)]),() => {
            if (!fresh()) throw new Error('lost USB ownership');
          });
          return task.stopped ? 'cancelled' : 'unknown';
        } catch {return 'unknown';}
      }
      return 'unknown';
    }
  }

  const work = async (command:Command<Operation>):Promise<Reply> => {
    if (!eligible(command) || command.dataschema !== schemaOf('reachy-usb-work') || !endpoint) return errorBody('forbidden');
    const program = command as Command<Program>; // Closed schema validated above.
    const {operationId,gesture,automatic,deadlineMs} = program.data;
    const next = sequence[step];
    let result:Receipt['result'] = 'refused';
    const receipts:Proof[] = [];
    let code:Receipt['code'] = deadlineMs <= Date.now() ? 'expired' : !fresh() ? 'unavailable' : 'invalid-state';
    if (!active && fresh() && next?.gesture === gesture && next.automatic === automatic && !revoked.has(operationId) &&
        !seen.has(operationId) && deadlineMs > Date.now() && deadlineMs <= Date.now()+5100) {
      seen.add(operationId);
      let resolve:(ok:boolean)=>void = () => {};
      const finished = new Promise<boolean>(finish => {resolve=finish;});
      active = {operationId,stopped:false,finished,resolve};
      try {
        result = await perform(program,active,receipts);
        if (result === 'completed' || result === 'cancelled') step++;
        code = result === 'completed' ? null : result === 'unknown' ? 'uncertain-result' :
          result === 'cancelled' || active.stopped ? 'cancelled' : deadlineMs <= Date.now() ? 'expired' : 'unavailable';
      }
      finally {active.resolve(result !== 'unknown');active = undefined;}
    }
    try {
      await endpoint.publish('reachy-usb-result',{kind:'occurrence',type:'org.bunny.reachy-usb.reported',
        dataschema:schemaOf('reachy-usb-result'),data:{...route,operationId,result,receipts,code}},{parent:command});
      if (result === 'unknown') retire();
      return {status:'accepted'};
    } catch {retire();return errorBody('uncertain-result');}
  };

  async function observe():Promise<void> {
    try {
      while (!signal.aborted && endpoint) {
        if (!fresh()) return retire();
        await vendor.check?.(AbortSignal.any([signal,AbortSignal.timeout(900)]),active?.uuid);
        if (!fresh() || !latest) return retire();
        lastCheck = Date.now();
        const {antennas,observedAtMs} = latest;
        if (observedAtMs <= lastPublished) {await delay(50,undefined,{signal});continue;}
        lastPublished = observedAtMs;
        await endpoint.publish('reachy-usb-observation',{kind:'occurrence',type:'org.bunny.reachy-usb.observed',
          dataschema:schemaOf('reachy-usb-observation'),data:{...route,antennas,observedAtMs,sequence:++published}});
        await delay(250,undefined,{signal});
      }
    } catch {retire();}
  }
  try {
    const close = await vendor.connect({
      state: value => {
        const now = Date.now();
        if (latest && (now < latest.observedAtMs || now-latest.observedAtMs >= 700)) return retire();
        const observedAtMs = value.observedAtMs ?? now;
        if (observedAtMs > now || now-observedAtMs >= 500 ||
            value.observedAtMs !== undefined && latest && observedAtMs <= latest.observedAtMs) return retire();
        latest = {...value,observedAtMs,serial:++serial};
      },
      event: event => {
        events.set(event.uuid,event.type);
        if (events.size > 32) events.delete(events.keys().next().value ?? '');
      },
      lost:retire,
    },signal);
    signal.addEventListener('abort',close,{once:true});
    const until = Date.now()+1500;
    while (latest === undefined && Date.now()<until) await delay(20,undefined,{signal});
    if (!latest) throw new Error('USB observation unavailable');
    endpoint = await client.openEndpoint<Operation>({family:'reachy-usb-work',respond:work,onClosed:retire,
      interrupt:{family:'reachy-usb-interrupt',respond:interrupt}});
    const answer = await endpoint.request('reachy-usb-endpoint',{type:'org.bunny.reachy-usb.endpoint.requested',
      dataschema:schemaOf('reachy-usb-endpoint'),data:route},{requestId:randomUUID(),timeoutMs:2000});
    if (answer.status !== 'accepted' || answer.reply.source !== 'bunny/modules/reachy-mini') throw new Error('USB registration refused');
    registered = true;
    lastCheck = Date.now();
    void observe();
  } catch (error) {retire();throw error;}
}
