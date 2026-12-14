import { firstFreeCoord, spiralCoord } from './plot-allocator.js';

describe('spiralCoord', () => {
  it('starts at the centre, then walks ring 1', () => {
    expect(Array.from({ length: 9 }, (_, k) => spiralCoord(k))).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: -1, y: 1 },
      { x: -1, y: 0 },
      { x: -1, y: -1 },
      { x: 0, y: -1 },
      { x: 1, y: -1 },
    ]);
  });

  it.each([1, 2, 3, 6])(
    'fills ring %i completely, with no repeats, before the next ring',
    (ring) => {
      const count = (2 * ring + 1) ** 2;
      const coords = Array.from({ length: count }, (_, k) => spiralCoord(k));
      expect(new Set(coords.map((c) => `${c.x},${c.y}`)).size).toBe(count);
      for (const c of coords)
        expect(Math.max(Math.abs(c.x), Math.abs(c.y))).toBeLessThanOrEqual(
          ring,
        );
    },
  );

  it('keeps consecutive cells adjacent', () => {
    for (let k = 1; k < 400; k++) {
      const a = spiralCoord(k - 1);
      const b = spiralCoord(k);
      expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBe(1);
    }
  });

  it('refuses a negative index', () => {
    expect(() => spiralCoord(-1)).toThrow(RangeError);
  });
});

describe('firstFreeCoord', () => {
  it('gives the centre to the first plot', () => {
    expect(firstFreeCoord([])).toEqual({ x: 0, y: 0 });
  });

  it('is deterministic: the next cell of the spiral', () => {
    const occupied = Array.from({ length: 5 }, (_, k) => spiralCoord(k));
    expect(firstFreeCoord(occupied)).toEqual(spiralCoord(5));
  });

  it('reuses a demolished lot before growing', () => {
    const occupied = Array.from({ length: 9 }, (_, k) => spiralCoord(k)).filter(
      (_, k) => k !== 3,
    );
    expect(firstFreeCoord(occupied)).toEqual(spiralCoord(3));
  });

  it('can skip free cells, for retries after a concurrent allocation', () => {
    expect(firstFreeCoord([], 2)).toEqual(spiralCoord(2));
  });
});
