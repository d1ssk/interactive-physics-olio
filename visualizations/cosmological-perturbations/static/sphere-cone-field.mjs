import { bandColorLimits } from "./band-field.mjs";
import { dot, frame, scalarStokesProjection } from "./physics.mjs";
import { bandSkyGeometry, skySize } from "./sky-field.mjs";
import {
  greatCircleSources,
  coneTerms,
  coneMonopole,
  selectedMonopole,
  includesConeTerm,
  rayGravityEndpoint,
  sourceAmplitudes,
  timeBracket,
} from "./lightcone-field.mjs";

export function shellGeometry(today, rec, time, n) {
  const radius = today - time;
  return { radius, point: n.map((v) => radius * v), outer: today - rec, past: Math.max(0, time - rec) };
}

const at = (row, { lo, hi, f }) => row[lo] + f * (row[hi] - row[lo]);
const intervals = 384,
  stride = 4 * (intervals + 1),
  checkpoint = 24;

// For one k, every rotated wave shares a complex line-of-sight kernel in
// mu = k-hat · n. Its real and imaginary parts handle arbitrary initial phase.
// The last pair multiplies the spin-2 projection onto the fixed observer screen.
function rates(out, kChi, s, mask) {
  const scalar = s[0] * mask[0] + s[1] * mask[1] + s[4] * mask[4];
  for (let j = 0; j <= intervals; j++) {
    const mu = (2 * j) / intervals - 1,
      i = 4 * j;
    const c = Math.cos(kChi * mu),
      d = Math.sin(kChi * mu);
    const even = scalar + mask[3] * s[3] * (1 - 3 * mu * mu);
    const odd = mask[2] * s[2] * mu;
    out[i] = even * c - odd * d;
    out[i + 1] = even * d + odd * c;
    out[i + 2] = 3 * s[3] * c;
    out[i + 3] = 3 * s[3] * d;
  }
}
// Add the current endpoint only to the temperature kernel. The complex phase
// projects the same real potential into every rotated plane wave.
function addRayEndpoint(kernel, kChi, amplitude) {
  if (!amplitude) return;
  for (let j = 0; j <= intervals; j++) {
    const phase = kChi * ((2 * j) / intervals - 1);
    kernel[4 * j] += amplitude * Math.cos(phase);
    kernel[4 * j + 1] += amplitude * Math.sin(phase);
  }
}
function radialKernel(k, sources, bg, psi, mask) {
  const tau = bg.tau;
  const endpoint = (bracket) => (mask[1] ? rayGravityEndpoint(psi, bg.exp_m_kappa, bracket) : 0);
  const ray = new Float64Array(stride);
  const end = tau.at(-1),
    saved = [],
    sum = new Float64Array(stride);
  let prev = new Float64Array(stride),
    next = new Float64Array(stride);
  let tMax = 0,
    pMax = 0;
  for (let t = 0; t < tau.length; t++) {
    rates(next, k * (end - tau[t]), sources[t], mask);
    const dt = t ? (tau[t] - tau[t - 1]) / 2 : 0;
    for (let i = 0; i < stride; i++) sum[i] += dt * (prev[i] + next[i]);
    ray.set(sum);
    addRayEndpoint(ray, k * (end - tau[t]), endpoint({ lo: t, hi: t, f: 0 }));
    for (let i = 0; i < stride; i += 4) {
      tMax = Math.max(tMax, ray[i] ** 2 + ray[i + 1] ** 2, sum[i] ** 2 + sum[i + 1] ** 2);
      const mu = i / (2 * intervals) - 1;
      pMax = Math.max(pMax, (1 - mu * mu) ** 2 * (sum[i + 2] ** 2 + sum[i + 3] ** 2));
    }
    if (t % checkpoint === 0) saved.push(sum.slice());
    [next, prev] = [prev, next];
  }
  return {
    tMax,
    pMax,
    sample({ lo, hi, f }, swMode) {
      const start = lo - (lo % checkpoint);
      const result = saved[start / checkpoint].slice();
      rates(prev, k * (end - tau[start]), sources[start], mask);
      for (let t = start + 1; t <= hi; t++) {
        rates(next, k * (end - tau[t]), sources[t], mask);
        const w = t === hi ? f : 1;
        const dt = w * (tau[t] - tau[t - 1]);
        for (let i = 0; i < stride; i++) result[i] += dt * (prev[i] + 0.5 * w * (next[i] - prev[i]));
        [next, prev] = [prev, next];
      }
      const time = tau[lo] + f * (tau[hi] - tau[lo]);
      if (swMode === "swPath") addRayEndpoint(result, k * (end - time), endpoint({ lo, hi, f }));
      return result;
    },
  };
}

function modeGeometry(mode, directions, screens) {
  const mu = new Float64Array(directions.length),
    q = mu.slice(),
    u = mu.slice();
  const indices = new Uint16Array(mu.length),
    weights = new Float64Array(4 * mu.length);
  for (let i = 0; i < mu.length; i++) {
    mu[i] = Math.max(-1, Math.min(1, dot(directions[i], mode.axis)));
    [q[i], u[i]] = scalarStokesProjection(mode.axis, screens[i]);
    const j = ((mu[i] + 1) * intervals) / 2;
    const left = Math.max(0, Math.min(intervals - 3, Math.floor(j) - 1)),
      x = j - left;
    indices[i] = left * 4;
    weights.set(
      [
        (-(x - 1) * (x - 2) * (x - 3)) / 6,
        (x * (x - 2) * (x - 3)) / 2,
        (-x * (x - 1) * (x - 3)) / 2,
        (x * (x - 1) * (x - 2)) / 6,
      ],
      4 * i,
    );
  }
  return { mu, q, u, indices, weights };
}

