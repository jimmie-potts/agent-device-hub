// The core's session transition (Hub #1865, design decision 5): one pure function from the stored sessions, one input and
// the core's instant to everything the change does. It returns the changed sessions, the removals with their reasons and
// the retirement guards they leave, the occurrences in publication order, and the next instant a session or guard falls
// due. The store commits the whole result in one transaction or nothing, and derives no cause and no occurrence itself.
//
// Provenance: agent-state's owner operations (packages/agent-state/src/index.ts: `ingest`, `setTitle`, `setLabel`,
// `acknowledge`, `acknowledgeAll`, `recoverApproval` and expiry), the core's occurrence derivation and read-receipt
// retention from the core store at main 6adad7e7, with their rules unchanged. agent-state's journal, migrations, startup
// settlements of older formats and its own timer do not come along: history replaces the journal, the core's first start
// on this release drops the old session data, and the core's scheduler runs expiry. Restart marking is the core's own
// (#1865 step 8, design decision 4): agent-state kept restart uncertainty in memory for every session. Silence changes no
// claim (Hub #1947 removed #1865's five-minute work deadline): only a restart, the session's end or its expiry after a
// day without lifecycle evidence changes a session without evidence.
import type {
  AgentOccurrence, Attention, AttentionCleared, Identity, KnownId, LifecycleObservation, ReadProvenance, Title,
} from '@jimmie-potts/event-contracts/v2/families';
import {producedAt, reduceSession, subagentWork} from './reducer.js';
import {desktop, eligibleStart, guarded, oldEnd, rememberRetirement} from './retirement.js';
import {SESSION_LIMITS, entityOf, sameTurn, type Consumer, type RetirementGuard, type StoredSession} from './model.js';

/** What the transition reads: the stored sessions in their order, the guards in theirs, and the core's revision now. */
export type SessionState = {
  readonly sessions: ReadonlyMap<string, StoredSession>;
  readonly guards: readonly RetirementGuard[];
  /** The core's current revision: a transaction that publishes carries the next one, and a session it creates takes it. */
  readonly revision: number;
};

/** What the transition needs of the core beyond the state. */
export type TransitionContext = {
  /** The core's instant of the change, which never goes back before an earlier change's. */
  readonly nowMs: number;
  /** The wall clock, which an observation's age is judged by, so a corrected clock jump cannot strand a producer. */
  readonly wallMs: number;
  /**
   * The core's start instant, held in memory only: evidence whose producer instant precedes it does not confirm work
   * (design decision 4). No run epoch is stored.
   */
  readonly startedAtMs: number;
  readonly consumers: readonly Consumer[];
  /** Whether current archive evidence covers a Codex Desktop identity or one of its ancestors. */
  readonly archived?: (identity: Identity, ancestors: readonly Identity[]) => boolean;
};

/** One input to the transition. Commands name their session by its entity ID. */
export type SessionInput =
  | {readonly kind: 'observation'; readonly observation: LifecycleObservation}
  | {readonly kind: 'title'; readonly id: string; readonly title: Title; readonly observedAtMs: number}
  | {readonly kind: 'label'; readonly id: string; readonly label: string | null}
  | {readonly kind: 'acknowledge'; readonly id: string; readonly noticeId: string; readonly consumerId: string}
  | {readonly kind: 'acknowledge-all'; readonly id: string; readonly noticeId: string}
  | {readonly kind: 'recover-approval'; readonly id: string; readonly turnId: string}
  | {readonly kind: 'read-receipt'; readonly id: string; readonly receipt: ReadProvenance}
  | {readonly kind: 'expiry'}
  /** The core's start: running work becomes unconfirmed. */
  | {readonly kind: 'start'};

/** An occurrence the change publishes, without the revision its transaction gives it. */
export type Occurrence = {
  readonly family: 'attention-raised' | 'attention-cleared' | 'turn-ended' | 'session-ended';
  readonly data: Omit<AgentOccurrence, 'revision'> & {attention?: Attention; cause?: AttentionCleared['cause']; noticeId?: string};
};

/** Why the transition refused an input; a refusal changes nothing. */
export type Refusal = 'capacity' | 'not-found' | 'invalid-state' | 'revision-conflict';

