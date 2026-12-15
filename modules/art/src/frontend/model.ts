import type {ArtComposition, ArtDisplayTarget, ArtJobTarget, ArtOutcome, ArtRendition, ArtSelection, ArtTarget, ArtworkSummary} from '@jimmie-potts/event-contracts/v2/art-state';
import {usableArtComposition} from '@jimmie-potts/sdk/frontend';
import type {ArtShowSurface} from '@jimmie-potts/event-contracts/v2/art-show';
import type {OperationRecord} from '@jimmie-potts/event-contracts/v2/families';

export const CATALOG_PAGE_SIZE = 6;
export const ART_TARGETS: readonly ArtTarget[] = ['ui', 'tidbyt', 'pixoo'];
export const TARGET_LABELS: Readonly<Record<ArtTarget, string>> = {ui: 'Browser', tidbyt: 'Tidbyt', pixoo: 'Pixoo'};
const outcomes: readonly ArtOutcome[] = ['succeeded', 'partial', 'failed', 'uncertain', 'rejected', 'cancelled'];
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const number = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const member = <T extends string>(value: unknown, values: readonly T[]): value is T => typeof value === 'string' && values.some(item => item === value);
const identity = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const nullableIdentity = (value: unknown): value is string | null => value === null || identity(value);
export const paletteOf = (value: unknown): string[] | undefined => Array.isArray(value) && value.length <= 8 && value.every((color: unknown): color is string => typeof color === 'string' && /^#[0-9A-F]{6}$/.test(color)) ? value : undefined;

function renditionOf(value: unknown): ArtRendition | undefined {
  if (!object(value) || !digest(value.renditionId) || !number(value.width, 1, 4096) || !number(value.height, 1, 4096)
    || !number(value.frames, 1, 64) || !number(value.durationMs, 0, 60_000) || !number(value.bytes, 1, 16_777_216)
    || !member(value.format, ['png', 'gif', 'webp'] as const) || value.ref !== `rendition.${value.renditionId}`) return undefined;
  return {renditionId: value.renditionId, width: value.width, height: value.height, frames: value.frames, durationMs: value.durationMs,
    format: value.format, bytes: value.bytes, ref: value.ref};
}
function compositionOf(value: unknown): ArtComposition | undefined {
  if (!object(value) || !member(value.target, ART_TARGETS) || !(value.compositionId === null || digest(value.compositionId))
    || !member(value.outcome, outcomes) || !member(value.motion, ['still', 'gif', 'local'] as const)
    || !Array.isArray(value.renditions) || value.renditions.length > 4) return undefined;
  const renditions = value.renditions.map(renditionOf);
  if (!renditions.every((item): item is ArtRendition => item !== undefined)) return undefined;
  return {target: value.target, compositionId: value.compositionId, outcome: value.outcome, motion: value.motion, renditions};
}
/** A private content response has no envelope. Admit only the bounded fields this frontend consumes. */
export function artworkOf(value: unknown): ArtworkSummary | undefined {
  if (!object(value) || !identity(value.artworkId) || !number(value.createdAtMs, 0, Number.MAX_SAFE_INTEGER) || typeof value.favorite !== 'boolean'
    || !(value.feedback === null || member(value.feedback, ['more', 'less', 'dismiss'] as const)) || !nullableIdentity(value.variationOf)
    || !object(value.provenance) || !member(value.provenance.generatedBy, ['openai', 'local'] as const) || value.provenance.factual !== false
    || !Array.isArray(value.compositions) || value.compositions.length > 3) return undefined;
  const palette = paletteOf(value.palette), compositions = value.compositions.map(compositionOf);
  if (palette === undefined || !compositions.every((item): item is ArtComposition => item !== undefined)
    || new Set(compositions.map(item => item.target)).size !== compositions.length) return undefined;
  return {artworkId: value.artworkId, createdAtMs: value.createdAtMs, favorite: value.favorite, feedback: value.feedback, variationOf: value.variationOf,
    palette, provenance: {generatedBy: value.provenance.generatedBy, factual: false}, compositions};
}
export type CatalogPage = {artworks: ArtworkSummary[]; nextAfter: number | null};
export function catalogOf(value: unknown): CatalogPage {
  if (!object(value) || !Array.isArray(value.artworks) || value.artworks.length > CATALOG_PAGE_SIZE
    || !(value.nextAfter === null || number(value.nextAfter, 1, Number.MAX_SAFE_INTEGER))) throw new Error('invalid-catalog');
  const artworks = value.artworks.map(artworkOf);
  if (!artworks.every((item): item is ArtworkSummary => item !== undefined) || new Set(artworks.map(item => item.artworkId)).size !== artworks.length) throw new Error('invalid-catalog');
  return {artworks, nextAfter: value.nextAfter};
}
export type BrowserArt = {artwork: ArtworkSummary; compositionId: string; rendition: ArtRendition};
export function browserArt(artwork: ArtworkSummary, compact = false): BrowserArt | undefined {
  const composition = artwork.compositions.find(item => item.target === 'ui' && item.outcome === 'succeeded' && item.motion === 'still');
  if (composition === undefined || composition.compositionId === null) return undefined;
  const renditions = composition.renditions.filter(item => item.frames === 1 && item.durationMs === 0 && (item.format === 'png' || item.format === 'webp')).sort((a, b) => a.width - b.width);
  const rendition = compact ? renditions[0] : renditions.at(-1);
  return rendition === undefined ? undefined : {artwork, compositionId: composition.compositionId, rendition};
}
export type GalleryArt = BrowserArt & {preview?: {target: ArtDisplayTarget; local: boolean}};
/** A saved panel frame is a Gallery preview only. Never substitute it for a broken browser rendition. */
export function galleryArt(artwork: ArtworkSummary, compact = false): GalleryArt | undefined {
  if (artwork.compositions.some(item => item.target === 'ui')) return browserArt(artwork, compact);
  for (const target of ['pixoo', 'tidbyt'] as const) {
    const composition = usableArtComposition(artwork, target);
    if (composition === undefined || composition.compositionId === null) continue;
    const rendition = composition.renditions.find(item => item.width === 64 && item.height === (target === 'pixoo' ? 64 : 32)
      && (item.format === 'gif' || item.format === 'png'));
    if (rendition !== undefined) return {artwork, compositionId: composition.compositionId, rendition,
      preview: {target, local: composition.motion === 'local'}};
  }
  return undefined;
}

export function latestGalleryArt(artworks: readonly ArtworkSummary[]): ArtworkSummary | undefined {
  return latestBrowserArt(artworks) ?? artworks.filter(item => item.feedback !== 'dismiss' && galleryArt(item) !== undefined)
    .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
}

export function latestBrowserArt(artworks: readonly ArtworkSummary[]): ArtworkSummary | undefined {
  return [...artworks].filter(artwork => artwork.feedback !== 'dismiss' && browserArt(artwork) !== undefined).sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
}
/** A selection names one usable browser composition, never a substitute from the collection. */
export function selectedBrowserArtwork(value: unknown, selection: ArtSelection): ArtworkSummary | undefined {
  const artwork = artworkOf(value);
  return artwork?.artworkId === selection.artworkId && browserArt(artwork)?.compositionId === selection.compositionId ? artwork : undefined;
}
export const money = (micros: number): string => new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4}).format(micros / 1_000_000);
export const reasonText: Readonly<Record<string, string>> = {
  'no-key': 'Provider is not configured', unsupported: 'Provider cannot draw this composition', 'unknown-price': 'No verified price is available',
  'monthly-ceiling': 'Monthly allowance reached', 'daily-pace': 'Automatic daily allowance reached', 'loop-guard': 'Automatic call limit reached',
  moderation: 'Provider declined this request', 'provider-refused': 'Provider refused the call', 'invalid-output': 'Provider returned unusable artwork',
  'preview-refused': 'The image route refused this request', 'lost-response': 'Response lost; reserved spend remains uncertain',
  restart: 'Runtime restarted; no request was repeated', cancelled: 'Cancelled; already sent work may remain spent', storage: 'Artwork could not be saved',
};

