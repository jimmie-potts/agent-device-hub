// The owner's on-demand show of one saved artwork (Hub #1581). `art-show` on `bunny.cmd.art-show.hub` reuses the scheduled
// appearance's plan path: the exact saved compositions are prepared through the existing art-stage forwarding, each display
// gets one `moment-play/2.1` at a near-term common start and the browser one present, every surface its own tracked
// operation. A show starts no generation, changes no mode and never touches the schedule's claims, count or spacing. Its
// owner permit passes quiet hours and budgets; attention, device holds, pins and each display's own admission still decide.
import type {DatabaseSync, StatementSync} from 'node:sqlite';
import {usableArtComposition} from '@jimmie-potts/sdk';
import {errorBody, type ErrorBody} from '@jimmie-potts/event-contracts/v2';
import {ART_SHOW_BROWSER, ART_SHOW_DURATION_MS, ART_SHOW_MOOD, acceptsArtRendition, localGifComposition, sameArtShowGuard, ART_SHOW_KEY, ART_SHOW_LEAD_MS, ART_SHOW_SUBJECT, ART_SHOW_EFFECTS_FAMILY,
  ART_SHOW_EFFECTS_SCHEMA, ART_SHOW_EFFECTS_TYPE, artShowPlanId, type ArtShowEffects, type ArtShowRequest, type ArtShowSkip} from '@jimmie-potts/event-contracts/v2/art-show';
import type {ArtRecord, ArtworkSummary} from '@jimmie-potts/event-contracts/v2/art-state';
import {coreValidator, operationEntityId} from '@jimmie-potts/event-contracts/v2/families';
import {Outcome, type Command, type Reply, type StateDraft, type TraceContext} from '@jimmie-potts/sdk';
import {databaseError} from './write-health.js';
import type {ArtCatalogRead} from './art-catalog.js';
import type {ArtPermit, ArtPlan, ArtPlanAttempt, ArtPlanResult, ArtPlans} from './art-plans.js';
import {START_TOLERANCE_MS} from './art-schedule-model.js';
import type {NewLogRow} from './automation-store.js';
import type {CoreHandle, CorePart} from './core.js';
import type {CoreTransaction} from './store.js';
import type {Operation} from './operations.js';
import type {CompletedOutcome} from './tracker.js';

/** The automation log's rule identity for owner shows: `priorityClass` `event`, so no flourish budget or spacing counts them. */
export const ART_SHOW_RULE = 'art-show';
/** Time kept after a catalog read for the refusal to reach the dispatcher before the command's reply deadline. */
export const ART_CATALOG_REPLY_MARGIN_MS = 1000;
/** The longest catalog read, for a command without a reply deadline. */
const ART_CATALOG_LONGEST_MS = 5000;

export type ArtShowOptions = {
  clock: () => number; active: () => boolean; plans: Pick<ArtPlans, 'targets' | 'present'>;
  /** The art owner's current published record, read whatever the schedule policy says. */
  art: () => Promise<ArtRecord | undefined>;
  /** Retained art outside that record, from the art owner's catalog (Hub #1584); read only when the record lacks the artwork. */
  retained?: ArtCatalogRead;
  attention: () => boolean;
  /** Appends owner evidence beside scheduled and rule attempts. */
  log: (rows: readonly NewLogRow[]) => void;
  /** The tracker's record for a sent request: a display's own refusal is a tracked operation, not an admission. */
  operation: (requestId: string) => Pick<Operation, 'status' | 'error'> | undefined;
  failed: () => void;
};
type Refusal = {target: string; error: ErrorBody};
/** A checked show holding the one show slot. Nothing has been sent. */
export type PreparedShow = {requestId: string; plan: ArtPlan; refused: readonly Refusal[]};
type PrepareFailure = ErrorBody & {refused?: readonly Refusal[]};

