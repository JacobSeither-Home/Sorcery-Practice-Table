import { describe, expect, it } from 'vitest';
import { apply3, fitTilt, invert3, squareToQuad } from '../src/ui/plane';

describe('board plane', () => {
  it('inverts a perspective quad back to the unit square', () => {
    const q: [number, number][] = [[120, 40], [480, 40], [560, 400], [40, 400]]; // a trapezoid: far edge narrower
    const m = squareToQuad(q as never); const inv = invert3(m);
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5], [0.2, 0.8]]) {
      const [x, y] = apply3(m, u, v); const [u2, v2] = apply3(inv, x, y);
      expect(u2).toBeCloseTo(u, 6); expect(v2).toBeCloseTo(v, 6);
    }
    expect(apply3(m, 1, 1)).toEqual([560, 400]);
  });
  it('handles a plain scaled rectangle', () => {
    const inv = invert3(squareToQuad([[10, 20], [210, 20], [210, 120], [10, 120]]));
    const [u, v] = apply3(inv, 110, 70); expect(u).toBeCloseTo(0.5); expect(v).toBeCloseTo(0.5);
  });
  it('fits a tilted board: larger than flat, inside the box, centred', () => {
    const { scale, dy } = fitTilt(1000, 640, 1200, 640, 30, 1600);
    expect(scale).toBeGreaterThan(1); // leaning back frees height, so the board grows
    expect(dy).toBeLessThan(0); // and moves up so the projection is centred
    const t = Math.PI / 6, z = (scale * 640) / 2 * Math.sin(t), fn = 1600 / (1600 - z);
    expect(scale * 1000 * fn).toBeLessThanOrEqual(1200.01); // the near edge fits the width
  });
});