const providerRefusal: Readonly<Record<string, string>> = {
  unauthenticated: 'The image provider rejected the credentials',
  forbidden: 'The image provider denied access',
  capacity: 'The image provider reported a rate or quota limit',
  'invalid-request': 'The image provider rejected the request as invalid',
  'not-found': 'The image provider could not find the requested resource',
  'too-large': 'The image provider rejected the request size',
};

/** A successful display fallback retains the reason the provider could not supply its image. */
export function targetResult(target: ArtJobTarget): string {
  const {outcome, reason, code} = target;
  const result = `${TARGET_LABELS[target.target]}: ${outcome}`;
  if (reason === null) return result;
  const local = outcome === 'succeeded' && target.target !== 'ui' ? ' locally' : '';
  const detail = reason === 'provider-refused' && code !== null ? providerRefusal[code] ?? `Provider refused the call (${code})`
    : reasonText[reason] ?? 'Unavailable';
  return `${result}${local} (${detail})`;
}

/** A configured display an owner show can name, from the core's `/api/v2/automation/art/targets` read. */
export type ShowTarget = {target: string; kind: 'pixoo' | 'tidbyt'};
export function showTargetsOf(value: unknown): ShowTarget[] {
  if (!object(value) || value.schema !== 'automation/2.0' || !Array.isArray(value.targets) || value.targets.length > 16) throw new Error('invalid-targets');
  const targets = value.targets.map((item: unknown): ShowTarget | undefined => object(item) && typeof item.target === 'string'
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.target) && item.target.length <= 128
    && member(item.kind, ['pixoo', 'tidbyt'] as const) ? {target: item.target, kind: item.kind} : undefined);
  if (!targets.every((item): item is ShowTarget => item !== undefined) || new Set(targets.map(item => item.target)).size !== targets.length) throw new Error('invalid-targets');
  return targets.filter(item => item.target !== 'browser');
}
export const surfaceLabel = (target: string, targets: readonly ShowTarget[]): string => {
  if (target === 'browser') return 'Browser';
  const kind = targets.find(item => item.target === target)?.kind;
  return kind === undefined ? target : `${TARGET_LABELS[kind]} · ${target}`;
};
/** The surfaces of `chosen` for which this artwork holds a usable composition, in the order chosen. */
export function showableSurfaces(artwork: ArtworkSummary, chosen: readonly string[], targets: readonly ShowTarget[]): string[] {
  const usable = (kind: ArtTarget): boolean => usableArtComposition(artwork, kind) !== undefined;
  return chosen.filter(target => target === 'browser' ? usable('ui') : targets.some(item => item.target === target && usable(item.kind)));
}
type ShowOperation = Pick<OperationRecord, 'requestId' | 'family' | 'status' | 'result' | 'evidence' | 'error' | 'requestedBy'>;
const coreRecord = (operations: readonly ShowOperation[], requestId: string, family: string): ShowOperation | undefined =>
  operations.find(item => item.requestId === requestId && item.family === family && item.requestedBy === 'bunny/core');