export type TransitionResult = {
  readonly outcome: 'applied' | 'duplicate' | 'stale' | 'ambiguous' | 'refused';
  readonly refusal?: Refusal;
  /** Every session the change writes, new or changed, in the state's order with new ones last. */
  readonly changed: readonly StoredSession[];
  /** Every session the change removes, with its reason. */
  readonly removed: readonly {readonly id: string; readonly reason: 'expired' | 'retired'}[];
  /** The whole guard list after the change, when it changed. */
  readonly guards?: readonly RetirementGuard[];
  /** `session-ended` occurrences, which go out before the change's removals. */
  readonly ended: readonly Occurrence[];
  /** Attention and turn occurrences, which go out after its records. */
  readonly occurrences: readonly Occurrence[];
  /** The next instant a session expires or a guard lapses after the change, if any. */
  readonly dueMs: number | undefined;
};

const empty = (state: SessionState, outcome: TransitionResult['outcome'], refusal?: Refusal): TransitionResult =>
  ({outcome, ...(refusal === undefined ? {} : {refusal}), changed: [], removed: [], ended: [], occurrences: [], dueMs: expiryOf(state.sessions.values(), state.guards)});

const guardExpiry = (guard: RetirementGuard): number =>
  guard.atMs + (guard.resumeOnly === true ? SESSION_LIMITS.resumeWindowMs : SESSION_LIMITS.sessionAgeMs);

/**
 * The next instant a session goes a day without lifecycle evidence or a guard expires, which an expiry transition
 * handles. It is the only change that falls due without evidence besides the core's start.
 */
export function expiryOf(sessions: Iterable<StoredSession>, guards: readonly RetirementGuard[]): number | undefined {
  let due = Infinity;
  for (const session of sessions) due = Math.min(due, session.lastEvidenceAtMs + SESSION_LIMITS.sessionAgeMs);
  for (const guard of guards) due = Math.min(due, guardExpiry(guard));
  return due === Infinity ? undefined : due;
}

/** Applies one input to the stored sessions at the core's instant. Neither the state nor the input is changed. */
export function transition(state: SessionState, input: SessionInput, context: TransitionContext): TransitionResult {
  switch (input.kind) {
    case 'observation':
      return observe(state, input.observation, context);
    case 'expiry':
      return expire(state, context.nowMs);
    case 'start':
      return start(state, context.nowMs);
    case 'recover-approval':
      return recover(state, input.id, input.turnId, context.nowMs);
    case 'title':
    case 'label':
    case 'acknowledge':
    case 'acknowledge-all':
    case 'read-receipt':
      return command(state, input, context);
  }
}

/** The result of a change to one session, with the occurrences it publishes. */
function changedOne(state: SessionState, after: StoredSession, outcome: 'applied' | 'ambiguous',
  occurrences: readonly Occurrence[] = [], extra: {removed?: TransitionResult['removed']; guards?: readonly RetirementGuard[]} = {}): TransitionResult {
  const sessions = new Map(state.sessions);
  for (const {id} of extra.removed ?? []) sessions.delete(id);
  sessions.set(after.id, after);
  const guards = extra.guards ?? state.guards;
  return {
    outcome, changed: [after], removed: extra.removed ?? [], ...(extra.guards === undefined ? {} : {guards: extra.guards}), ended: [], occurrences,
    dueMs: expiryOf(sessions.values(), guards),
  };
}

/**
 * Keeps a session's read receipt only while it still describes the session: the same turn, a root whose work has ended,
 * and the receipt's notice on that turn. The session's own read evidence replaces it.
 */
function keepReceipt(before: StoredSession, after: StoredSession, ownRead: boolean): void {
  const receipt = before.readReceipt;
  if (receipt === undefined) return;
  const keep = !ownRead && sameTurn(before.turn, after.turn) && after.parent.status !== 'known' && (after.activity === 'idle' || after.activity === 'interrupted') &&
    after.notices.some(notice => notice.id === receipt.noticeId && sameTurn(notice.turn, after.turn));
  if (!keep) delete after.readReceipt;
}

/** The subtree of a session: itself and every descendant linked by known parent selectors. */
function subtree(sessions: ReadonlyMap<string, StoredSession>, root: string): Set<string> {
  const ids = new Set([root]);
  let count = 0;
  while (count !== ids.size) {
    count = ids.size;
    for (const session of sessions.values()) if (session.parent.status === 'known' && ids.has(entityOf(session.parent.identity))) ids.add(session.id);
  }
  return ids;
}

