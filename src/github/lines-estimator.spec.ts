import { DEFAULT_BYTES_PER_LINE, estimateLines } from './lines-estimator.js';

describe('estimateLines', () => {
  it('is 0 for a repository without code', () => {
    expect(estimateLines([])).toBe(0);
  });

  it('divides each language by its own bytes per line', () => {
    expect(estimateLines([{ name: 'Go', bytes: 2800 }])).toBe(100);
    expect(
      estimateLines([
        { name: 'CSS', bytes: 2400 },
        { name: 'Go', bytes: 2800 },
      ]),
    ).toBe(200);
  });

  it('falls back to the default for unknown languages', () => {
    expect(
      estimateLines([{ name: 'Zig', bytes: DEFAULT_BYTES_PER_LINE * 10 }]),
    ).toBe(10);
  });

  it('ignores zero or negative sizes', () => {
    expect(
      estimateLines([
        { name: 'Go', bytes: 0 },
        { name: 'Go', bytes: -5 },
      ]),
    ).toBe(0);
  });
});