const stepText = (operation: ShowOperation, done: string): string => {
  if (operation.status === 'sent' || operation.status === 'accepted') return 'in progress';
  if (operation.status === 'completed' && operation.result === 'succeeded') return done;
  if (operation.status === 'completed' && operation.result === 'failed' || operation.status === 'rejected' || operation.status === 'expired')
    return `failed${operation.error === undefined ? '' : ` (${operation.error.code})`}`;
  return 'uncertain; it was not sent again';
};
/**
 * What the core's records say about one surface of a show. Transmission is never presented as display: a Pixoo or
 * Tidbyt moment that succeeded was sent, and a browser selection that succeeded was saved, not seen rendered.
 */
export function surfaceText(surface: ArtShowSurface, operations: readonly ShowOperation[], settled: boolean): string {
  if (surface.kind === 'browser') {
    const present = coreRecord(operations, surface.presentRequestId, 'art-auto');
    return present === undefined ? settled ? 'Not sent. Recent automation attempts on the Automation page give the reason.' : 'Waiting for the common start.'
      : `Browser selection ${stepText(present, 'saved; rendering is not confirmed')}.`;
  }
  const prepare = coreRecord(operations, surface.prepareRequestId, 'art-auto'), moment = coreRecord(operations, surface.momentRequestId, 'moment-play');
  if (moment !== undefined) return `Appearance ${stepText(moment, moment.evidence === 'observed' ? 'shown, as the display reported' : 'transmitted; the panel was not observed')}.`;
  if (prepare !== undefined && !settled) return `Preparation ${stepText(prepare, 'ready; waiting for the appearance')}.`;
  if (prepare !== undefined) return `Preparation ${stepText(prepare, 'succeeded')}; no appearance was sent. Recent automation attempts give the reason.`;
  return settled ? 'Not sent. Recent automation attempts on the Automation page give the reason.' : 'Waiting for preparation.';
}
