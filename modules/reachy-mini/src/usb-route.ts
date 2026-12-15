import {randomUUID} from 'node:crypto';
import {errorBody, type Message} from '@jimmie-potts/event-contracts/v2';
import {recordLog, type Command, type ModuleContext} from '@jimmie-potts/sdk';
import type {UsbConfig, ReachyConfig} from './configuration.js';
import {schemaOf, stages, type Gesture, type Guards, type Observation} from './contracts.js';
import {reachyValidator} from './families.js';
import type {Observer} from './transport.js';

export const MAC_SOURCE = 'bunny/parts/reachy-mac';
export type Route = {target:'mini-lite-usb'; configurationRevision:number};
export type Operation = Route & {operationId:string};
export type Program = Operation & {gesture:Gesture; automatic:boolean; deadlineMs:number};
export type Sample = Route & Observation & {sequence:number; observedAtMs:number};
export type Proof = {task:string; pose:null | {antennas:[number,number]; observedAtMs:number}};
export type Receipt = Operation & {result:'completed'|'cancelled'|'refused'|'unknown'; receipts:Proof[];
  code:'invalid-state'|'unavailable'|'cancelled'|'expired'|'uncertain-result'|null};
export type Execution = Pick<Receipt,'result'|'code'> & {transmitted:boolean};
type Interrupt = 'local'|'acknowledged'|'unknown';

export function evidence(gesture:Gesture, checks:readonly number[], receipt:Receipt|undefined, now:number):Execution {
  const receipts = receipt?.receipts ?? [];
  const transmitted = checks.length > 0 && receipts.length > 0;
  const unknown:Execution = {result:'unknown',transmitted,code:'uncertain-result'};
  if (!receipt) return unknown;
  const {result,code} = receipt;
  if (result === 'refused' && checks.length === 0 && receipts.length === 0 && code !== null) return {result,code,transmitted};
  if (result === 'cancelled' && transmitted && receipts.length === checks.length) return {result,code,transmitted};
  const targets = stages(gesture);
  if (result !== 'completed' || code !== null || checks.length !== targets.length || receipts.length !== targets.length ||
      new Set(receipts.map(item => item.task)).size !== receipts.length) return unknown;
  let previous = -Infinity;
  for (const [index,item] of receipts.entries()) {
    const {pose} = item;
    const target = targets[index], checked = checks[index];
    if (!target || checked === undefined || !pose || pose.observedAtMs < checked-100 || pose.observedAtMs <= previous ||
        pose.observedAtMs > (checks[index+1] ?? now)+100 || pose.antennas.some((v,i)=> Math.abs(v-(target[i] ?? 0)) >= .08)) return unknown;
    previous = pose.observedAtMs;
  }
  if (now-previous > 750) return unknown;
  return {result,code,transmitted};
}

export class UsbRoute {
  readonly #validator = reachyValidator();
  #binding: string | undefined;
  #sequence = 0;
  #lastObserved = 0;
  #active: {operationId:string; allowed:()=>boolean; checks:number[]; count:number; receipt?:Receipt; stopping?:Promise<Interrupt>} | undefined;
  constructor(readonly context:ModuleContext<ReachyConfig>, readonly config:UsbConfig) {}

