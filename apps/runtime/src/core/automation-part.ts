// Hub #925: live core occurrences -> the reused arbitration -> tracked runtime dispatch.
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {errorBody, type Message} from '@jimmie-potts/event-contracts/v2';
import type {ArtTargets} from '@jimmie-potts/event-contracts/v2/art-show';
import type {DeviceRecord} from '@jimmie-potts/event-contracts/v2/devices';
import type {AgentOccurrence, OperationRecord} from '@jimmie-potts/event-contracts/v2/families';
import {readSession, type SessionView} from '@jimmie-potts/event-contracts/v2/session';
import {recordLog,type Cancel,type ModuleScheduler,type StateDraft,type SyncedCopy, Outcome} from '@jimmie-potts/sdk';
import {LivePublication} from './live-publication.js';
import {Backoff} from './backoff.js';
import type {CoreHandle, CorePart} from './core.js';
import {AutomationStore} from './automation-store.js';
import {AutomationError, createAutomation, DEFAULT_INTERRUPT_SET, DEFAULT_SETTINGS, type Automation, type AutomationSettings, type LogEntry, type Rule} from './automation.js';
import type {ModeParticipant} from './mode-participants.js';
import type {CoreChange} from './store.js';
import type {Operation} from './operations.js';
import {createRoutines, routineCommand, type Routines, type Routine, type PowerDispatchOptions} from './power-schedules.js';
import {createPowerLimits,PowerLimitStore,type PowerLimits} from './power-limits.js';
import {checkAutomationDevices, type AutomationDevice} from './automation-devices.js';
import {createArtSchedule,type ArtSchedule} from './art-schedule.js';
import {ArtScheduleStore} from './art-schedule-store.js';
import {ArtScheduleInputs} from './art-schedule-inputs.js';
import type {ErrorBody} from '@jimmie-potts/event-contracts/v2';
import type {ArtScheduleRecord} from '@jimmie-potts/event-contracts/v2/art-schedule';
import type {TraceContext} from '@jimmie-potts/sdk';
import {createArtPlans, type ArtPlans, type ArtPlanTarget} from './art-plans.js';
import {createArtShow, type ArtShow} from './art-show.js';
import type {ArtCatalogRead} from './art-catalog.js';
import {
  AUTOMATION_FAMILIES, AutomationDefinitions, interruptDefinition, routineDefinition, ruleDefinition, settingsDefinition, type AutomationWriteContext, type HoldsAutomationSecret,
} from './automation-definitions.js';

const KINDS = new Map([
  ['org.bunny.attention.raised','attention-raised'], ['org.bunny.attention.cleared','attention-cleared'],
  ['org.bunny.turn.ended','turn-ended'], ['org.bunny.session.ended','session-ended'],
]);
const opaque = (value: string): string => createHash('sha256').update(value).digest('hex');
type RoutineControls = Pick<Routines, 'list' | 'get' | 'run' | 'preview' | 'settled'> & {
  create(value: unknown, owner?: boolean, context?: AutomationWriteContext): Routine | Promise<Routine>;
  update(id: string, value: unknown, context?: AutomationWriteContext): Routine | Promise<Routine>;
  setEnabled(id: string, enabled: boolean, context?: AutomationWriteContext): Routine | Promise<Routine>;
  remove(id: string, context?: AutomationWriteContext): void | Promise<void>;
};
type AuthorizeTargets = (targets: readonly string[]) => void;
export type AutomationControls = Pick<Automation, 'rules' | 'rule' | 'interruptSet' | 'settings' | 'settled'> & {
  create(value: unknown, owner: boolean, authorize?: AuthorizeTargets, context?: AutomationWriteContext): Rule | Promise<Rule>;
  update(id: string, value: unknown, authorize?: AuthorizeTargets, context?: AutomationWriteContext): Rule | Promise<Rule>;
  setEnabled(id: string, enabled: boolean, context?: AutomationWriteContext): Rule | Promise<Rule>;
  remove(id: string, context?: AutomationWriteContext): void | Promise<void>;
  replaceInterruptSet(value: unknown, context?: AutomationWriteContext): string[] | Promise<string[]>;
  replaceSettings(value: unknown, context?: AutomationWriteContext): AutomationSettings | Promise<AutomationSettings>;
  artSchedule?: {get(): ArtScheduleRecord; save(input: unknown, parent?: TraceContext): Promise<ArtScheduleRecord>};
  art?: Pick<ArtPlans, 'targets' | 'present'> & Partial<Pick<ArtPlans, 'targetAvailability'>>;
  routines?: RoutineControls;
  limits?: Omit<PowerLimits, 'close' | 'tick' | 'records'>;
  log(limit: number, before?: number): (LogEntry & {operation?: Operation})[];
};
type DeviceFollower = {copy?: SyncedCopy<DeviceRecord>; fresh:boolean; pending: Promise<void>; retry: Backoff; cancel?: Cancel};

