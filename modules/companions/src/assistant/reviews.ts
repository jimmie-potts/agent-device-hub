import {errorBody, type ErrorBody, type ErrorCode} from '@jimmie-potts/event-contracts/v2';
import {SPOKEN_REPLY_TTL_MS, type SpokenReply} from '@jimmie-potts/event-contracts/v2/companions';
import {startSpan, type ModuleContent, type ModuleContentRequest, type ModuleContext, type TraceContext} from '@jimmie-potts/sdk';
import {REACHY_PROFILE} from '../knowledge/model.js';
import {buildContext} from './context.js';
import {LIMITS} from './limits.js';
import {hostedInputCapacity, hostedInputUnits, ProviderFault, textBytes, type ModelProvider, type TurnInput} from './provider.js';
import {accessFor, supervisorFields, type Share} from './sharing.js';
import {inputBound, type SpendLedger, type TokenUsage} from './spend.js';
import {codingSelection, reviewAnswer, REVIEW_INSTRUCTIONS, type ReviewResult} from './review-contract.js';

export type ReviewStage = {profile: 'reachy'; text: string; expectedRevision: number} &
  ({action: 'review-output'} | {action: 'read-draft'; taskId: string});
const identity = /^[A-Za-z0-9-]{1,80}$/u;
export function validReview(value: Record<string, unknown>, requestId: string): boolean {
  if (value.profile !== 'reachy' || !identity.test(requestId) || typeof value.expectedRevision !== 'number' ||
      !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 0 || typeof value.text !== 'string' ||
      value.text.trim() === '' || textBytes(value.text) > LIMITS.inputBytes) return false;
  const keys = ['profile', 'text', 'expectedRevision', 'action'];
  if (value.action === 'read-draft') return Object.keys(value).every(key => keys.includes(key) || key === 'taskId') &&
    typeof value.taskId === 'string' && identity.test(value.taskId) && value.text.length <= LIMITS.spokenChars;
  return value.action === 'review-output' && Object.keys(value).every(key => keys.includes(key)) && codingSelection(value.text) !== undefined;
}

type Options = {context: ModuleContext; share?: Share | undefined; spend: SpendLedger;
  complete: (save: () => void, parent: TraceContext) => Promise<void>};
type Work = {id: string; input: TurnInput; provider: ModelProvider};
type Ready = {status: 'ready'; advice: string; draft: string};
type Answer = Ready | {status: 'failed' | 'uncertain'; code: ErrorCode};