function skipsForRefusals(refused: readonly Refusal[]): ArtShowSkip[] {
  return refused.flatMap(({target, error}) => target === ART_SHOW_BROWSER ? [{target, phase: 'present', code: error.error.code}]
    : [{target, phase: 'prepare', code: error.error.code}, {target, phase: 'present', code: error.error.code}]);
}

function skippedPhases(prepared: PreparedShow, result: ArtPlanResult | ErrorBody): ArtShowSkip[] {
  const skips = skipsForRefusals(prepared.refused);
  if ('error' in result) {
    const affected = prepared.plan.displays.map(({target}) => ({target, error: result}));
    if (prepared.plan.browser !== undefined) affected.push({target: ART_SHOW_BROWSER, error: result});
    return skips.concat(skipsForRefusals(affected));
  }
  for (const {target, prepare, moment} of result.displays) {
    if (prepare.status === 'not-requested') skips.push({target, phase: 'prepare', code: prepare.error.error.code});
    if (moment.status === 'not-requested') skips.push({target, phase: 'present', code: moment.error.error.code});
  }
  if (result.browser?.status === 'not-requested') skips.push({target: ART_SHOW_BROWSER, phase: 'present', code: result.browser.error.error.code});
  return skips;
}

const effectDraft = (record: ArtShowEffects): StateDraft => ({
  type: ART_SHOW_EFFECTS_TYPE, subject: record.id, dataschema: ART_SHOW_EFFECTS_SCHEMA, data: record,
});


