export function localDate(atMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(atMs);
}
/** First UTC instant of a local date, accounting for DST at the boundary. */
export function midnight(date: string, timeZone: string): number {
  const approximate = Date.parse(date + 'T00:00:00Z');
  let lower = approximate - 24 * 3_600_000, upper = approximate + 24 * 3_600_000;
  while (lower + 1 < upper) {
    const point = Math.floor((lower + upper) / 2);
    if (localDate(point, timeZone) < date) lower = point;
    else upper = point;
  }
  return upper;
}