/** The two independent FIFO limits keep short-lived resume markers from displacing any retirement. */
function pruned(guards: readonly RetirementGuard[], atMs: number): RetirementGuard[] {
  const active = guards.filter(guard => guardExpiry(guard) > atMs);
  return [...active.filter(guard => guard.resumeOnly !== true).slice(-SESSION_LIMITS.retirements),
    ...active.filter(guard => guard.resumeOnly === true).slice(-SESSION_LIMITS.resumeMarkers)];
}

/**
 * Retires the named sessions and every descendant in one change, leaving a bounded guard for each against recognizable
 * delayed events. One rule serves every provider and client; retirement forgets monitoring state and asserts nothing else.
 */
function retireTrees(state: SessionState, roots: readonly string[], atMs: number, end?: LifecycleObservation): {removed: Set<string>; guards: RetirementGuard[]} {
  const removed = new Set(roots.flatMap(root => [...subtree(state.sessions, root)]));
  const guards = state.guards.filter(guard => !removed.has(guard.id));
  for (const session of state.sessions.values()) {
    if (removed.has(session.id)) guards.push(rememberRetirement(session, state.guards.find(guard => guard.id === session.id), atMs, end));
  }
  return {removed, guards: pruned(guards, atMs)};
}

/**
 * Hub #807: the child session to retire for a new root, or none. Its whole subtree must be finished (idle or interrupted;
 * active and unknown may still be running) and hold no attention, so a running subagent or a pending approval never
 * disappears to make room. The subtree whose newest evidence is oldest goes first; ties go to the lower identity key.
 */
function displaceableChild(state: SessionState): StoredSession | undefined {
  let best: {session: StoredSession; at: number; key: string} | undefined;
  for (const session of state.sessions.values()) {
    if (session.parent.status !== 'known') continue;
    const members = [...subtree(state.sessions, session.id)].flatMap(id => state.sessions.get(id) ?? []);
    if (members.some(member => member.attention.length > 0 || !(member.activity === 'idle' || member.activity === 'interrupted'))) continue;
    const at = Math.max(...members.map(member => member.lastEvidenceAtMs));
    const key = identityOrder(session.identity);
    if (best === undefined || at < best.at || at === best.at && key < best.key) best = {session, at, key};
  }
  return best?.session;
}
const identityOrder = (identity: Identity): string =>
  JSON.stringify([identity.provider, identity.client, identity.hostId, identity.sourceId, identity.sessionId]);

/** What every occurrence of an observation carries: its session, identity, turn, evidence and ordering. */
function observed(observation: LifecycleObservation, session: StoredSession): Occurrence['data'] {
  const {turn, observedAtMs, occurredAtMs, ordering} = observation;
  return {session: session.id, identity: structuredClone(session.identity), turn: structuredClone(turn), observedAtMs,
    ...(occurredAtMs === undefined ? {} : {occurredAtMs}), ordering: structuredClone(ordering)};
}

const sameItem = (a: Attention, b: Attention): boolean => JSON.stringify([a.kind, a.id, a.turn]) === JSON.stringify([b.kind, b.id, b.turn]);
/** The attention items `after` holds that `before` did not. */
export const attentionAdded = (before: readonly Attention[], after: readonly Attention[]): Attention[] =>
  after.filter(item => !before.some(old => sameItem(old, item))).map(({id, kind, turn}) => ({id, kind, turn}));

/** Stop and Interrupt both end the approval wait on its own turn. Only Stop emits a turn-ended occurrence. */
function causeOf(kind: string, item: Attention, turn: KnownId): AttentionCleared['cause'] {
  if (sameTurn(item.turn, turn) && kind === 'attention-resolved') return 'resolved';
  if (sameTurn(item.turn, turn) && (kind === 'turn-ended' || kind === 'turn-interrupted')) return 'turn-ended';
  return 'turn-retired';
}

/** The notice a turn end retained: the one it added, or the one already held for its known turn. */
function noticeOf(before: StoredSession['notices'], after: StoredSession['notices'], turn: KnownId): string | undefined {
  const added = after.filter(notice => !before.some(old => old.id === notice.id));
  if (added.length === 1) return added[0]?.id;
  return after.find(notice => sameTurn(notice.turn, turn))?.id;
}