  async listen(observer:Observer, signal:AbortSignal):Promise<void> {
    const {sdk, clock} = this.context;
    const lost = ():void => {
      if (this.#binding !== undefined) recordLog(this.context.log,'operation.failed',{'bunny.operation':'moment','bunny.device.id':this.config.id,'bunny.code':'unavailable'});
      this.retire();
      observer.lost();
    };
    const matches = (message:Message<Route>):boolean =>
      message.source === MAC_SOURCE && message.data.configurationRevision === this.config.configurationRevision &&
      message.data.target === this.config.id && this.#validator.validate(message).ok;
    await sdk.subscribe<Sample>('bunny.event.reachy-usb-observation.*', message => {
      if (message.subject !== this.#binding || !matches(message)) return;
      const {observedAtMs,sequence,antennas} = message.data;
      const age = clock.now() - observedAtMs;
      if (sequence !== this.#sequence + 1 || observedAtMs <= this.#lastObserved || age < -100 || age > 750) return lost();
      this.#sequence = sequence;
      this.#lastObserved = observedAtMs;
      observer.state({antennas,observedAtMs:Math.min(clock.now(),observedAtMs)});
    }, {onOverflow:lost});
    await sdk.subscribe<Receipt>('bunny.event.reachy-usb-result.*', message => {
      const active = this.#active;
      if (message.subject === this.#binding && matches(message) && active?.operationId === message.data.operationId && active.receipt === undefined)
        active.receipt = message.data;
    }, {onOverflow:lost});
    await sdk.subscribe<{id:string}>('bunny.event.reachy-usb-lost.*', message => {
      if (message.source === 'bunny/runtime/gateway' && message.subject === this.#binding && message.data.id === this.#binding) lost();
    }, {onOverflow:lost});
    await sdk.respond<Operation & {stage:number}>('bunny.cmd.reachy-usb-verify.*', command => {
      const current = this.#active;
      if (command.subject !== this.#binding || !matches(command) || !current ||
          current.operationId !== command.data.operationId || command.data.stage !== current.checks.length || current.checks.length >= current.count || current.receipt || !current.allowed())
        return errorBody('invalid-state');
      current.checks.push(clock.now());
      return {status:'accepted'};
    });
    await sdk.respond<Route>('bunny.cmd.reachy-usb-endpoint.*', command => {
      if (!matches(command) || signal.aborted) return errorBody('forbidden');
      if (this.#binding !== undefined || this.#active !== undefined) return errorBody('capacity');
      this.#binding = command.subject;
      this.#sequence = 0;
      this.#lastObserved = 0;
      const binding = this.#binding;
      this.context.scheduler.after(2000, () => {if (this.#binding === binding && this.#sequence === 0) lost();});
      return {status:'accepted'};
    });
  }

  retire():void {this.#binding = undefined;}

  interrupt(parent:Command<Guards>, operationId:string):Promise<Interrupt> {
    const current = this.#active, binding = this.#binding;
    if (current === undefined || current.operationId !== operationId) return Promise.resolve('local');
    const budget = Math.min(1500,Date.parse(parent.expiresat ?? '')-this.context.clock.now());
    if (binding === undefined || !(budget > 0)) return Promise.resolve('unknown');
    return current.stopping ??= this.context.sdk.request('bunny.cmd.reachy-usb-interrupt.' + binding, {
      type:'org.bunny.reachy-usb.interrupt.requested', subject:binding, dataschema:schemaOf('reachy-usb-interrupt'),
      data:{target:this.config.id, configurationRevision:this.config.configurationRevision, operationId:current.operationId},
    }, {requestId:randomUUID(), timeoutMs:budget, parent}).then(reply => reply.status === 'accepted' && reply.reply.source === MAC_SOURCE ? 'acknowledged' as const : 'unknown' as const, () => 'unknown' as const);
  }

  async run(command:Command<Guards>, gesture:Gesture, automatic:boolean, signal:AbortSignal, allowed:()=>boolean):Promise<Execution> {
    const binding = this.#binding;
    const now = this.context.clock.now();
    const deadlineMs = Math.min(Date.parse(command.expiresat ?? ''), command.data.validUntilMs ?? Infinity, now + 5000);
    if (binding === undefined || signal.aborted || this.#active !== undefined || !(deadlineMs > now)) return {result:'refused',code:'unavailable',transmitted:false};
    const operationId = command.data.requestId;
    this.#active = {operationId,checks:[],count:stages(gesture).length,allowed:() => !signal.aborted && this.context.clock.now() < deadlineMs && allowed()};
    const interrupt = ():void => {void this.interrupt(command,operationId);};
    signal.addEventListener('abort', interrupt, {once:true});
    try {
      const reply = await this.context.sdk.request('bunny.cmd.reachy-usb-work.' + binding, {
        type:'org.bunny.reachy-usb.work.requested', subject:binding, dataschema:schemaOf('reachy-usb-work'),
        data:{target:this.config.id, configurationRevision:this.config.configurationRevision, operationId, gesture, automatic, deadlineMs},
      }, {requestId:randomUUID(), timeoutMs:deadlineMs-now, parent:command});
      const proof = evidence(gesture,this.#active.checks,this.#active.receipt,this.context.clock.now());
      if (binding !== this.#binding || reply.status !== 'accepted' || reply.reply.source !== MAC_SOURCE || this.context.clock.now() >= deadlineMs)
        return {result:'unknown',code:'uncertain-result',transmitted:proof.transmitted};
      return proof;
    } catch {return {result:'unknown',code:'uncertain-result',transmitted:(this.#active.receipt?.receipts.length ?? 0)>0};}
    finally {signal.removeEventListener('abort', interrupt); this.#active = undefined;}
  }
}