/** One bounded call beside Conversation. Pasted output never enters a tool-capable task, title or history. */
export class CodingReviews {
  readonly #db;
  #active: {cancel: () => void; done: Promise<void>} | undefined;
  #reading: SpokenReply | undefined;
  constructor(readonly options: Options) {
    this.#db = options.context.database();
    this.#db.exec(`CREATE TABLE IF NOT EXISTS coding_reviews (
        id TEXT PRIMARY KEY, selection TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, answer TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS coding_readings (id TEXT PRIMARY KEY, review TEXT NOT NULL, draft TEXT NOT NULL) STRICT;
      UPDATE coding_reviews SET answer='{"status":"uncertain","code":"uncertain-result"}' WHERE answer IS NULL`);
  }
  busy(): boolean {return this.#active !== undefined || this.#db.prepare('SELECT 1 FROM coding_reviews WHERE answer IS NULL LIMIT 1').get() !== undefined;}
  async stop(): Promise<void> {this.#active?.cancel(); await this.#active?.done;}
  #readable(id: string, speech = false): boolean {
    const read = accessFor(this.options.share, {caller: 'owner', companion: 'reachy', destination: speech ? 'conversation-speech' : 'private-conversation', purpose: 'read'});
    return read('conversation', 'text', id) && read('conversation', 'details', id) && read('conversation', 'status', id);
  }
  #permitted(id: string, provider: ModelProvider): boolean {
    if (!this.#readable(id)) return false;
    const {share} = this.options;
    if (provider.name === 'synthetic') return accessFor(share, {caller: 'companion', companion: 'reachy', destination: 'synthetic', purpose: 'prompt'})('conversation', 'text', id);
    const fields = supervisorFields(share, {companion: 'reachy', requestId: id, conversationId: id, purpose: 'supervisor',
      messages: new Map(), devices: new Set()});
    return fields('conversation', 'request', id);
  }
  /** Reserve inside the tracked input's own transaction. No provider call runs before this commits. */
  reserve(id: string, text: string, provider: ModelProvider): Work | ErrorCode {
    if (this.busy()) return 'capacity';
    const selection = codingSelection(text);
    if (selection === undefined) return 'invalid-request';
    text = JSON.stringify(selection);
    if (!this.#permitted(id, provider)) return 'forbidden';
    const input: TurnInput = {instructions: REVIEW_INSTRUCTIONS, transcript: [{role: 'owner', text}], mode: null, tools: [],
      maxOutputTokens: 2048, context: buildContext({profile: 'reachy', persona: REACHY_PROFILE,
        knowledge: {enabled: false, entries: []}, preferences: [], recent: {conversationId: null, messages: [], total: 0}})};
    const {spend} = this.options;
    if (provider.name !== 'synthetic') {
      const pricing = spend.pricing(provider.model, provider.name);
      if (pricing === undefined) return 'unavailable';
      if (hostedInputUnits(provider, input) > hostedInputCapacity(provider)) return 'too-large';
      if (spend.reserve({id: 'review-' + id, purpose: 'conversation', owner: id, model: provider.model,
        inputUnits: provider.inputUnits?.(input) ?? inputBound(input), outputUnits: 2048, pricing}) !== undefined) return 'capacity';
    }
    this.#db.prepare('INSERT INTO coding_reviews (id,selection,provider,model) VALUES (?,?,?,?)').run(id, text, provider.name, provider.model);
    return {id, input, provider};
  }
  launch(work: Work, parent: TraceContext): Promise<void> {
    const controller = new AbortController();
    const done = this.#run(work, parent, controller).finally(() => {this.#active = undefined;});
    this.#active = {cancel: () => {controller.abort();}, done};
    return done;
  }
  async #run(work: Work, parent: TraceContext, controller: AbortController): Promise<void> {
    const {context, spend} = this.options, {id, provider, input} = work;
    const span = startSpan(context.trace, 'bunny.assistant.model', {parent, attributes: {'bunny.assistant.effect_id': 'review-' + id}});
    const cancel = context.scheduler.after(LIMITS.modelMs, () => {controller.abort();});
    let usage: TokenUsage | null = null, answer: Answer;
    const signal = AbortSignal.any([context.signal, controller.signal]);
    try {
      if (signal.aborted || !this.#permitted(id, provider)) throw new ProviderFault('forbidden');
      const interrupted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {reject(new ProviderFault('cancelled', true));}, {once: true});
      });
      const reply = await Promise.race([provider.turn(input, signal), interrupted]);
      usage = reply.usage ?? null;
      const result = reply.calls.length === 0 && reply.stop === 'end' && reply.text !== null &&
        textBytes(reply.text) <= LIMITS.replyBytes ? reviewAnswer(reply.text) : undefined;
      answer = result === undefined ? {status: 'failed', code: 'invalid-message'} : {status: 'ready', ...result};
    } catch (error) {
      if (error instanceof ProviderFault) usage = error.usage ?? null;
      answer = error instanceof ProviderFault && !error.uncertain ? {status: 'failed', code: error.code}
        : {status: 'uncertain', code: 'uncertain-result'};
    } finally {cancel();}
    try {
      await this.options.complete(() => {
        this.#db.prepare('UPDATE coding_reviews SET answer=? WHERE id=?').run(JSON.stringify(answer), id);
        if (provider.name !== 'synthetic') spend.settle('review-' + id, usage);
      }, span.context);
    } finally {span.end(answer.status === 'ready' ? 'unset' : 'error');}
  }
  content(request?: ModuleContentRequest): ModuleContent | ErrorBody {
    const id = request?.query.id;
    if (request === undefined || request.signal.aborted || id === undefined || !identity.test(id) || Object.keys(request.query).length !== 1) return errorBody('invalid-request');
    if (!this.#readable(id)) return errorBody('forbidden');
    try {
      const row = this.#db.prepare('SELECT answer FROM coding_reviews WHERE id=?').get(id) as {answer: string | null} | undefined;
      if (row === undefined) return errorBody('not-found');
      const result: ReviewResult = {schema: 'coding-review/1.0', id, ...(row.answer === null ? {status: 'pending' as const} : JSON.parse(row.answer) as Answer)};
      return {type: 'application/json', bytes: Buffer.from(JSON.stringify(result))};
    } catch {return errorBody('unavailable');}
  }
  reading(id: string, action: ReviewStage & {action: 'read-draft'}): SpokenReply | ErrorCode {
    const review = action.taskId;
    if (!this.#readable(review) || !this.#readable(review, true) || !this.#readable(id) || !this.#readable(id, true)) return 'forbidden';
    const row = this.#db.prepare("SELECT id, json_extract(answer,'$.status') AS status FROM coding_reviews ORDER BY rowid DESC LIMIT 1").get();
    if (row?.id !== review || row.status !== 'ready') return 'revision-conflict';
    this.#db.prepare('INSERT INTO coding_readings VALUES (?,?,?)').run(id, review, action.text);
    return {taskId: 'pair-' + review, messageId: 'draft-' + id, text: action.text,
      validUntilMs: this.options.context.clock.now() + SPOKEN_REPLY_TTL_MS};
  }
  select(reading: SpokenReply): void {this.#reading = reading;}
  canSpeak(taskId: string, messageId: string): boolean {
    const current = this.#reading;
    if (current === undefined || taskId !== current.taskId || messageId !== current.messageId) return false;
    const review = taskId.slice('pair-'.length), id = messageId.slice('draft-'.length);
    return this.#readable(review) && this.#readable(review, true) && this.#readable(id) && this.#readable(id, true) &&
      this.#db.prepare('SELECT id FROM coding_reviews ORDER BY rowid DESC LIMIT 1').get()?.id === review;
  }
}