/** The occurrences one observation's change publishes: attention raised and cleared, then the turn's end. */
function occurrencesOf(observation: LifecycleObservation, before: StoredSession | undefined, after: StoredSession, fresh: boolean): Occurrence[] {
  const base = observed(observation, after);
  const kind = observation.event.kind;
  // A child work signal announces no user turn, raises no attention and answers no request.
  if (subagentWork(observation)) return [];
  const occurrences: Occurrence[] = [];
  for (const attention of attentionAdded(before?.attention ?? [], after.attention)) occurrences.push({family: 'attention-raised', data: {...base, attention}});
  for (const attention of attentionAdded(after.attention, before?.attention ?? [])) {
    occurrences.push({family: 'attention-cleared', data: {...base, attention, cause: causeOf(kind, attention, observation.turn)}});
  }
  // A repeated Stop can still update metadata, including a hook that follows a Codex observer end.
  const {provider, client} = observation.identity;
  const repeated = !fresh && observation.ordering.status === 'unknown' && (provider === 'claude' || provider === 'codex' && client === 'local');
  if (kind === 'turn-ended' && !repeated) {
    const noticeId = noticeOf(before?.notices ?? [], after.notices, observation.turn);
    occurrences.push({family: 'turn-ended', data: {...base, ...(noticeId === undefined ? {} : {noticeId})}});
  }
  return occurrences;
}

function conflictsWithGoalTurn(previous: StoredSession): boolean {
  return previous.parent.status === 'known' || previous.ordering.status === 'known' ||
    previous.watermarks.some(item => item.dimension === 'activity') ||
    previous.unavailable.some(item => (item.dimension === 'turn' || item.dimension === 'activity' || item.dimension === 'parent') &&
      (item.reason === 'ambiguous' || item.reason === 'lost'));
}

/**
 * Recheck the observer's binding in the same transition that selects or ends the turn. A continuation
 * cannot create a session, recover a conflict, or retire a wait by selecting a newer turn. The prompt
 * hook can win the race to select it, so an end checks the actual turn history, not who selected it.
 */
function matchesContinuation(previous: StoredSession | undefined, observation: LifecycleObservation, startedAtMs: number): boolean {
  const {event, turn} = observation;
  if (!('continuation' in event)) return true;
  const {generation, previousTurnId} = event.continuation;
  if (previous === undefined || previous.generation !== generation || conflictsWithGoalTurn(previous) ||
    previous.turn.status !== 'known' || turn.status !== 'known' || turn.id === previousTurnId) return false;
  if (!previous.notices.some(notice => notice.turn.status === 'known' && notice.turn.id === previousTurnId) ||
    previous.notices.some(notice => sameTurn(notice.turn, turn)) || previous.retiredTurns.includes(turn.id)) return false;
  if (event.kind === 'turn-started') {
    // At capacity, refuse automatic selection until another turn supersedes this predecessor.
    const blocked = previous.codexInterruptedStarts ?? [];
    return blocked.length < SESSION_LIMITS.retiredTurns && !blocked.includes(turn.id) &&
      observation.observedAtMs >= startedAtMs && previous.turn.id === previousTurnId &&
      previous.activity === 'idle' && previous.attention.length === 0;
  }
  return previous.activity === 'active' && previous.turn.id === turn.id && previous.retiredTurns.at(-1) === previousTurnId;
}

// A new root may race SessionStart. A finish with a predecessor needs the stricter continuation path.
function matchesResume(previous: StoredSession | undefined, through: number, markers: readonly RetirementGuard[], marker: RetirementGuard | undefined,
  observation: LifecycleObservation, context: TransitionContext): boolean {
  const {event, turn} = observation;
  if (!('resume' in event)) return true;
  if (turn.status !== 'known' || previous && conflictsWithGoalTurn(previous)) return false;
  const start = event.resume.startedAtMs;
  if (event.kind !== 'turn-started') {
    return previous?.activity === 'active' && sameTurn(previous.turn, turn) && previous.codexResumeAtMs === start;
  }
  // At saturation, a missing marker could have been evicted. Once one expires, every
  // earlier eviction is outside the same delivery window too.
  if (markers.length >= SESSION_LIMITS.resumeMarkers) return false;
  const closed = marker?.closedResumes ?? [];
  if (!afterRetirement(start, through, context) || closed.length >= SESSION_LIMITS.retiredTurns || closed.includes(turn.id)) return false;
  if (!previous) return true;
  if (previous.notices.length !== 0 || previous.retiredTurns.length !== 0) return false;
  const idle = previous.turn.status === 'unknown' && previous.activity === 'idle';
  if (idle && previous.attention.length === 0) return true;
  const early = previous.codexEarlyRequest;
  return early?.turn === turn.id && early.atMs >= start &&
    (idle || previous.activity === 'unknown' && sameTurn(previous.turn, turn)) &&
    previous.attention.every(wait => wait.id.status === 'known' && sameTurn(wait.turn, turn));
}

