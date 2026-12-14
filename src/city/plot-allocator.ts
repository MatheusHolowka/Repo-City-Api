export interface GridCoord {
  x: number;
  y: number;
}

/**
 * The k-th cell (0-based) of a square spiral around (0, 0): the centre, then
 * ring 1 counter-clockwise from (1, 0), then ring 2, … Every cell of a ring
 * comes before any cell of the next, so the city grows outwards evenly.
 */
export function spiralCoord(k: number): GridCoord {
  if (!Number.isSafeInteger(k) || k < 0)
    throw new RangeError(`invalid spiral index ${k}`);
  if (k === 0) return { x: 0, y: 0 };
  const ring = Math.ceil((Math.sqrt(k + 1) - 1) / 2);
  const t = k - (2 * ring - 1) ** 2; // 0 … 8·ring − 1
  const side = 2 * ring;
  if (t < side) return { x: ring, y: -ring + 1 + t };
  if (t < 2 * side) return { x: ring - 1 - (t - side), y: ring };
  if (t < 3 * side) return { x: -ring, y: ring - 1 - (t - 2 * side) };
  return { x: -ring + 1 + (t - 3 * side), y: -ring };
}

/** The first free cell along the spiral: demolished lots are reused before the city grows. */
export function firstFreeCoord(
  occupied: Iterable<GridCoord>,
  skip = 0,
): GridCoord {
  const taken = new Set<string>();
  for (const { x, y } of occupied) taken.add(`${x},${y}`);
  let skipped = 0;
  for (let k = 0; ; k++) {
    const coord = spiralCoord(k);
    if (taken.has(`${coord.x},${coord.y}`)) continue;
    if (skipped++ < skip) continue;
    return coord;
  }
}