export function createArtShow(options: ArtShowOptions) {
  let showing = false;
  // Attention holds every surface, as it holds a scheduled appearance. Quiet hours, budgets, spacing and the schedule
  // policy do not apply: the owner chose this artwork and these surfaces now.
  const permit: ArtPermit = () => !options.active() ? errorBody('cancelled', {detail: 'the owner art show stopped before handoff'})
    : options.attention() ? errorBody('invalid-state', {detail: 'attention holds the displays; the owner art show was not sent'}) : undefined;
  const evidence = (shown: PreparedShow, result: ArtPlanResult | ErrorBody): void => {
    const atMs = options.clock(), {plan} = shown;
    const row = (target: string, outcome: NewLogRow['outcome'], family: string, attempt?: ArtPlanAttempt, reason?: string): NewLogRow => {
      // A tracked request that its owner refused was sent but not admitted: its row says so, beside the operation it names.
      const refused = attempt?.status === 'tracked' ? options.operation(attempt.requestId) : undefined;
      const admitted = refused?.status === 'rejected' ? 'not-sent' : outcome;
      return {atMs, ruleId: ART_SHOW_RULE, eventSource: 'owner', eventId: shown.requestId, eventKind: 'art-show', eventAlias: null, agent: null, task: null,
        momentId: plan.id, priorityClass: plan.priorityClass, coversStatus: plan.coversStatus, target, outcome: admitted,
        reason: reason ?? (attempt?.status === 'not-requested' ? attempt.error.error.code : refused?.status === 'rejected' ? refused.error?.code ?? 'unavailable' : null),
        detail: JSON.stringify({family, ...(attempt?.status === 'tracked' ? {requestId: attempt.requestId} : {})})};
    };
    const rows = shown.refused.map(({target, error}) => row(target, 'blocked', target === ART_SHOW_BROWSER ? 'art-auto' : 'moment-play', undefined, error.error.code));
    if ('error' in result) {
      rows.push(...plan.displays.map(display => row(display.target, 'not-sent', 'moment-play', undefined, result.error.code)));
      if (plan.browser !== undefined) rows.push(row(ART_SHOW_BROWSER, 'not-sent', 'art-auto', undefined, result.error.code));
    } else {
      rows.push(...result.displays.map(display => row(display.target, display.moment.status === 'tracked' ? 'receipt' : 'not-sent', 'moment-play', display.moment)));
      if (result.browser !== undefined) rows.push(row(ART_SHOW_BROWSER, result.browser.status === 'tracked' ? 'receipt' : 'not-sent', 'art-auto', result.browser));
    }
    try {options.log(rows);} catch {options.failed();}
  };
  return {
    /**
     * Checks one request against the current saved art and configured targets and takes the one show slot. Art outside
     * the published record is looked up in the art owner's retained catalog. A refusal sends nothing: art the owner no
     * longer retains is `not-found`, an unreadable catalog `unavailable`, a target with no usable composition
     * `unsupported-capability` and an unconfigured display `not-found`, each for that target alone unless no target remains.
     */
    async prepare(request: ArtShowRequest, replyByMs = Number.POSITIVE_INFINITY): Promise<PreparedShow | PrepareFailure> {
      if (!options.active()) return errorBody('unavailable', {detail: 'the core is not taking art shows now'});
      if (showing) return errorBody('capacity', {detail: 'another owner art show is still preparing; read its results before a new request'});
      showing = true;
      let held = false;
      try {
        const catalog = await options.art();
        if (!options.active()) return errorBody('unavailable', {detail: 'the core is not taking art shows now'});
        if (catalog === undefined) return errorBody('unavailable', {detail: 'saved art records are unavailable now'});
        const local = localGifComposition(request.artworkId);
        let artwork: ArtworkSummary | ErrorBody | undefined = catalog.artworks.find(value => value.artworkId === request.artworkId);
        if (local === undefined && artwork === undefined && options.retained !== undefined) {
          // The read ends before the command's reply deadline, so a slow catalog is refused, never left uncertain.
          const leftMs = Math.min(ART_CATALOG_LONGEST_MS, replyByMs - options.clock() - ART_CATALOG_REPLY_MARGIN_MS);
          if (leftMs <= 0) return errorBody('unavailable', {detail: 'no time is left to read the art owner\'s saved art catalog'});
          artwork = await options.retained(request.artworkId, leftMs);
          if (!options.active()) return errorBody('unavailable', {detail: 'the core is not taking art shows now'});
        }
        if (local === undefined && artwork === undefined) return errorBody('not-found', {detail: 'the art owner retains no such saved artwork'});
        if (artwork !== undefined && 'error' in artwork) return artwork;
        // The art owner verifies a temporary copy's confirmed receipt, target and expiry during tracked preparation.
        const compositionFor = (kind: 'ui' | 'pixoo' | 'tidbyt'): string | undefined => {
          if (artwork !== undefined) return usableArtComposition(artwork, kind)?.compositionId ?? undefined;
          return kind === 'tidbyt' ? local : undefined;
        };
        const configured = options.plans.targets(request.guards !== undefined), refused: Refusal[] = [], displays: ArtPlan['displays'][number][] = [];
        let browser: string | undefined;
        for (const target of request.targets) {
          if (target === ART_SHOW_BROWSER) {
            browser = compositionFor('ui');
            if (browser === undefined) refused.push({target, error: errorBody('unsupported-capability', {detail: 'the artwork has no browser composition'})});
            continue;
          }
          const display = configured.find(value => value.target === target);
          const compositionId = display === undefined ? undefined : compositionFor(display.kind);
          const guard = request.guards?.find(item => item.target === target);
          if (display === undefined) refused.push({target, error: errorBody('not-found', {detail: 'the target is not a configured art display'})});
          else if (compositionId === undefined) refused.push({target, error: errorBody('unsupported-capability', {detail: 'the artwork has no composition for this display'})});
          else if (guard !== undefined && !sameArtShowGuard(guard, display.guard)) refused.push({target, error: errorBody('revision-conflict', {detail: 'the display changed after approval'})});
          else if (guard !== undefined && artwork !== undefined && !acceptsArtRendition(display, usableArtComposition(artwork, display.kind)?.renditions[0])) {
            refused.push({target, error: errorBody('unsupported-capability', {detail: 'the display cannot accept the format or size of this rendition'})});
          } else displays.push({target, compositionId, durationMs: ART_SHOW_DURATION_MS[display.kind], ...(guard === undefined ? {} : {guard})});
        }
        if (displays.length > 2) return errorBody('invalid-request', {detail: 'a show presents on at most two displays and the browser'});
        const first = refused[0];
        if (displays.length === 0 && browser === undefined) return first === undefined ? errorBody('invalid-request') : {...first.error, refused};
        const startAtMs = options.clock() + ART_SHOW_LEAD_MS;
        const plan: ArtPlan = {id: await artShowPlanId(request.requestId), artworkId: request.artworkId, startAtMs, prepareUntilMs: startAtMs - 1000,
          toleranceMs: START_TOLERANCE_MS, mood: ART_SHOW_MOOD, priorityClass: 'event', coversStatus: request.coversStatus ?? true,
          displays, ...(browser === undefined ? {} : {browser: {compositionId: browser}})};
        held = true;
        return {requestId: request.requestId, plan, refused};
      } finally {if (!held) showing = false;}
    },
    /** Runs a prepared show once and logs each surface. It is never retried; a second show is a new command. */
    async run(shown: PreparedShow, parent?: TraceContext): Promise<ArtPlanResult | ErrorBody> {
      try {
        const result = await options.plans.present(shown.plan, permit, parent);
        evidence(shown, result);
        return result;
      } finally {showing = false;}
    },
    get showing(): boolean {return showing;},
  };
}
export type ArtShow = ReturnType<typeof createArtShow>;

