import {activityOf, type Association, type LabelInput, type LabelSummary, type LabelView, type MapSelection, type Posture, type Purpose} from '../activity/contract.js';

export const activities: Record<LabelInput['activity'], string> = {
  stationary: 'Staying in place', passing: 'Passing through', visiting: 'Visiting', preparing: 'Preparing food',
  cooking: 'Cooking', 'cooking-wait': 'Waiting for food to cook', waiting: 'Waiting', cleaning: 'Cleaning',
};
export const postures: Record<Posture, string> = {unknown: 'Unspecified', sitting: 'Sitting', standing: 'Standing', other: 'Other'};
export const people: Record<Exclude<Association, 'assumed-owner'>, string> = {
  anonymous: 'Unknown', 'confirmed-owner': 'Me', other: 'Someone else', 'one-human': 'One person, unidentified',
};
export const purposes: Record<Purpose, string> = {calibration: 'Calibration', evaluation: 'Independent test'};

export function duration(ms: number): string {
  if (ms > 0 && ms < 1000) return '<1s';
  const total = Math.floor(ms / 1000), hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
  return [hours > 0 && String(hours) + 'h', minutes > 0 && String(minutes) + 'm', String(total % 60) + 's'].filter(Boolean).join(' ');
}

/** Parse the displayed decimal without rounding a fraction of a millisecond. */
export function marginMs(text: string): number | undefined {
  const match = /^(\d{1,5})(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) return undefined;
  const ms = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return ms <= 86_400_000 ? ms : undefined;
}

export function localInput(at: number): string {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23);
}

/** Preserve the original instant in a repeated hour. Refuse new ambiguous or nonexistent local times. */
export function instant(text: string, original?: number): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(text)) return undefined;
  const normalized = (text.length === 16 ? text + ':00' : text).padEnd(19, '0');
  const padded = normalized.length === 19 ? normalized + '.000' : normalized.padEnd(23, '0');
  if (original !== undefined && localInput(original) === padded) return original;
  const value = new Date(text).getTime();
  if (!Number.isFinite(value) || localInput(value) !== padded) return undefined;
  const change = new Date(value + 86_400_000).getTimezoneOffset() - new Date(value).getTimezoneOffset();
  return change > 0 && localInput(value + change * 60_000) === padded ? undefined : value;
}

export function sameMap(a: MapSelection, b: MapSelection | null): boolean {
  return !!b && a.planId === b.planId && a.floorId === b.floorId && a.zoneRevision === b.zoneRevision;
}
export function draft(view: LabelView, selection: MapSelection, row?: LabelSummary): LabelInput {
  if (row) {
    const {planId, floorId, zoneRevision} = row.evidence;
    selection = {planId, floorId, zoneRevision};
  }
  return {action: 'label', id: row?.id ?? crypto.randomUUID(), expectedRevision: row?.revision ?? 0, selection,
    zoneId: row?.location.zoneId ?? view.zones[0]?.zoneId ?? '', activity: row ? activityOf(row) : 'stationary',
    posture: row?.posture ?? 'unknown', association: row?.association === 'assumed-owner' ? 'anonymous' : row?.association ?? 'anonymous',
    fromAtMs: row?.fromAtMs ?? 0, toAtMs: row?.toAtMs ?? 0, uncertaintyMs: row?.label.uncertaintyMs ?? 0,
    purpose: row?.label.purpose ?? 'calibration'};
}
