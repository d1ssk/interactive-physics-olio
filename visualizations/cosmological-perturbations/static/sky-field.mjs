// Real spherical harmonics scaled so that their order-l inner product is P_l(a·n).
// This addition theorem lets one sum Fourier modes before rasterizing the sky.
import { dot, frame } from "./physics.mjs";
export const skyOrder = 8,
  skySize = (skyOrder + 1) ** 2;
const norm = new Float64Array(skySize);
for (let l = 0; l <= skyOrder; l++) {
  let ratio = 1;
  for (let m = 0; m <= l; m++) {
    if (m) ratio /= (l - m + 1) * (l + m);
    norm[l * l + l + m] = Math.sqrt((m ? 2 : 1) * ratio);
  }
}
export function scalarBasis(n) {
  const out = new Float64Array(skySize),
    z = n[2],
    s = Math.hypot(n[0], n[1]),
    phi = Math.atan2(n[1], n[0]);
  let diagonal = 1;
  for (let m = 0; m <= skyOrder; m++) {
    if (m) diagonal *= -(2 * m - 1) * s;
    const c = Math.cos(m * phi),
      sin = Math.sin(m * phi);
    let prev = 0,
      p = diagonal;
    for (let l = m; l <= skyOrder; l++) {
      const i = l * l + l,
        v = norm[i + m] * p;
      out[i + m] = v * c;
      if (m) out[i - m] = v * sin;
      [prev, p] = [p, ((2 * l + 1) * z * p - (l + m) * prev) / (l - m + 1)];
    }
  }
  return out;
}
// The trace-free covariant Hessian of P_l projects scalar E into screen Q,U.
// Centered geodesic differences also work at the coordinate poles.
export function screenBasis(n) {
  const { south, east } = frame(n),
    h = 0.0002;
  function second(d) {
    const sides = [-1, 1].map((sign) =>
      scalarBasis(n.map((v, i) => Math.cos(h) * v + sign * Math.sin(h) * d[i])),
    );
    return sides[0].map((v, i) => v + sides[1][i]);
  }
  const a = second(south),
    b = second(east);
  const c = second(south.map((v, i) => (v + east[i]) * Math.SQRT1_2)),
    d = second(south.map((v, i) => (v - east[i]) * Math.SQRT1_2));
  const q = new Float64Array(skySize),
    u = new Float64Array(skySize);
  for (let l = 2; l <= skyOrder; l++) {
    const scale = 1 / (h * h * Math.sqrt((l - 1) * l * (l + 1) * (l + 2)));
    for (let i = l * l; i < (l + 1) ** 2; i++) {
      q[i] = (a[i] - b[i]) * scale;
      u[i] = (c[i] - d[i]) * scale;
    }
  }
  return [scalarBasis(n), q, u];
}
export function bandSkyGeometry(band, point) {
  return band.map(({ k, modes }) => {
    const out = new Float64Array(skySize);
    for (const mode of modes) {
      const basis = scalarBasis(mode.axis),
        phase = k * dot(mode.axis, point) + mode.phase;
      for (let l = 0; l <= skyOrder; l++) {
        const factor = mode.amplitude * Math.cos(phase - (l * Math.PI) / 2);
        for (let i = l * l; i < (l + 1) ** 2; i++) out[i] += factor * basis[i];
      }
    }
    return out;
  });
}

// Twice the angular rms for a band, or its position-independent radial envelope.
export function skyScaleHistory(channels, nt, band, rows, envelopes) {
  const variance = { T: new Float64Array(nt), E: new Float64Array(nt) };
  channels.forEach(({ kind, l, factor, table }, j) => {
    const weight = factor ** 2 / (2 * l + 1);
    for (let t = 0; t < nt; t++) {
      let sum = 0;
      if (band) {
        for (let b = 0; b < band.length; b++) sum += band[b].variance * rows[j][b][t] ** 2;
      } else {
        for (let k = 0; k < envelopes[j].length; k++)
          sum += envelopes[j][k] * Math.abs(table[k * nt + t]);
        sum *= sum;
      }
      variance[kind][t] += weight * sum;
    }
  });
  const history = {};
  for (const kind of ["T", "E"]) history[kind] = variance[kind].map(v => 2 * Math.sqrt(v));
  return { ...history, fixedT: Math.max(...history.T), fixedE: Math.max(...history.E) };
}
