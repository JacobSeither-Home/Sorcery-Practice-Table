/** The realm's plane on screen. In the perspective view the board is tilted in 3D, so a screen point no longer
 *  maps to the board by a plain offset and scale. These helpers read where the board's four corners land on
 *  screen (from four zero-size markers at the corners of the .mat) and invert that projection, which is exact
 *  for any flat transform of the board: a tilt with perspective, a scale, a shake. */

type P = [number, number];

/** Projective map from the unit square to a quad (Heckbert's square-to-quad), as a 3×3 row-major matrix. */
export function squareToQuad(q: [P, P, P, P]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q; // corners in order: (0,0) (1,0) (1,1) (0,1)
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0, 1];
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

export function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

export function apply3(m: number[], x: number, y: number): P {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** A function from a screen point to the board's own layout pixels (0,0 at the board's top-left corner, as if it
 *  were flat and unscaled), or null when the board has no corner markers. */
export function screenToMat(mat: HTMLElement): ((x: number, y: number) => P) | null {
  const ks = ['tl', 'tr', 'br', 'bl'].map((k) => mat.querySelector<HTMLElement>(`:scope > .mat-corner.${k}`));
  if (ks.some((k) => !k)) return null;
  const q = ks.map((k) => { const r = k!.getBoundingClientRect(); return [r.left, r.top] as P; }) as [P, P, P, P];
  const inv = invert3(squareToQuad(q)); const W = mat.offsetWidth, H = mat.offsetHeight;
  return (x, y) => { const [u, v] = apply3(inv, x, y); return [u * W, v * H]; };
}

/** The tilt that fits a W×H board into an aW×aH screen box when it leans back by `deg` under a perspective of
 *  `P` pixels, rotating about its centre: the largest scale whose projection fits, and the shift that centres it.
 *  The near (bottom) edge comes forward and grows; the far edge recedes. */
export function fitTilt(W: number, H: number, aW: number, aH: number, deg: number, P: number): { scale: number; dy: number } {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
  const shape = (s: number) => {
    const a = (s * H) / 2 * c, z = (s * H) / 2 * sn;
    if (z >= P * 0.95) return null;
    const fn = P / (P - z), ff = P / (P + z);
    const dy = (a * (ff - fn)) / (fn + ff); // shifts the board up so its projection is centred
    return { dy, w: s * W * fn, h: (a + dy) * fn - (-a + dy) * ff };
  };
  let lo = 0.3, hi = 3;
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; const r = shape(m); if (r && r.w <= aW && r.h <= aH) lo = m; else hi = m; }
  return { scale: lo, dy: shape(lo)?.dy ?? 0 };
}