function afterRetirement(at: number, through: number, context: TransitionContext): boolean {
  return at > through && at >= context.startedAtMs && at <= context.wallMs && context.wallMs - at < SESSION_LIMITS.resumeWindowMs;
}

// Retain an overtaking end without creating a session. A marker for a missing root affects only
// resume admission. In particular it must never suppress an ordinary hook, request or child.
function closeResume(state: SessionState, observation: LifecycleObservation, old: RetirementGuard | undefined, now: number): TransitionResult {
  const guard: RetirementGuard = old ? {...old, atMs: now} : {id: 'resume:' + entityOf(observation.identity), identity: observation.identity,
    atMs: now, resumeOnly: true, turns: [], keys: [], ordering: []};
  const {turn, event, observedAtMs} = observation;
  if (event.kind === 'runtime-ended') {
    if ((guard.resumeThroughMs ?? -1) >= observedAtMs) return empty(state, 'stale');
    guard.resumeThroughMs = observedAtMs;
  } else {
    const closed = guard.closedResumes ?? [];
    if (turn.status !== 'known' || closed.includes(turn.id)) return empty(state, 'stale');
    // At capacity the full list blocks every resume. Renew its deadline for each
    // further close, so none can arrive after the guard but inside its own window.
    if (closed.length < SESSION_LIMITS.retiredTurns) guard.closedResumes = [...closed, turn.id];
  }
  const guards = pruned([...state.guards.filter(item => item !== old), guard], now);
  return {...empty(state, 'applied'), guards, dueMs: expiryOf(state.sessions.values(), guards)};
}

