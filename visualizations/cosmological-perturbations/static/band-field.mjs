// A finite sample of an isotropic Gaussian field. All coordinates and inverse
// wavenumbers use comoving Mpc. The scalar field is in units of sqrt(A_s).
import { frame, dot, TAU } from "./physics.mjs";

// Orthonormal plane coordinates. At zero inclination and azimuth, (u,v)=(x,y).
export function sliceFrame(theta = 0, phi = 0) {
  const t = (theta * Math.PI) / 180,
    p = (phi * Math.PI) / 180;
  return {
    u: [Math.cos(t) * Math.cos(p), Math.cos(t) * Math.sin(p), -Math.sin(t)],
    v: [-Math.sin(p), Math.cos(p), 0],
    n: [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)],
  };
}
const xy = sliceFrame();
export function slicePoint(basis, u, v, offset) {
  return basis.n.map((n, i) => basis.u[i] * u + basis.v[i] * v + n * offset);
}

function randomSequence(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleBand({ low, high, bins, directions, seed, tilt, smoothing = 0 }) {
  const random = randomSequence(seed);
  const shell = low === high;
  if (shell) bins = 1;
  const dlog = Math.log(high / low) / bins;
  return Array.from({ length: bins }, (_, i) => {
    const k = low * Math.exp((i + 0.5) * dlog);
    const variance = (shell ? 1 : dlog * (k / 0.05) ** tilt) * Math.exp(-((smoothing * k) ** 2));
    const modes = Array.from({ length: directions }, () => {
      const mu = 2 * random() - 1,
        phi = TAU * random(),
        r = Math.sqrt(1 - mu * mu);
      const axis = [r * Math.cos(phi), r * Math.sin(phi), mu];
      const amplitude = Math.sqrt((-2 * Math.log(1 - random()) * variance) / directions);
      const phase = TAU * random(),
        psi = TAU * random(),
        { south, east } = frame(axis);
      const tensorZZ =
        (south[2] ** 2 - east[2] ** 2) * Math.cos(psi) + 2 * south[2] * east[2] * Math.sin(psi);
      return { axis, phase, amplitude, tensorZZ, south, east, psi };
    });
    return { k, variance, modes };
  });
}

// Select the Fourier quadrature appropriate to the plotted component.
function component(w, key, basis) {
  if (key === "h_plus" || key === "h_cross") {
    const su = dot(w.south, basis.u),
      sv = dot(w.south, basis.v),
      eu = dot(w.east, basis.u),
      ev = dot(w.east, basis.v);
    const c = Math.cos(w.psi),
      s = Math.sin(w.psi);
    const plus = (c * (su * su - eu * eu - sv * sv + ev * ev)) / 2 + s * (su * eu - sv * ev);
    const cross = c * (su * sv - eu * ev) + s * (su * ev + eu * sv);
    return [w.amplitude * (key === "h_plus" ? plus : cross), 0];
  }
  if (key.startsWith("v_")) return [w.amplitude * w.axis[key === "v_y" ? 1 : 0], -Math.PI / 2];
  return [w.amplitude * (key === "h" ? w.tensorZZ : 1), 0];
}

export function pointPatterns(band, key, x, y, z, basis = xy) {
  return band.map(({ k, modes }) =>
    modes.reduce((sum, w) => {
      const [amp, offset] = component(w, key, basis);
      return sum + amp * Math.cos(k * (w.axis[0] * x + w.axis[1] * y + w.axis[2] * z) + w.phase + offset);
    }, 0),
  );
}

export function slicePatterns(band, key, half, z, size, basis = xy) {
  // Separate x and y phases. Trigonometric evaluations scale with the side
  // length instead of the pixel count. Patterns are reused across epochs.
  const step = (2 * half) / (size - 1);
  return band.map(({ k, modes }) => {
    const values = new Float32Array(size * size);
    const cx = new Float64Array(size),
      sx = new Float64Array(size);
    for (const w of modes) {
      const [amp, offset] = component(w, key, basis);
      const kx = k * dot(w.axis, basis.u),
        ky = k * dot(w.axis, basis.v),
        kz = k * dot(w.axis, basis.n);
      for (let i = 0; i < size; i++) {
        const px = kx * (i * step - half) + kz * z + w.phase + offset;
        cx[i] = amp * Math.cos(px);
        sx[i] = amp * Math.sin(px);
      }
      for (let j = 0; j < size; j++) {
        const py = ky * (j * step - half),
          cy = Math.cos(py),
          sy = Math.sin(py),
          base = j * size;
        for (let i = 0; i < size; i++) values[base + i] += cx[i] * cy - sx[i] * sy;
      }
    }
    return values;
  });
}

export function bandTransfers(band, ks, table, nt) {
  return band.map(({ k }) => {
    let hi = ks.findIndex((v) => v >= k);
    if (hi < 0) hi = ks.length - 1;
    const lo = Math.max(0, hi - 1),
      f = hi === lo ? 0 : Math.log(k / ks[lo]) / Math.log(ks[hi] / ks[lo]);
    return Float64Array.from({ length: nt }, (_, t) => {
      const a = table[lo * nt + t],
        b = table[hi * nt + t];
      return a + (b - a) * f;
    });
  });
}

export function evolveSlice(patterns, transfers, it) {
  const result = new Float32Array(patterns[0].length);
  for (let b = 0; b < patterns.length; b++) {
    const factor = transfers[b][it],
      spatial = patterns[b];
    for (let i = 0; i < result.length; i++) result[i] += factor * spatial[i];
  }
  return result;
}

// Isotropic ensemble variances of a scalar, v_x, h_zz and in-plane TT projections.
// The absolute normalization is independent of the displayed plane and includes
// the spectral bandwidth and smoothing already present in each bin's variance.
export function bandColorLimits(band, transfers, key) {
  const projection = key.startsWith("v_")
    ? 1 / 3
    : key === "h"
      ? 4 / 15
      : ["h_plus", "h_cross"].includes(key)
        ? 1 / 5
        : 1;
  return Float64Array.from(transfers[0], (_, t) => {
    let variance = 0;
    for (let b = 0; b < band.length; b++) variance += band[b].variance * transfers[b][t] ** 2;
    return 3 * Math.sqrt(variance * projection);
  });
}
