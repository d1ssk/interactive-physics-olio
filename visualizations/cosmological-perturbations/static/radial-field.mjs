// Fourier transform of a unit central Gaussian curvature perturbation. Collapse
// the fine, phase-resolving quadrature onto the stored k grid by distributing
// each quadrature weight between the two bracketing linear-interpolation nodes.
export function radialWeights(
  ks,
  radii,
  width,
  velocity = false,
  potential = false,
  order = velocity ? 1 : 0,
) {
  const samples = 2049,
    dk = (ks.at(-1) - ks[0]) / (samples - 1);
  const prefactor = (2 * Math.PI * width ** 2) ** 1.5 / (2 * Math.PI ** 2);
  const weights = radii.map(() => new Float64Array(ks.length));
  let lo = 0;
  for (let i = 0; i < samples; i++) {
    const k = ks[0] + i * dk;
    while (lo < ks.length - 2 && ks[lo + 1] < k) lo++;
    const f = (k - ks[lo]) / (ks[lo + 1] - ks[lo]);
    let w = prefactor * dk * k * k * Math.exp(-0.5 * (k * width) ** 2);
    if (i === 0 || i === samples - 1) w *= 0.5;
    if (potential) w /= -k;
    for (let ir = 0; ir < radii.length; ir++) {
      const x = k * radii[ir];
      const j = sphericalBessel(order, x);
      weights[ir][lo] += w * j * (1 - f);
      weights[ir][lo + 1] += w * j * f;
    }
  }
  return weights;
}
export function radialResponse(weights, table, nt, step) {
  const count = Math.ceil(nt / step),
    result = new Float32Array(weights.length * count);
  for (let ir = 0; ir < weights.length; ir++) {
    const row = new Float64Array(count);
    weights[ir].forEach((weight, ik) => {
      const start = ik * nt;
      for (let t = 0; t < count; t++) row[t] += weight * table[start + t * step];
    });
    result.set(row, ir * count);
  }
  return result;
}

// Rows are radii and columns are stored epochs. Interpolate before choosing a plane
// so all slices of this realization have the same reference profile.
export function radialProfileAt(table, epochs, time) {
  const left = Math.floor(time),
    right = Math.min(left + 1, epochs - 1),
    fraction = time - left;
  return Float64Array.from({ length: table.length / epochs }, (_, r) => {
    const start = r * epochs,
      a = table[start + left];
    return a + fraction * (table[start + right] - a);
  });
}

export function sampleRadialProfile(profile, dr, radius, worldX = null) {
  const pos = Math.min(profile.length - 1, radius / dr),
    i = Math.floor(pos);
  const value = profile[i] + (pos - i) * (profile[Math.min(i + 1, profile.length - 1)] - profile[i]);
  if (worldX === null) return value;
  return radius ? (value * worldX) / radius : 0;
}

export function sphericalBessel(l, x) {
  if (l === 0) return x < 1e-4 ? 1 - (x * x) / 6 : Math.sin(x) / x;
  if (x < l + 1) {
    let term = 1;
    for (let n = 1; n <= l; n++) term *= x / (2 * n + 1);
    let sum = term;
    for (let n = 1; n <= 35; n++) {
      term *= (-x * x) / (2 * n * (2 * l + 2 * n + 1));
      sum += term;
      if (Math.abs(term) < 1e-17) break;
    }
    return sum;
  }
  let prev = Math.sin(x) / x,
    cur = (prev - Math.cos(x)) / x;
  for (let n = 1; n < l; n++) [prev, cur] = [cur, ((2 * n + 1) * cur) / x - prev];
  return cur;
}
