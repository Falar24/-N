const day = 86_400_000;

export function timePosition(time: number, start: number, end: number, left: number, right: number) {
  return end === start ? (left + right) / 2 : left + (time - start) / (end - start) * (right - left);
}

export function layoutTimeTicks(
  times: readonly number[], width: number, left: number, right: number,
  locale: string, measure: (label: string) => number,
) {
  if (!times.length) return [];
  const start = times[0];
  const end = times[times.length - 1];
  const longer = end - start > 90 * day;
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', ...(longer ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }),
  });
  const seen = new Set<string>();
  const candidates = times.flatMap((time, index) => {
    const label = formatter.format(time);
    if (seen.has(label)) return [];
    seen.add(label);
    // Round up and leave room for subpixel differences between canvas and SVG text.
    const half = Math.ceil(measure(label) / 2) + 2;
    if (half * 2 + 8 > width) return [];
    const tickX = timePosition(time, start, end, left, right);
    const x = Math.max(half + 4, Math.min(tickX, width - half - 4));
    return [{ label, index, tickX, x, left: x - half, right: x + half }];
  });
  const gap = 8;
  const first = candidates[0];
  if (!first) return [];
  const last = candidates.at(-1)!;
  const reserveLast = first !== last && first.right + gap <= last.left;
  const result = [first];
  for (const tick of candidates.slice(1, reserveLast ? -1 : undefined)) {
    if (result.at(-1)!.right + gap <= tick.left && (!reserveLast || tick.right + gap <= last.left)) result.push(tick);
  }
  if (reserveLast) result.push(last);
  return result;
}