function observe(state: SessionState, observation: LifecycleObservation, context: TransitionContext): TransitionResult {
  const {nowMs: now} = context;
  const id = entityOf(observation.identity);
  const kind = observation.event.kind;
  const previous = state.sessions.get(id);
  if (!matchesContinuation(previous, observation, context.startedAtMs)) return empty(state, 'stale');
  if (previous === undefined && kind === 'read-observed') return empty(state, 'stale');
  if (observation.observedAtMs <= context.wallMs - SESSION_LIMITS.sessionAgeMs) return empty(state, 'stale');
  const old = state.guards.find(item => item.id === id);
  const markers = state.guards.filter(item => item.resumeOnly === true);
  const marker = markers.find(item => item.id === 'resume:' + id);
  // For a delayed local SessionEnd, its receipt can follow the next activation.
  // Older guards lack the observation instant and retain the receipt cutoff.
  const through = Math.max(old?.resumeThroughMs ?? old?.atMs ?? -1, marker?.resumeThroughMs ?? -1);
  const {event, parent, turn, identity, observedAtMs} = observation;
  const localRoot = identity.provider === 'codex' && identity.client === 'local' && parent.status !== 'known';
  if (previous === undefined && kind === 'runtime-ended') {
    return localRoot && afterRetirement(observedAtMs, through, context) ?
      closeResume(state, observation, marker, now) : empty(state, 'stale');
  }
  if (guarded(observation, old)) return empty(state, 'stale');
  // Ordinary retirements are also FIFO. If full, the oldest retained receipt is
  // an upper bound on any evicted cutoff. Apply this uncertainty only to starts.
  if (!old && 'resume' in event && event.kind === 'turn-started' &&
    state.guards.length - markers.length === SESSION_LIMITS.retirements) {
    const oldest = state.guards.find(item => item.resumeOnly !== true);
    if (oldest && event.resume.startedAtMs <= oldest.atMs) return empty(state, 'stale');
  }
  if (!matchesResume(previous, through, markers, marker, observation, context)) {
    // An uncertain SDK delivery may send the matching terminal before the first start reaches the core.
    if ('resume' in event && event.kind !== 'turn-started' && afterRetirement(event.resume.startedAtMs, through, context) &&
      (!previous || previous.turn.status === 'unknown' || previous.codexEarlyRequest?.turn === (turn.status === 'known' ? turn.id : undefined) &&
        previous.activity === 'unknown')) return closeResume(state, observation, marker, now);
    return empty(state, 'stale');
  }
  if (!previous && old && localRoot && (kind === 'turn-ended' || kind === 'turn-interrupted')) {
    return closeResume(state, observation, marker, now);
  }
  // The Desktop observer forwards routed waits immediately, even when activation is still awaiting a reply.
  // No hint, unknown turn or old request can establish a new root through a retirement guard.
  const request = localRoot &&
    (event.kind === 'attention-approval' || event.kind === 'attention-input' || event.kind === 'question-continuing');
  const identified = request && turn.status === 'known' && event.attention.status === 'known' && observation.ordering.status === 'unknown';
  // A delayed session hook cannot reopen the old wait. A tie is not proof a request predates the end.
  if ((localRoot && kind === 'session-started' || identified) && observedAtMs < through) return empty(state, 'stale');
  const earlyRequest = identified && afterRetirement(observedAtMs, -1, context);
  if (previous === undefined && old !== undefined && !eligibleStart(observation) && !earlyRequest ||
    previous === undefined && parent.status === 'known' && !state.sessions.has(entityOf(parent.identity)) &&
      state.guards.some(item => item.id === entityOf(parent.identity))) return empty(state, 'stale');
  if (previous !== undefined && kind === 'runtime-ended') {
    if (oldEnd(observation, previous)) return empty(state, 'stale');
    // A turnless end can race a new activation or its request. Preserve both
    // when producer instants tie, even if another delayed hook arrived later.
    if (localRoot && observedAtMs <= Math.max(through, previous.codexResumeAtMs ?? -1,
      previous.codexEarlyRequest?.atMs ?? -1, previous.codexRequestAtMs ?? -1)) return empty(state, 'stale');
    const {removed, guards} = retireTrees(state, [id], now, observation);
    const sessions = [...state.sessions.values()].filter(session => !removed.has(session.id));
    return {
      outcome: 'applied', changed: [], removed: [...state.sessions.keys()].filter(key => removed.has(key)).map(key => ({id: key, reason: 'retired' as const})),
      guards, ended: [{family: 'session-ended', data: observed(observation, previous)}], occurrences: [], dueMs: expiryOf(sessions, guards),
    };
  }
  const full = previous === undefined && state.sessions.size >= SESSION_LIMITS.sessions;
  // A new child never makes room (Hub #807).
  if (full && parent.status === 'known') return empty(state, 'refused', 'capacity');
  if (previous === undefined && desktop(observation.identity) && archived(state, observation, context)) return empty(state, 'stale');
  const reduced = reduceSession(previous, observation, now, context.consumers, state.revision + 1);
  if (reduced.capacity === true) return empty(state, 'refused', 'capacity');
  const session = reduced.session;
  if (session === undefined) return empty(state, reduced.outcome);
  if (request) session.codexRequestAtMs = Math.max(session.codexRequestAtMs ?? -1, Math.min(observedAtMs, context.wallMs));
  if (earlyRequest && turn.status === 'known' && (!previous || previous.turn.status === 'unknown' && previous.activity === 'idle')) {
    session.codexEarlyRequest ??= {turn: turn.id, atMs: observedAtMs};
  }
  const outcome = reduced.outcome === 'ambiguous' ? 'ambiguous' : 'applied';
  // A terminal hook naming an unselected prompt can only change its own waits and private guard.
  if (reduced.attentionOnly === true) return changedOne(state, session, outcome, occurrencesOf(observation, previous, session, reduced.fresh));
  let displaced: {removed: TransitionResult['removed']; guards: readonly RetirementGuard[]} | undefined;
  if (full) {
    // Hub #807: subagent records must not crowd a new root task out for a day. Only an observation that creates a root
    // retires one finished child subtree without attention, through the ordinary retirement path, so its later events
    // other than an eligible start are stale. Roots are never displaced; without an eligible child the root is refused.
    const victim = displaceableChild(state);
    if (victim === undefined) return empty(state, 'refused', 'capacity');
    const {removed, guards} = retireTrees(state, [victim.id], now);
    displaced = {removed: [...state.sessions.keys()].filter(key => removed.has(key)).map(key => ({id: key, reason: 'retired' as const})), guards};
  }
  // Only a committed observation speaks for the host session: present sets, absent clears. A session whose parent is
  // known never carries one.
  if (session.parent.status === 'known' || observation.hostSessionId === undefined) delete session.hostSessionId;
  else session.hostSessionId = observation.hostSessionId;
  if (previous !== undefined) keepReceipt(previous, session, kind === 'read-observed');
  confirm(previous, session, observation, reduced.fresh, context.startedAtMs);
  return changedOne(state, session, outcome, occurrencesOf(observation, previous, session, reduced.fresh), displaced ?? {});
}