/**
 * Whether any session the core holds needs the owner, by the hub's shared status (Hub #1865, design decision 10): the
 * active alert that holds event moments, and the attention gate of the art schedule and the art show.
 */
export function ownerNeeded(views: Iterable<SessionView>): boolean {
  for (const view of views) if (view.status.class === 'needs-owner') return true;
  return false;
}

/**
 * The automation event of one live agent occurrence, which rules match by kind: its kind, an opaque agent from the
 * session's identity and, on a known turn, an opaque task.
 */
export function automationEvent(kind: string, message: Pick<Message<AgentOccurrence>, 'id' | 'data'>): {
  id: string; source: 'core'; kind: string; delivery: 'live'; agent: string; task?: string;
} {
  const data = message.data;
  return {id: message.id, source: 'core', kind, delivery: 'live', agent: opaque(JSON.stringify(data.identity)),
    ...(data.turn.status === 'known' ? {task: opaque(`${data.session}\0${data.turn.id}`)} : {})};
}

export class AutomationPart implements CorePart {
  #artTargets: ArtTargets = {id: 'art', revision: 0, targets: []};
  readonly families = ['power-limit', 'art-schedule', 'art-targets', ...AUTOMATION_FAMILIES];
  readonly states = (families: readonly string[]) => {
    const definitions = this.#definitions;
    const engine = this.#automation;
    const routines = this.#routines;
    const drafts: StateDraft[] = [];
    if (families.includes('art-targets')) drafts.push(this.#targetDraft(this.#artTargets));
    if (families.includes('power-limit')) {
      const records = this.#limits?.records() ?? [];
      drafts.push(...records.map(record =>
        ({type: 'org.bunny.power-limit.updated', subject: record.id, dataschema: 'https://bunny.invalid/events/power-limit/2.0', data: record})));
    }
    if (families.includes('art-schedule')) {
      const record = this.#schedule?.get();
      if (record !== undefined) {
        drafts.push({type: 'org.bunny.art-schedule.updated', subject: 'art', dataschema: 'https://bunny.invalid/events/art-schedule/2.0', data: record});
      }
    }
    if (definitions === undefined || engine === undefined || routines === undefined) return drafts;

    if (families.includes('automation-rule')) {
      const rules = engine.rules();
      drafts.push(...rules.map(rule => definitions.current('automation-rule', ruleDefinition(rule))));
    }
    if (families.includes('automation-routine')) {
      const saved = routines.definitions();
      drafts.push(...saved.map(routine => definitions.current('automation-routine', routineDefinition(routine))));
    }
    if (families.includes('automation-settings')) {
      const settings = engine.settings();
      drafts.push(definitions.current('automation-settings', settingsDefinition(settings)));
    }
    if (families.includes('automation-interrupt-set')) {
      const kinds = engine.interruptSet();
      drafts.push(definitions.current('automation-interrupt-set', interruptDefinition(kinds)));
    }
    return drafts;
  };
  #definitions: AutomationDefinitions | undefined;
  #schedule:ArtSchedule|undefined;
  #inputs:ArtScheduleInputs|undefined;
  #limits:PowerLimits|undefined;
  readonly #scheduler: ModuleScheduler;
  readonly #signal: AbortSignal;
  constructor(scheduler: ModuleScheduler, signal: AbortSignal, readonly choice:()=>number=Math.random,
    readonly holdsSecret: HoldsAutomationSecret = () => false) {this.#scheduler=scheduler;this.#signal=signal;}
  #handle: CoreHandle | undefined;
  #automation: Automation | undefined;
  #routines:Routines|undefined;
  #art:ArtPlans|undefined;
  #show:ArtShow|undefined;
  /** The host's reader of the art owner's retained catalog; unbound, a show finds only art in the published record. */
  #artCatalog:ArtCatalogRead|undefined;
  /** The owner's on-demand show (Hub #1581), once the store is open. */
  get artShow():ArtShow|undefined {return this.#closed?undefined:this.#show;}
  #configured:readonly AutomationDevice[]=[];
  #closed = false;
  #participants: readonly ModeParticipant[] = [];
  readonly #devices = new Map<string, DeviceFollower>();
  /** The core's sessions as the shared session view (Hub #1865), from its own committed session messages. */
  readonly #sessions = new Map<string, SessionView>();
  readonly #eligibility = new LivePublication();
  setParticipants(participants: readonly ModeParticipant[]): void {
    this.#participants=participants;
    this.#followDevices();
  }
  setArtCatalog(read:ArtCatalogRead):void {this.#artCatalog=read;}
  #targetDraft(data: ArtTargets): StateDraft<ArtTargets> {
    return {subject: 'art', type: 'org.bunny.art-targets.updated', dataschema: 'https://bunny.invalid/events/art-targets/2.0', data};
  }
  async setDevices(devices: readonly AutomationDevice[], transaction: CoreHandle['transaction']): Promise<void> {
    const configured = checkAutomationDevices(devices);
    const targets = configured.flatMap((item): ArtPlanTarget[] => item.owner === 'bunny/modules/pixoo' ? [{target: item.id, kind: 'pixoo'}]
      : item.owner === 'bunny/modules/tidbyt' ? [{target: item.id, kind: 'tidbyt'}] : []);
    if (JSON.stringify(targets) !== JSON.stringify(this.#artTargets.targets)) {
      await transaction(tx => {
        const data: ArtTargets = {id: 'art', revision: tx.revision(), targets};
        tx.add('bunny.state.art-targets.art', {kind: 'state', ...this.#targetDraft(data)});
        tx.afterCommit?.(() => {this.#artTargets = data; this.#configured = configured;});
      });
    } else this.#configured = configured;
    this.#followDevices();
  }
  #deviceMessage(id: string, freshOnly: boolean): Message<DeviceRecord> | undefined {
    const target = this.#configured.find(item => item.id === id);
    if (target === undefined) return undefined;
    const follower = this.#devices.get(target.owner);
    if (freshOnly && follower?.fresh !== true) return undefined;
    const message = follower?.copy?.get({family: 'device', id});
    return message?.source === target.owner && message.data.id === id ? message : undefined;
  }
  #device(id: string): DeviceRecord | undefined {return this.#deviceMessage(id, false)?.data;}
  currentDevice(id: string): Message<DeviceRecord> | undefined {return this.#deviceMessage(id, true);}
  registeredDevice(id: string): AutomationDevice | undefined {return this.#configured.find(target => target.id === id);}
  /** One SDK copy per qualified owner supplies the initial snapshot and resyncs after gaps. */
  #followDevices(): void {
    const handle=this.#handle;
    if(handle===undefined || this.#closed || this.#signal.aborted) return;
    const owners=new Set([...this.#participants.map(participant=>`bunny/modules/${participant.kind}`),...this.#configured.map(device=>device.owner)]);
    for(const [owner,follow] of this.#devices) if(!owners.has(owner)) {
      this.#devices.delete(owner);
      follow.cancel?.();
      void follow.pending.then(()=>follow.copy?.close());
    }
    for(const owner of owners) if(!this.#devices.has(owner)) {
      const follow:DeviceFollower={fresh:false,pending:Promise.resolve(),retry:new Backoff(1000,30000)};
      this.#devices.set(owner,follow);
      this.#syncDevice(owner,follow);
    }
  }
  #syncDevice(owner:string,follow:DeviceFollower): void {
    const handle=this.#handle;
    if(handle===undefined || this.#closed || this.#signal.aborted || this.#devices.get(owner)!==follow) return;
    follow.pending=handle.sdk.sync<DeviceRecord>(['device'],change=>{
      if(change.type==='failed') this.#retryDevice(owner,follow);
      else if(change.type==='synced') follow.fresh=true;
    },{owner,timeoutMs:5000,onRestarted:()=>{follow.fresh=false;}}).then(async result=>{
      if(result.status!=='synced') this.#retryDevice(owner,follow);
      else if(this.#closed || this.#signal.aborted || this.#devices.get(owner)!==follow) await result.copy.close();
      else {follow.copy=result.copy;follow.retry.reset();}
    },()=>{this.#retryDevice(owner,follow);});
  }
  #retryDevice(owner:string,follow:DeviceFollower): void {
    if(this.#closed || this.#signal.aborted || this.#devices.get(owner)!==follow || follow.cancel!==undefined) return;
    follow.fresh=false;
    delete follow.copy;
    const handle=this.#handle;
    if(handle===undefined) return;
    const now=handle.clock.now();
    follow.retry.failed(now);
    follow.cancel=this.#scheduler.after(follow.retry.next-now,()=>{
      delete follow.cancel;
      this.#syncDevice(owner,follow);
    });
  }

  #store(database: DatabaseSync): AutomationStore {
    return new AutomationStore(database, () => {
      if (this.#closed) throw new Error('automation-closed');
    }, {settings: DEFAULT_SETTINGS, interruptSet: [...DEFAULT_INTERRUPT_SET]});
  }

  open(database: DatabaseSync): void {
    const handle=this.#handle;
    if (handle===undefined) throw new Error('automation-not-started');
    const active = () => handle.available && !this.#closed && !this.#signal.aborted;
    const store = this.#store(database);
    this.#definitions = new AutomationDefinitions(database, handle, this.holdsSecret);
    // Prepare every table before creating a timer or follower. A full disk
    // here retries this part on the same connection.
    const limits = new PowerLimitStore(database, work => handle.transaction(work));
    const schedule = new ArtScheduleStore(database, work => handle.transaction(work));
    this.#art=createArtPlans({clock:()=>handle.clock.now(),scheduler:this.#scheduler,active,
      targets:()=>this.#artTargets.targets,
      current:id=>this.currentDevice(id)?.data,
      dispatch:action=>handle.dispatch(action),operation:requestId=>handle.operation(requestId),
      claim:(id,digest)=>{
        try{return store.claimArtPlan(id,digest)?undefined:errorBody('duplicate-conflict',{detail:'another art presentation already used this plan ID'});}
        catch{
          recordLog(handle.log,'operation.failed',{'bunny.operation':'storage','bunny.outcome':Outcome.failed,'bunny.code':'internal'});
          return errorBody('unavailable',{detail:'the art plan identity could not be saved'});
        }
      }});
    const powerOptions={clock:()=>handle.clock.now(),scheduler:this.#scheduler,active,
      targets:()=>this.#configured.filter(device=>this.#device(device.id)?.capabilities.power.supported===true).map(device=>device.id),
      owner:id=>this.#configured.find(device=>device.id===id)?.owner,
      read:id=>Promise.resolve(structuredClone(this.#device(id))),current:id=>this.#device(id),
      refused:(requestId,parent)=>recordLog(handle.log, 'command.rejected',{'bunny.participant':'bunny/core',
        'bunny.request.id':requestId,'bunny.outcome':Outcome.rejected,'bunny.code':'unavailable','bunny.reason':'unavailable'},parent),
      failed:(requestId,parent,target,family='power-set')=>recordLog(handle.log, 'operation.failed',{'bunny.operation':'storage','bunny.outcome':Outcome.failed,'bunny.code':'internal',
        'bunny.request.id':requestId,'bunny.routing.key':`bunny.cmd.${family}.${target}`},parent),
      send:async(target:string,on:boolean,record:DeviceRecord,requestId:string,parent:import('@jimmie-potts/sdk').TraceContext)=>{
        const answer=await handle.dispatch({requestId,key:`bunny.cmd.power-set.${target}`,requestedBy:'bunny/core',parent,
          draft:{type:'org.bunny.power.set.requested',subject:target,dataschema:'https://bunny.invalid/events/power-set/2.0',
            data:{on,expectedConfigurationRevision:record.configurationRevision,expectedGeneration:record.generation}}});
        return 'error' in answer ? {outcome:answer.error.code==='uncertain-result' || answer.error.code==='internal'?Outcome.uncertain:'not-sent',requestId,reason:answer.error.code}
          : {outcome:'receipt',requestId};
      }} satisfies Omit<PowerDispatchOptions,'store'>;
    this.#automation=createAutomation({store,clock:()=>handle.clock.now(),monotonic:()=>handle.clock.now(),active,
      routed:()=>this.#participants.map(p=>p.id),
      targets:id=>{
        const participant=this.#participants.find(p=>p.id===id);
        const message=participant===undefined?undefined:this.#devices.get(`bunny/modules/${participant.kind}`)?.copy?.get({family:'device',id});
        const record=message?.data;
        if(participant===undefined || message?.source!==`bunny/modules/${participant.kind}` || record===undefined || record.availability!=='available' || record.held!==undefined)
          return Promise.resolve({presentation:'unknown',alert:'unknown',moments:'unknown',unavailable:true});
        const mode=record.desired.mode.status==='known'?record.desired.mode.value:undefined;
        return Promise.resolve({presentation:mode==='quiet'?'quiet':mode==='work'?'status':mode==='free'?'content':'quiet',
          alert:ownerNeeded(this.#sessions.values())?'active':'none',
          moments:record.capabilities.moments.supported?'supported':'unsupported'});
      },
      sender:async(target,moment,parent)=>{
        const {startAtHubMs=handle.clock.now(),...data}=moment;
        const requestId=`automation-${opaque(`${moment.momentId}\0${target}`)}`;
        const answer=await handle.dispatch({requestId,key:`bunny.cmd.moment-play.${target}`,requestedBy:'bunny/core',...(parent===undefined?{}:{parent}),
          draft:{type:'org.bunny.moment.play.requested',subject:target,dataschema:'https://bunny.invalid/events/moment-play/2.0',
            data:{...data,startAtMs:startAtHubMs,toleranceMs:10000}}});
        return 'error' in answer ? (answer.error.code==='uncertain-result' || answer.error.code==='internal') ? {kind:'uncertain',momentId:moment.momentId,requestId} : {kind:'not-sent',momentId:moment.momentId,reason:answer.error.code,requestId}
          : {kind:'receipt',momentId:moment.momentId,requestId:answer.requestId,status:'accepted'};
      }});
    // Routines (#1297) take every configured device the core holds a record of; each action is one tracked dispatch of
    // its family's 2.0 command with the fresh guards. The core checks an action's Hub-mode precondition itself and sends
    // no `requireMode` (ADR 0014).
    this.#routines=createRoutines({...powerOptions,store,
      targets:()=>this.#configured.filter(device=>this.#device(device.id)!==undefined).map(device=>device.id),
      send:async(action,record,requestId,parent)=>{
        const {key,type,dataschema}=routineCommand(action);
        const data={...action.data,expectedConfigurationRevision:record.configurationRevision,expectedGeneration:record.generation};
        const answer=await handle.dispatch({requestId,key,requestedBy:'bunny/core',parent,draft:{type,subject:action.target,dataschema,data}});
        return 'error' in answer ? {outcome:answer.error.code==='uncertain-result' || answer.error.code==='internal'?Outcome.uncertain:'not-sent',requestId,reason:answer.error.code}
          : {outcome:'receipt',requestId};
      }});
    this.#limits=createPowerLimits({...powerOptions,store:limits});
    this.#inputs=new ArtScheduleInputs(handle,this.#scheduler,()=>!this.#closed&&!this.#signal.aborted,
      ()=>this.#schedule?.changed(),(revision,parent)=>this.#schedule?.weatherChanged(revision,parent),revision=>this.#schedule?.weatherSynced(revision));
    this.#schedule=createArtSchedule({store:schedule,shared:store,core:handle,
      scheduler:this.#scheduler,active,plans:this.#art,
      current:id=>{const device=this.#configured.find(value=>value.id===id);return device!==undefined&&this.#devices.get(device.owner)?.fresh===true?this.#device(id):undefined;},settings:()=>this.#automation?.settings()??structuredClone(DEFAULT_SETTINGS),
      attention:()=>ownerNeeded(this.#sessions.values()),inputs:this.#inputs,choice:this.choice,
      failed:()=>recordLog(handle.log,'operation.failed',{'bunny.operation':'storage','bunny.outcome':Outcome.failed,'bunny.code':'internal'})});
    const inputs=this.#inputs;
    this.#show=createArtShow({clock:()=>handle.clock.now(),active,plans:this.#art,art:()=>inputs.ownerArt(),
      retained:(artworkId,timeoutMs)=>this.#artCatalog?.(artworkId,timeoutMs)??Promise.resolve(undefined),
      attention:()=>ownerNeeded(this.#sessions.values()),log:rows=>{store.appendLog(rows);},operation:requestId=>handle.operation(requestId),
      failed:()=>recordLog(handle.log,'operation.failed',{'bunny.operation':'storage','bunny.outcome':Outcome.failed,'bunny.code':'internal'})});
  }
  // A schedule prepared during recovery has no timer until storage is ready.
  resume(): void {this.#schedule?.changed();}
  authorizeAmbient(authorization:string,target:string,compositionId:string):ErrorBody|undefined {
    return this.#schedule?.authorizeAmbient(authorization,target,compositionId)??(this.#schedule===undefined?errorBody('unavailable'):undefined);
  }
  /** Only the first attempt of the original batch can deliver an eligible live occurrence. */
  publishing(message: Message<unknown>): () => void {return this.#eligibility.publishing(message);}
  publicationEnded(change: CoreChange): void {this.#eligibility.ended(change.messages);}
  /** Starts the session copy from every record the core store holds once it opens (#1865 step 8). */
  seed(records: readonly SessionView[]): void {
    this.#sessions.clear();
    // The store's own `session/3.0` records, which it validated when it committed them: each is its session's view.
    for (const record of records) this.#sessions.set(record.id, record);
  }
  committed(change: CoreChange): void {
    for (const message of change.messages) {
      if (message.kind === 'state' && message.type === 'org.bunny.session.updated') {
        // The core validated its own message before it committed it, so the shared read function always reads it.
        const view = readSession(message);
        if (view === undefined) this.#sessions.delete(message.subject);
        else this.#sessions.set(message.subject, view);
      }
      if (message.kind === 'removal' && message.type === 'org.bunny.session.removed') this.#sessions.delete(message.subject);
    }
    this.#eligibility.committed(change.messages, new Set(KINDS.keys()));
  }
  async start(handle: CoreHandle): Promise<void> {
    this.#handle=handle;
    this.#followDevices();
    await Promise.all([
      handle.sdk.subscribe<OperationRecord>('bunny.state.operation.*',message=>{
        if(message.kind==='state' && message.source===handle.sdk.source) {this.#art?.changed(message.data.requestId);this.#schedule?.changed();}
      },{onOverflow:()=>{this.#art?.changed();this.#schedule?.changed();}}),
      ...[...KINDS.values()].map(kind=>handle.sdk.subscribe<AgentOccurrence>(`bunny.event.${kind}.*`,message=>{
        if(this.#closed || message.source!==handle.sdk.source || !this.#eligibility.take(message.id)) return;
        this.#automation?.submit(automationEvent(kind,message),{traceparent:message.traceparent});
      },{onOverflow:()=>{this.#eligibility.clear();}})),
    ]);
  }
  get controls(): AutomationControls {
    const engine = this.#automation, definitions = this.#definitions, routines = this.#routines;
    if (engine === undefined || definitions === undefined || this.#closed) throw new AutomationError('unavailable', 503);
    const priorRule = (id: string) => () => {
      const rule = engine.rules().find(rule => rule.id === id);
      return rule === undefined ? undefined : ruleDefinition(rule);
    };
    const priorRoutine = (id: string) => () => {
      const routine = routines?.definitions().find(routine => routine.id === id);
      return routine === undefined ? undefined : routineDefinition(routine);
    };
    const noDefinition = () => undefined;
    return {
      ...(this.#schedule === undefined ? {} : {artSchedule: this.#schedule}),
      ...(this.#art === undefined ? {} : {art: {targets: this.#art.targets, targetAvailability: this.#art.targetAvailability, present: this.#art.present}}),
      ...(routines === undefined ? {} : {routines: {
        list: routines.list, get: routines.get, run: (id, parent) => routines.run(id, parent),
        preview: id => routines.preview(id), settled: () => routines.settled(),
        create: (value, owner, context) => definitions.write('automation-routine', noDefinition,
          commit => routines.create(value, owner, commit), routineDefinition, context),
        update: (id, value, context) => definitions.write('automation-routine', priorRoutine(id),
          commit => routines.update(id, value, commit), routineDefinition, context),
        setEnabled: (id, enabled, context) => definitions.write('automation-routine', priorRoutine(id),
          commit => routines.setEnabled(id, enabled, commit), routineDefinition, context),
        remove: (id, context) => definitions.write('automation-routine', priorRoutine(id),
          commit => { routines.remove(id, commit); }, noDefinition, context),
      }}),
      ...(this.#limits === undefined ? {} : {limits: this.#limits}),
      rules: engine.rules, rule: engine.rule,
      create: (value, owner, authorize, context) => definitions.write('automation-rule', noDefinition,
        commit => engine.create(value, owner, authorize, commit), ruleDefinition, context),
      update: (id, value, authorize, context) => definitions.write('automation-rule', priorRule(id),
        commit => engine.update(id, value, authorize, commit), ruleDefinition, context),
      setEnabled: (id, enabled, context) => definitions.write('automation-rule', priorRule(id),
        commit => engine.setEnabled(id, enabled, commit), ruleDefinition, context),
      remove: (id, context) => definitions.write('automation-rule', priorRule(id),
        commit => { engine.remove(id, commit); }, noDefinition, context),
      interruptSet: engine.interruptSet,
      replaceInterruptSet: (value, context) => definitions.write('automation-interrupt-set', () => interruptDefinition(engine.interruptSet()),
        commit => engine.replaceInterruptSet(value, commit), interruptDefinition, context),
      settings: engine.settings,
      replaceSettings: (value, context) => definitions.write('automation-settings', () => settingsDefinition(engine.settings()),
        commit => {
          const settings = engine.replaceSettings(value, commit);
          commit(() => { this.#schedule?.changed(); });
          return settings;
        }, settingsDefinition, context),
      settled: async () => { await Promise.all([engine.settled(), routines?.settled(), this.#limits?.settled(), this.#schedule?.settled()]); },
      log: (limit, before) => engine.log(limit, before).map(entry => {
        const operation = entry.requestId === undefined ? undefined : this.#handle?.operation(entry.requestId);
        return {...entry, ...(operation === undefined ? {} : {operation})};
      }),
    };
  }
  async close(): Promise<void> {
    this.#closed=true;this.#eligibility.clear();
    this.#art?.close();
    await Promise.all([this.#routines?.close(),this.#limits?.close(),this.#schedule?.close(),this.#inputs?.close()]);
    await Promise.all([...this.#devices.values()].map(async follow=>{follow.cancel?.();await follow.pending;await follow.copy?.close();}));
    this.#devices.clear();
    await this.#automation?.close();
  }
}