/** The show's own outcome: the core observed its plan hand each surface off. Never an aggregate display success. */
export function artShowOutcome(result: ArtPlanResult | ErrorBody): Omit<CompletedOutcome, 'requestId'> {
  if ('error' in result) return {result: Outcome.failed, evidence: Outcome.none, error: result.error};
  const attempts = [...result.displays.map(display => display.moment), ...(result.browser === undefined ? [] : [result.browser])];
  if (attempts.some(attempt => attempt.status === 'tracked')) return {result: Outcome.succeeded, evidence: Outcome.observed};
  const refused = attempts.find(attempt => attempt.status === 'not-requested');
  return {result: Outcome.failed, evidence: Outcome.none, error: refused?.status === 'not-requested' ? refused.error.error : errorBody('unavailable').error};
}

/** Private constructor authority, bound by core.ts to its tracker, as for the Hub mode. */
export type ArtShowAdmission = {
  admit(command: Command<ArtShowRequest>): boolean;
  complete(tx: CoreTransaction, command: Command<ArtShowRequest>, result: Omit<CompletedOutcome, 'requestId'>): () => void;
  end(command: Command<ArtShowRequest>): void;
};

export class ArtShowPart implements CorePart {
  readonly families = [ART_SHOW_EFFECTS_FAMILY] as const;
  #statements: {insert: StatementSync; prune: StatementSync; list: StatementSync} | undefined;
  readonly open = (db: DatabaseSync): void => {
    db.exec('CREATE TABLE IF NOT EXISTS art_show_effects (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL) STRICT');
    this.#statements = {
      insert: db.prepare('INSERT INTO art_show_effects VALUES (?, ?, ?)'),
      prune: db.prepare('DELETE FROM art_show_effects WHERE id IN (SELECT id FROM art_show_effects ORDER BY revision DESC, id DESC LIMIT -1 OFFSET 64) RETURNING id'),
      list: db.prepare('SELECT record FROM art_show_effects ORDER BY revision, id'),
    };
  };
  readonly states = (): StateDraft[] => this.#statements?.list.all().map(({record}) => effectDraft(JSON.parse(String(record)) as ArtShowEffects)) ?? [];

  #recordEffects(tx: CoreTransaction, command: Command<ArtShowRequest>, skipped: ArtShowSkip[]): void {
    const statements = this.#statements;
    if (statements === undefined || skipped.length === 0) return;
    const {requestId} = command.data, id = operationEntityId(requestId), revision = tx.revision();
    const record: ArtShowEffects = {id, revision, requestId, skipped};
    statements.insert.run(id, revision, JSON.stringify(record));
    tx.add(`bunny.state.${ART_SHOW_EFFECTS_FAMILY}.${id}`, {kind: 'state', ...effectDraft(record)}, {parent: command});
    for (const removed of statements.prune.all()) {
      const retired = String(removed.id);
      tx.add(`bunny.state.${ART_SHOW_EFFECTS_FAMILY}.${retired}`, {kind: 'removal',
        type: 'org.bunny.art-show-effects.removed', subject: retired, dataschema: 'https://bunny.invalid/events/removal/2.0',
        data: {entity: {family: ART_SHOW_EFFECTS_FAMILY, id: retired}, revision, reason: 'retired'}}, {parent: command});
    }
  }
  readonly #admission: ArtShowAdmission;
  readonly #show: () => ArtShow | undefined;
  readonly #validator = coreValidator();
  readonly #failed: () => void;
  #core: CoreHandle | undefined;
  #closed = false;

  constructor(admission: ArtShowAdmission, show: () => ArtShow | undefined, failed: () => void = () => {}) {
    this.#admission = admission;
    this.#show = show;
    this.#failed = failed;
  }

  /** Register before the core's first await, as every core responder does. */
  readonly start = (core: CoreHandle): Promise<unknown> => {
    this.#core = core;
    return core.sdk.respond<ArtShowRequest>(ART_SHOW_KEY, command => this.#answer(command));
  };

  async #answer(command: Command<ArtShowRequest>): Promise<Reply> {
    const checked = this.#validator.validate(command);
    if (!checked.ok) return errorBody(checked.error.code, {detail: 'the request is not a valid art-show command'});
    if (command.subject !== ART_SHOW_SUBJECT) return errorBody('not-found', {detail: 'art shows belong to the Hub'});
    if (!this.#admission.admit(command)) return errorBody('forbidden', {detail: 'this art show has no dispatcher admission'});
    const admitted: Command<ArtShowRequest> = {...command, data: structuredClone(command.data)};
    let handedOff = false;
    try {
      const core = this.#core, show = this.#show();
      if (this.#closed || core === undefined || show === undefined) return errorBody('unavailable', {detail: 'the core art show has not started'});
      await core.initialAttempt;
      if (!core.available) return errorBody('unavailable');
      const replyByMs = Date.parse(command.expiresat ?? '');
      const prepared = await show.prepare(admitted.data, Number.isNaN(replyByMs) ? undefined : replyByMs);
      if ('error' in prepared) {
        if (prepared.refused !== undefined) {
          const skipped = skipsForRefusals(prepared.refused);
          await core.transaction(tx => {this.#recordEffects(tx, admitted, skipped);});
        }
        return {error: prepared.error};
      }
      handedOff = true;
      void this.#finish(core, show, admitted, prepared);
      return {status: 'accepted'};
    } finally {
      if (!handedOff) this.#admission.end(admitted);
    }
  }

  /** A restart before completion leaves the show's operation to its deadline, `uncertain`; nothing replays. */
  async #finish(core: CoreHandle, show: ArtShow, command: Command<ArtShowRequest>, prepared: PreparedShow): Promise<void> {
    try {
      const result = await show.run(prepared, command);
      if (this.#closed) return;
      let committed: (() => void) | undefined;
      await core.transaction(tx => {
        tx.take(command);
        this.#recordEffects(tx, command, skippedPhases(prepared, result));
        committed = this.#admission.complete(tx, command, artShowOutcome(result));
      });
      committed?.();
    } catch (error) {
      // The store reports failed writes. The tracker's existing deadline still ends the operation uncertain.
      if (!databaseError(error)) this.#failed();
    } finally {
      this.#admission.end(command);
    }
  }

  /** Closing the art plans cancels a running show's waits; its admission ends without a completion. */
  close(): void {this.#closed = true;}
}