/** Work evidence that confirms running work (design decision 4); #1867 refines which provider events qualify. */
const QUALIFYING = new Set<LifecycleObservation['event']['kind']>(['turn-started', 'activity-observed', 'attention-resolved']);

/**
 * Keeps the work claim's restart marking true to design decision 4 after an observation. Only running work is marked.
 * Qualifying evidence on the session's current turn whose producer instant is at or after the core's start, and which
 * the reducer took as fresh lifecycle evidence rather than a repeat, confirms it; so does evidence after the start that
 * sets work running. Anything else leaves running work as it was. Work that evidence from before the start set running
 * is unconfirmed, since the core cannot tell whether it still runs: a delayed event from before a restart never
 * confirms work. Silence never marks it (Hub #1947).
 */
function confirm(previous: StoredSession | undefined, session: StoredSession, observation: LifecycleObservation, fresh: boolean, startedAtMs: number): void {
  const before = producedAt(observation) < startedAtMs;
  const starts = previous?.activity !== 'active';
  if (session.activity !== 'active') delete session.restartUnconfirmed;
  else if (!before && (starts || fresh && QUALIFYING.has(observation.event.kind) && sameTurn(observation.turn, session.turn))) delete session.restartUnconfirmed;
  else if (starts) session.restartUnconfirmed = true;
}

/** Stored fields of the work deadline a release before Hub #1947 kept: its marking and the private progress time. */
export const RETIRED_FIELDS: readonly string[] = Object.freeze(['deadlineUnconfirmed', 'progressAtMs']);

/**
 * The core's start (design decision 4): every stored session whose work is running becomes unconfirmed, in one change
 * that publishes the changed records and no occurrence. Questions, outcomes and read evidence stay as stored. A session
 * already due to expire is left to the expiry that follows. A marking on work that is not running, which only a release
 * that does not keep the marking can leave behind, is cleared in the same change. So are the work-deadline fields a
 * release before Hub #1947 stored (`RETIRED_FIELDS`): running work that release left unconfirmed for its deadline is
 * unconfirmed for the restart instead, until qualifying evidence confirms it, and its record publishes that once.
 */
function start(state: SessionState, now: number): TransitionResult {
  const changed: StoredSession[] = [];
  for (const session of state.sessions.values()) {
    if (session.lastEvidenceAtMs <= now - SESSION_LIMITS.sessionAgeMs) continue;
    const running = session.activity === 'active';
    const retired = RETIRED_FIELDS.some(field => Object.hasOwn(session, field));
    if (running === (session.restartUnconfirmed === true) && !retired) continue;
    const next = structuredClone(session);
    if (running) next.restartUnconfirmed = true;
    else delete next.restartUnconfirmed;
    for (const field of RETIRED_FIELDS) Reflect.deleteProperty(next, field);
    changed.push(next);
  }
  if (changed.length === 0) return empty(state, 'duplicate');
  const sessions = new Map(state.sessions);
  for (const session of changed) sessions.set(session.id, session);
  return {outcome: 'applied', changed, removed: [], ended: [], occurrences: [], dueMs: expiryOf(sessions.values(), state.guards)};
}

/** Whether current archive evidence covers a new Codex Desktop session or a known ancestor, including its missing topmost parent. */
function archived(state: SessionState, observation: LifecycleObservation, context: TransitionContext): boolean {
  if (context.archived === undefined) return false;
  const ancestors: Identity[] = [];
  const seen = new Set([entityOf(observation.identity)]);
  let parent = observation.parent;
  while (parent.status === 'known' && !seen.has(entityOf(parent.identity))) {
    seen.add(entityOf(parent.identity));
    ancestors.push(parent.identity);
    parent = state.sessions.get(entityOf(parent.identity))?.parent ?? {status: 'unknown'};
  }
  return context.archived(observation.identity, ancestors);
}

/**
 * Retention forgets monitoring state after a day without lifecycle evidence. It is not acknowledgment, readership,
 * success or cancellation. Guards a day old lapse with it.
 */
function expire(state: SessionState, now: number): TransitionResult {
  const gone = [...state.sessions.values()].filter(session => session.lastEvidenceAtMs <= now - SESSION_LIMITS.sessionAgeMs);
  if (gone.length === 0 && !state.guards.some(guard => guardExpiry(guard) <= now)) return empty(state, 'duplicate');
  const guards = pruned(state.guards, now);
  const sessions = [...state.sessions.values()].filter(session => !gone.includes(session));
  return {
    outcome: 'applied', changed: [], removed: gone.map(session => ({id: session.id, reason: 'expired' as const})), guards, ended: [], occurrences: [],
    dueMs: expiryOf(sessions, guards),
  };
}

