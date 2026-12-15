import {randomUUID} from 'node:crypto';
import {errorBody, type Message} from '@jimmie-potts/event-contracts/v2';
import type {Command, ModuleContext} from '@jimmie-potts/sdk';
import type {UsbConfig, ReachyConfig} from './configuration.js';
import {schemaOf, type Gesture, type Guards, type Observation} from './contracts.js';
import {reachyValidator} from './families.js';
import type {Observer} from './transport.js';

export const MAC_SOURCE = 'bunny/parts/reachy-mac';
export type Route = {target:'mini-lite-usb'; configurationRevision:number};
export type Operation = Route & {operationId:string};
export type Program = Operation & {gesture:Gesture; automatic:boolean; deadlineMs:number};
export type Sample = Route & Observation & {sequence:number; observedAtMs:number};
export type Receipt = Operation & {result:'completed'|'cancelled'|'refused'|'unknown'};

export class UsbRoute {
  readonly #validator = reachyValidator();
  #binding: string | undefined;
  #sequence = 0;
  #active: {operationId:string; allowed:()=>boolean; stage:number; receipt?:Receipt; stopping?:Promise<boolean>} | undefined;
  constructor(readonly context:ModuleContext<ReachyConfig>, readonly config:UsbConfig) {}

  async listen(observer:Observer, signal:AbortSignal):Promise<void> {
    const {sdk, clock} = this.context;
    const lost = ():void => {this.retire(); observer.lost();};
    const matches = (message:Message<Route>):boolean =>
      message.source === MAC_SOURCE && message.data.configurationRevision === this.config.configurationRevision &&
      message.data.target === this.config.id && this.#validator.validate(message).ok;
    await sdk.subscribe<Sample>('bunny.event.reachy-usb-observation.*', message => {
      if (message.subject !== this.#binding || !matches(message)) return;
      const {observedAtMs,sequence,antennas} = message.data;
      const age = clock.now() - observedAtMs;
      if (sequence !== this.#sequence + 1 || age < -100 || age > 750) return lost();
      this.#sequence = sequence;
      observer.state({antennas});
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
          current.operationId !== command.data.operationId || command.data.stage !== current.stage || !current.allowed())
        return errorBody('invalid-state');
      current.stage++;
      return {status:'accepted'};
    });
    await sdk.respond<Route>('bunny.cmd.reachy-usb-endpoint.*', command => {
      if (!matches(command) || signal.aborted) return errorBody('forbidden');
      if (this.#binding !== undefined || this.#active !== undefined) return errorBody('capacity');
      this.#binding = command.subject;
      this.#sequence = 0;
      const binding = this.#binding;
      this.context.scheduler.after(2000, () => {if (this.#binding === binding && this.#sequence === 0) lost();});
      return {status:'accepted'};
    });
  }

  retire():void {this.#binding = undefined;}

  interrupt(parent: Command<Guards>):Promise<boolean> {
    const current = this.#active, binding = this.#binding;
    if (current === undefined) return Promise.resolve(true);
    if (binding === undefined) return Promise.resolve(false);
    return current.stopping ??= this.context.sdk.request('bunny.cmd.reachy-usb-interrupt.' + binding, {
      type:'org.bunny.reachy-usb.interrupt.requested', subject:binding, dataschema:schemaOf('reachy-usb-interrupt'),
      data:{target:this.config.id, configurationRevision:this.config.configurationRevision, operationId:current.operationId},
    }, {requestId:randomUUID(), timeoutMs:1500, parent}).then(reply => reply.status === 'accepted' && reply.reply.source === MAC_SOURCE, () => false);
  }

  async run(command:Command<Guards>, gesture:Gesture, automatic:boolean, signal:AbortSignal, allowed:()=>boolean):Promise<Receipt['result']> {
    const binding = this.#binding;
    const now = this.context.clock.now();
    const deadlineMs = Math.min(Date.parse(command.expiresat ?? ''), command.data.validUntilMs ?? Infinity, now + 5000);
    if (binding === undefined || signal.aborted || this.#active !== undefined || !(deadlineMs > now)) return 'refused';
    const operationId = command.data.requestId;
    this.#active = {operationId,stage:0,allowed:() => !signal.aborted && this.context.clock.now() < deadlineMs && allowed()};
    const interrupt = ():void => {void this.interrupt(command);};
    signal.addEventListener('abort', interrupt, {once:true});
    try {
      const reply = await this.context.sdk.request('bunny.cmd.reachy-usb-work.' + binding, {
        type:'org.bunny.reachy-usb.work.requested', subject:binding, dataschema:schemaOf('reachy-usb-work'),
        data:{target:this.config.id, configurationRevision:this.config.configurationRevision, operationId, gesture, automatic, deadlineMs},
      }, {requestId:randomUUID(), timeoutMs:deadlineMs-now, parent:command});
      if (binding !== this.#binding || reply.status !== 'accepted' || reply.reply.source !== MAC_SOURCE) return 'unknown';
      return this.#active.receipt?.result ?? 'unknown';
    } catch {return 'unknown';}
    finally {signal.removeEventListener('abort', interrupt); this.#active = undefined;}
  }
}