export function sphericalCone(band, fields, bg, directions) {
  const { tau, visibility, exp_m_kappa } = bg;
  const screens = directions.map(frame);
  const geometry = band.map((bin) => bin.modes.map((mode) => modeGeometry(mode, directions, screens)));
  const sources = band.map((_, b) =>
    Array.from(tau, (_, t) => sourceAmplitudes(fields, b, t, tau, visibility, exp_m_kappa)),
  );
  const { rateLimit } = greatCircleSources(band, fields, bg);
  const monopole = coneMonopole(band, fields, bg);
  let mask, kernels, limits, previousTerm;
  function selectTerm(term) {
    if (term === previousTerm) return;
    mask = coneTerms.map((key) => Number(includesConeTerm(term, key)));
    kernels = band.map(({ k }, b) => radialKernel(k, sources[b], bg, fields.psi[b], mask));
    const scale = (key) =>
      3 * Math.sqrt(kernels.reduce((sum, kernel, b) => sum + band[b].variance * kernel[key], 0));
    limits = { temperature: scale("tMax"), polarization: scale("pMax") };
    previousTerm = term;
  }
  return {
    rateLimit,
    potentialLimit: Math.max(...bandColorLimits(band, fields.psi, "scalar")),
    sample(time, term, swMode = "swPath", reference = "skyAbsolute") {
      selectTerm(term);
      const bracket = timeBracket(tau, time),
        { lo, hi, f } = bracket;
      const count = directions.length;
      const triples = () => Array.from({ length: count }, () => [0, 0, 0]);
      const sky = triples(),
        parts = triples(),
        potential = new Float64Array(count);
      for (let b = 0; b < band.length; b++) {
        const { k, modes } = band[b],
          integral = kernels[b].sample(bracket, swMode);
        const r0 = k * (tau.at(-1) - tau[lo]),
          r1 = k * (tau.at(-1) - tau[hi]);
        const psi = at(fields.psi[b], bracket);
        const kChi = k * (tau.at(-1) - at(tau, bracket));
        modes.forEach(({ phase, amplitude }, m) => {
          const { mu, q, u, indices, weights } = geometry[b][m];
          const a = amplitude * Math.cos(phase),
            d = -amplitude * Math.sin(phase);
          for (let i = 0; i < count; i++) {
            // Interpolate the visibility-weighted source along the moving ray, as in 2D.
            const l = sources[b][lo],
              h = sources[b][hi];
            const c0 = amplitude * (1 - f) * Math.cos(r0 * mu[i] + phase);
            const c1 = amplitude * f * Math.cos(r1 * mu[i] + phase);
            const intrinsic = c0 * l[0] + c1 * h[0],
              gravity = c0 * l[1] + c1 * h[1];
            const doppler =
              -mu[i] *
              amplitude *
              ((1 - f) * l[2] * Math.sin(r0 * mu[i] + phase) + f * h[2] * Math.sin(r1 * mu[i] + phase));
            potential[i] += psi * amplitude * Math.cos(kChi * mu[i] + phase);
            parts[i][0] += intrinsic;
            parts[i][1] += gravity;
            parts[i][2] += doppler;
            let temperature = 0,
              pol = 0;
            for (let j = 0; j < 4; j++) {
              const idx = indices[i] + 4 * j,
                w = weights[4 * i + j];
              temperature += w * (a * integral[idx] + d * integral[idx + 1]);
              pol += w * (a * integral[idx + 2] + d * integral[idx + 3]);
            }
            sky[i][0] += temperature;
            sky[i][1] += pol * q[i];
            sky[i][2] += pol * u[i];
          }
        });
      }
      const mean = selectedMonopole(monopole(bracket, swMode), term);
      if (reference === "skyRelative") {
        for (const row of sky) row[0] -= mean;
      }
      return { sky, parts, potential, limits, mean };
    },
  };
}

// Temperature moments in the electron rest frame, expressed in directions to the emitters.
export function electronDistribution(band, fields, higher, tau, point, time, direction, filter) {
  const bracket = timeBracket(tau, time),
    geometry = bandSkyGeometry(band, point);
  const screen = frame(direction),
    coeff = new Float64Array(skySize);
  let q = 0,
    u = 0,
    polBound = 0;
  band.forEach(({ k, modes }, b) => {
    const get = (key) => at(fields[key][b], bracket);
    const moments = [
      get("delta_g") / 4,
      get("v_b") - get("v_g"),
      2.5 * get("shear_g"),
      ...higher.map((rows, j) => (-1) ** (j + 3) * at(rows[b], bracket)),
    ];
    moments.forEach((value, l) => {
      if (filter !== "incidentAll" && l !== (filter === "incidentDipole" ? 1 : 2)) return;
      for (let i = l * l; i < (l + 1) ** 2; i++) coeff[i] += value * geometry[b][i];
    });
    const tempPi = 2 * get("shear_g"),
      pi = tempPi + get("pol0_g") + get("pol2_g");
    for (const mode of modes) {
      const wave = (3 / 16) * mode.amplitude * Math.cos(k * dot(point, mode.axis) + mode.phase);
      const gain = wave * (filter === "incidentDipole" ? 0 : filter === "incidentQuad" ? tempPi : pi);
      const a = dot(mode.axis, screen.south),
        e = dot(mode.axis, screen.east);
      q += gain * (a * a - e * e);
      u += gain * 2 * a * e;
      polBound += Math.abs(wave) * Math.max(Math.abs(pi), Math.abs(tempPi));
    }
  });
  const rms = (l) => Math.hypot(...coeff.slice(l * l, (l + 1) ** 2)) / Math.sqrt(2 * l + 1);
  return { coeff, q, u, polBound, dipole: rms(1), quadrupole: rms(2) };
}