/**
 * Operator approval recovery: retires the one approval marker without an attention ID that the session holds on
 * `turnId`, only while a core restart left its running work unconfirmed (design decision 10, as Hub #1947 amends it:
 * silence no longer makes work unconfirmed, so the restart marking is the only one left). No observation
 * started it, so its occurrence carries the session's current turn, the core's instant and unknown ordering.
 */
function recover(state: SessionState, id: string, turnId: string, now: number): TransitionResult {
  const previous = state.sessions.get(id);
  if (previous === undefined) return empty(state, 'refused', 'not-found');
  if (previous.turn.status !== 'known' || previous.turn.id !== turnId || previous.restartUnconfirmed !== true) return empty(state, 'refused', 'invalid-state');
  const target = (item: Attention): boolean => item.kind === 'approval' && item.id.status === 'unknown' && item.turn.status === 'known' && item.turn.id === turnId;
  if (previous.attention.filter(target).length !== 1) return empty(state, 'refused', 'invalid-state');
  const session = structuredClone(previous);
  const [cleared] = session.attention.splice(session.attention.findIndex(target), 1);
  keepReceipt(previous, session, false);
  const data: Occurrence['data'] = {session: id, identity: structuredClone(session.identity), turn: structuredClone(session.turn), observedAtMs: now,
    ordering: {status: 'unknown'}, ...(cleared === undefined ? {} : {attention: cleared}), cause: 'recovered'};
  // As agent-state reported it: an explicit recovery, which claims no provider resolution.
  return changedOne(state, session, 'ambiguous', [{family: 'attention-cleared', data}]);
}

/** Title, label, acknowledgment and read receipt: changes to one known session's metadata or outcome. */
function command(state: SessionState, input: Exclude<SessionInput, {kind: 'observation' | 'expiry' | 'recover-approval' | 'start'}>, context: TransitionContext): TransitionResult {
  const previous = state.sessions.get(input.id);
  const session = previous === undefined ? undefined : structuredClone(previous);
  switch (input.kind) {
    case 'title': {
      // Provider title evidence changes display metadata only: it cannot establish a session or refresh lifecycle evidence.
      if (previous === undefined || session === undefined || previous.parent.status === 'known' || input.observedAtMs < (previous.metadataObservedAtMs ?? 0)) return empty(state, 'stale');
      if (previous.title?.value === input.title.value && previous.title.source === input.title.source && previous.metadataObservedAtMs === input.observedAtMs) {
        return empty(state, 'duplicate');
      }
      session.title = {value: input.title.value, source: input.title.source};
      session.metadataObservedAtMs = input.observedAtMs;
      break;
    }
    case 'label':
      if (previous === undefined || session === undefined) return empty(state, 'refused', 'not-found');
      if (input.label === null) delete session.label;
      else session.label = {value: input.label, origin: 'user'};
      break;
    case 'acknowledge': {
      const notice = session?.notices.find(item => item.id === input.noticeId);
      if (previous === undefined || session === undefined || notice === undefined || !context.consumers.some(consumer => consumer.id === input.consumerId)) {
        return empty(state, 'refused', 'not-found');
      }
      if (notice.acknowledgedBy.includes(input.consumerId)) return empty(state, 'duplicate');
      notice.acknowledgedBy.push(input.consumerId);
      break;
    }
    case 'acknowledge-all': {
      // Acknowledges the session's latest notice for every configured consumer at once.
      if (previous === undefined || session === undefined) return empty(state, 'refused', 'not-found');
      const notice = session.notices.at(-1);
      if (notice?.id !== input.noticeId) return empty(state, 'refused', 'revision-conflict');
      const missing = context.consumers.filter(consumer => !notice.acknowledgedBy.includes(consumer.id));
      if (missing.length === 0) return empty(state, 'duplicate');
      notice.acknowledgedBy.push(...missing.map(consumer => consumer.id));
      break;
    }
    case 'read-receipt':
      if (previous === undefined || session === undefined) return empty(state, 'refused', 'not-found');
      session.readReceipt = structuredClone(input.receipt);
      return changedOne(state, session, 'applied');
  }
  keepReceipt(previous, session, false);
  return changedOne(state, session, 'applied');
}
