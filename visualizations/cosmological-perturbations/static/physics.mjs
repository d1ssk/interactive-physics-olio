// Angular conventions follow Hu & White. Real fields are Re[A exp(i k·x)].
export const TAU = 2 * Math.PI;
export const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a) => a.map((x) => x / Math.hypot(...a));
export function frame(n) {
  const ref = Math.abs(n[2]) < 0.999999 ? [0, 0, 1] : [0, 1, 0];
  const east = unit(cross(ref, n));
  return { east, south: cross(east, n) };
}
// Spin-2 projection of a scalar wave's quadrupole onto the observer's screen.
export function scalarStokesProjection(axis, screen) {
  const a = dot(axis, screen.south), b = dot(axis, screen.east);
  return [a * a - b * b, 2 * a * b];
}
export function photonDirection(polar, azimuth) {
  const th = (polar * Math.PI) / 180,
    ph = (azimuth * Math.PI) / 180;
  return [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
}
export function planeWave(index = 0, azimuth = 0, elevation = 0) {
  const az = (azimuth * Math.PI) / 180,
    tilt = (elevation * Math.PI) / 180;
  return {
    axis: [Math.cos(az) * Math.cos(tilt), Math.sin(az) * Math.cos(tilt), Math.sin(tilt)],
    e1: [Math.cos(az) * Math.sin(tilt), Math.sin(az) * Math.sin(tilt), -Math.cos(tilt)],
    e2: [-Math.sin(az), Math.cos(az), 0],
    index,
    ratio: 1,
    offset: 0,
    weight: 1,
  };
}
export function phase(wave, x, y, z = 0) {
  return TAU * wave.ratio * (wave.axis[0] * x + wave.axis[1] * y + wave.axis[2] * z) + wave.offset;
}
// Phase of (-i)^ell exp(i phi), shared by the real-space factor and angular basis.
export function multipolePhase(l, phi) {
  return phi - l * Math.PI / 2;
}
export function legendre(l, mu) {
  let previous = 0,
    current = 1;
  for (let j = 1; j <= l; j++)
    [previous, current] = [current, ((2 * j - 1) * mu * current - (j - 1) * previous) / j];
  return current;
}
const factorial = [1];
for (let n = 1; n <= 20; n++) factorial.push(n * factorial[n - 1]);
function choose(n, r) {
  return r < 0 || r > n ? 0 : factorial[n] / (factorial[r] * factorial[n - r]);
}

// Polar part of sqrt(4pi/(2l+1)) times the Hu–White spin harmonic.
export function polarHarmonic(s, l, m, mu) {
  if (l < Math.abs(s) || l < Math.abs(m)) return 0;
  if (!s && !m) return legendre(l, mu);
  const ch = Math.sqrt(Math.max(0, (1 + mu) / 2)),
    sh = Math.sqrt(Math.max(0, (1 - mu) / 2));
  let sum = 0;
  for (let r = 0; r <= l - s; r++) {
    const bin = choose(l - s, r) * choose(l + s, r + s - m);
    if (!bin) continue;
    const p = 2 * r + s - m;
    sum += bin * ((l - r - s) % 2 ? -1 : 1) * sh ** (2 * l - p) * ch ** p;
  }
  return sum * Math.sqrt((factorial[l + m] * factorial[l - m]) / (factorial[l + s] * factorial[l - s]));
}
// Geometry for a single photon direction, independent of position and epoch.
// The returned vectors give the cosine/sine coefficients of T, Q, U in a common screen basis.
export function angularKernel(n, w, m, orders, kind) {
  const mu = Math.max(-1, Math.min(1, dot(n, w.axis)));
  const az = Math.atan2(dot(n, w.e2), dot(n, w.e1));
  const screen = frame(n);
  // e_theta of the wave-aligned basis points away from its north pole.
  const local =
    Math.abs(mu) < 1 - 1e-12
      ? unit(n.map((v, i) => mu * v - w.axis[i]))
      : w.e1.map((v, i) => mu * (Math.cos(az) * v + Math.sin(az) * w.e2[i]));
  const c = dot(local, screen.south),
    s = dot(local, screen.east);
  const c2 = c * c - s * s,
    s2 = 2 * s * c;
  return orders.map((l) => {
    const angle = multipolePhase(l, m * az);
    const a = Math.cos(angle),
      b = -Math.sin(angle);
    if (kind === "T") {
      const t = polarHarmonic(0, l, m, mu);
      return [t * a, t * b, 0, 0, 0, 0];
    }
    const plus = polarHarmonic(2, l, m, mu),
      minus = polarHarmonic(-2, l, m, mu);
    const even = (plus + minus) / 2,
      odd = (plus - minus) / 2;
    // E: Q=even*Z, U=-i*odd*Z. B: Q=i*odd*Z, U=even*Z.
    const qu =
      kind === "E" ? [even * a, even * b, -odd * b, odd * a] : [odd * b, -odd * a, even * a, even * b];
    return [
      0,
      0,
      c2 * qu[0] - s2 * qu[2],
      c2 * qu[1] - s2 * qu[3],
      s2 * qu[0] + c2 * qu[2],
      s2 * qu[1] + c2 * qu[3],
    ];
  });
}
export function weightedKernel(rows, coeff, out) {
  rows.forEach((row, i) => {
    for (let j = 0; j < 6; j++) out[j] += row[j] * coeff[i];
  });
}
export function evaluate(kernel, phi, weight = 1) {
  const c = weight * Math.cos(phi),
    s = weight * Math.sin(phi);
  return [kernel[0] * c + kernel[1] * s, kernel[2] * c + kernel[3] * s, kernel[4] * c + kernel[5] * s];
}
export function scattered(kind, l, m) {
  const [monopole, t, e] = scatterMoments(
    Number(kind === "T" && l === 0 && m === 0), Number(l === 2 && kind === "T"), Number(l === 2 && kind === "E"),
  );
  return { T: monopole + t, E: e, B: 0 };
}

// Thomson gain per unit optical depth, for monopole and aligned TAM quadrupoles.
export function scatterMoments(monopole, temperature, electric) {
  const source = (temperature - Math.sqrt(6) * electric) / 10;
  return [monopole, source, -Math.sqrt(6) * source];
}

// A real local quadrupole with symmetry axis +x, in the same normalization as angularKernel.
const equatorialE = polarHarmonic(2, 2, 0, 0);
export function localQuadrupole(n, screen = frame(n)) {
  const a = screen.south[0], b = screen.east[0];
  return [legendre(2, n[0]), equatorialE * (a * a - b * b), equatorialE * 2 * a * b];
}
export function localStokes(shape, [monopole, t, e]) {
  return [monopole + t * shape[0], e * shape[1], e * shape[2]];
}

// Rotate/project the incident coherency matrix onto the outgoing screen.
// The returned integrand is normalized for an average over dΩ/(4π).
export function thomsonContribution([t, q, u], incident, outgoing) {
  const a = dot(outgoing.south, incident.south), b = dot(outgoing.south, incident.east);
  const c = dot(outgoing.east, incident.south), d = dot(outgoing.east, incident.east);
  const xx = (t + q) * a * a + (t - q) * b * b + 2 * u * a * b;
  const yy = (t + q) * c * c + (t - q) * d * d + 2 * u * c * d;
  const xy = (t + q) * a * c + (t - q) * b * d + u * (a * d + b * c);
  return [0.75 * (xx + yy), 0.75 * (xx - yy), 1.5 * xy];
}
export function realField(key, value, w, x, y, z = 0, handedness = 1) {
  const p = phase(w, x, y, z);
  if (key.startsWith("v_")) return w.weight * w.axis[0] * value * Math.sin(p);
  if (key === "h") {
    // zz component of the real helicity wave, in the same transverse frame as the photons.
    const plus = w.e1[2] ** 2 - w.e2[2] ** 2,
      cross = 2 * w.e1[2] * w.e2[2];
    return w.weight * value * (plus * Math.cos(p) - handedness * cross * Math.sin(p));
  }
  return w.weight * value * Math.cos(p);
}

// Transverse circular polarization. A real tensor is the real part of the
// helicity basis times the spatial phase; its transverse strain has zero trace.
export function helicityGlyph(w, m, p, angle) {
  const c = Math.cos(p),
    s = Math.sin(p) * Math.sign(m),
    u = Math.cos(angle),
    v = Math.sin(angle);
  const radial = w.e1.map((e, i) => e * u + w.e2[i] * v);
  if (m === 0) return radial.map((a) => a * (1 + 0.32 * c));
  if (Math.abs(m) === 1) return w.e1.map((e, i) => e * c - w.e2[i] * s);
  return radial.map((a, i) => a + 0.32 * (w.e1[i] * (c * u - s * v) + w.e2[i] * (-s * u - c * v)));
}

export function fieldAtPosition(waveList, kernels, x, y, z) {
  const result = [0, 0, 0];
  waveList.forEach((wave, j) => {
    const contribution = evaluate(kernels[j], phase(wave, x, y, z), wave.weight);
    for (let i = 0; i < 3; i++) result[i] += contribution[i];
  });
  return result;
}
