import { bandColorLimits, evolveSlice, slicePatterns } from "./band-field.mjs";
import { sphericalBessel } from "./radial-field.mjs";
// The sky direction points outwards; the photon travels along its negative.
// Fields and velocities are for unit initial curvature in conformal Newtonian gauge.
export const coneTerms = ["intrinsic", "gravity", "doppler", "quadrupole", "integrated"];
export function includesConeTerm(term, key) {
  return (
    term === "total" ||
    term === key ||
    (term === "primarySum" && ["intrinsic", "gravity", "doppler"].includes(key))
  );
}

export function coneFieldTables(band, fields) {
  const tables = { temperature: fields.delta_g.map((row) => row.map((v) => v / 4)), potential: fields.psi };
  const velocityScale = {};
  for (const species of ["v_g", "v_b"]) {
    tables[species] = fields[species].map((row, b) => row.map((v) => -v / band[b].k));
    velocityScale[species] = bandColorLimits(band, fields[species], "v_x");
  }
  const limits = Object.fromEntries(
    Object.entries(tables).map(([key, rows]) => [key, Math.max(...bandColorLimits(band, rows, "scalar"))]),
  );
  return { tables, velocityScale, limits };
}

// In the xy plane the velocity is the gradient of u = -(theta/k)/k.
// Both vector components use the same phases as the scalar transfer maps.
export function conePlaneFields(band, fields, half, size, arrows) {
  const scalar = slicePatterns(band, "scalar", half, 0, size);
  const components = ["v_x", "v_y"].map((key) => slicePatterns(band, key, half, 0, arrows));
  const { tables, velocityScale, limits } = coneFieldTables(band, fields);
  return {
    limits,
    sample({ lo, hi, f }, species) {
      const at = (rows) => rows.map((row) => [row[lo] + f * (row[hi] - row[lo])]);
      const velocity = at(fields[species]),
        reference = velocityScale[species];
      return {
        images: ["temperature", "potential", species].map((key) => evolveSlice(scalar, at(tables[key]), 0)),
        vectors: components.map((pattern) => evolveSlice(pattern, velocity, 0)),
        arrowScale: reference[lo] + f * (reference[hi] - reference[lo]),
      };
    },
  };
}
export function sourceAmplitudes(fields, b, t, tau, visibility, survival) {
  const value = (q, i = t) => fields[q][b][i];
  const potential = (i) => value("phi", i) + value("psi", i);
  const lo = Math.max(t - 1, 0),
    hi = Math.min(t + 1, tau.length - 1);
  const left = tau[t] - tau[lo],
    right = tau[hi] - tau[t];
  let derivative = (potential(hi) - potential(lo)) / (left + right);
  if (left && right)
    derivative =
      (((potential(t) - potential(lo)) * right) / left + ((potential(hi) - potential(t)) * left) / right) /
      (left + right);
  const g = visibility[t],
    pi = 2 * value("shear_g") + value("pol0_g") + value("pol2_g");
  return [
    (g * value("delta_g")) / 4,
    g * value("psi"),
    g * value("v_b"),
    (g * pi) / 16,
    survival[t] * derivative,
  ];
}
export const greatCircleCount = 240;

// For an initially opaque light cone, integration by parts turns the emission
// term integral(g Psi) into the path redshift -integral(W dPsi/deta) by
// adding -W Psi at the current point. Interpolate the transfers at that time,
// then evaluate the spatial phase on the moving ray.
export function rayGravityEndpoint(psi, survival, { lo, hi, f }) {
  const w = survival[lo] + f * (survival[hi] - survival[lo]);
  return -w * (psi[lo] + f * (psi[hi] - psi[lo]));
}

// Both views calibrate the instantaneous source colors on the same great circle over all epochs.
export function greatCircleSources(band, fields, { tau, visibility, exp_m_kappa }, count = greatCircleCount) {
  const total = tau.length * count;
  const rates = coneTerms.map(() => new Float32Array(total));
  const sky = Array.from({ length: count }, (_, i) => [
    Math.cos((2 * Math.PI * i) / count),
    Math.sin((2 * Math.PI * i) / count),
  ]);
  const projections = band.map(({ modes }) =>
    modes.map((mode) => sky.map(([x, y]) => x * mode.axis[0] + y * mode.axis[1])),
  );
  for (let b = 0; b < band.length; b++) {
    const { k, modes } = band[b];
    const cosines = projections[b];
    for (let t = 0; t < tau.length; t++) {
      if (!visibility[t] && !exp_m_kappa[t]) continue;
      const chi = tau.at(-1) - tau[t],
        s = sourceAmplitudes(fields, b, t, tau, visibility, exp_m_kappa);
      for (let a = 0; a < count; a++) {
        let scalar = 0,
          velocity = 0,
          quad = 0;
        for (let j = 0; j < modes.length; j++) {
          const mu = cosines[j][a],
            w = modes[j],
            phase = k * chi * mu + w.phase;
          const v = w.amplitude * Math.cos(phase);
          scalar += v;
          velocity -= mu * w.amplitude * Math.sin(phase);
          quad += (1 - 3 * mu * mu) * v;
        }
        const i = t * count + a;
        rates[0][i] += s[0] * scalar;
        rates[1][i] += s[1] * scalar;
        rates[2][i] += s[2] * velocity;
        rates[3][i] += s[3] * quad;
        rates[4][i] += s[4] * scalar;
      }
    }
  }
  function potentialAt(bracket) {
    const { lo, hi, f } = bracket;
    const time = tau[lo] + f * (tau[hi] - tau[lo]);
    const values = new Float64Array(count);
    const chi = tau.at(-1) - time;
    band.forEach(({ k, modes }, b) => {
      const psi = fields.psi[b];
      const amplitude = psi[lo] + f * (psi[hi] - psi[lo]);
      if (!amplitude) return;
      modes.forEach((mode, j) => {
        const mu = projections[b][j];
        for (let i = 0; i < count; i++)
          values[i] += amplitude * mode.amplitude * Math.cos(k * chi * mu[i] + mode.phase);
      });
    });
    return values;
  }
  return { rates, rateLimit: conePeak(rates), potentialAt };
}

function conePeak(rows) {
  let peak = 0;
  for (let i = 0; i < rows[0].length; i++) {
    let total = 0;
    for (const row of rows) {
      total += row[i];
      peak = Math.max(peak, Math.abs(row[i]));
    }
    peak = Math.max(peak, Math.abs(total), Math.abs(rows[0][i] + rows[1][i] + rows[2][i]));
  }
  return peak;
}

function integrateRates(rates, tau, count) {
  return rates.map((row) => {
    const sum = new Float64Array(row.length);
    for (let t = 1; t < tau.length; t++) {
      const dt = (tau[t] - tau[t - 1]) / 2;
      for (let a = 0; a < count; a++) {
        const i = t * count + a;
        sum[i] = sum[i - count] + dt * (row[i - count] + row[i]);
      }
    }
    return sum;
  });
}

// Average each Fourier mode over solid angle, including the projected velocity
// and quadrupole. This mean is independent of the displayed directions.
export function coneMonopole(band, fields, bg) {
  const { tau, visibility, exp_m_kappa } = bg;
  const rates = coneTerms.map(() => new Float64Array(tau.length));
  const weights = band.map(({ modes }) =>
    modes.reduce((sum, m) => sum + m.amplitude * Math.cos(m.phase), 0),
  );
  for (let t = 0; t < tau.length; t++) {
    band.forEach(({ k }, b) => {
      const x = k * (tau.at(-1) - tau[t]);
      const scalar = sphericalBessel(0, x);
      const factors = [scalar, scalar, -sphericalBessel(1, x), 2 * sphericalBessel(2, x), scalar];
      const s = sourceAmplitudes(fields, b, t, tau, visibility, exp_m_kappa);
      factors.forEach((v, j) => { rates[j][t] += weights[b] * s[j] * v; });
    });
  }
  const sums = integrateRates(rates, tau, 1);
  return (bracket, swMode) => {
    const { lo, hi, f } = bracket;
    const dt = f * (tau[hi] - tau[lo]);
    const means = sums.map((row, j) =>
      row[lo] + dt * (rates[j][lo] + 0.5 * f * (rates[j][hi] - rates[j][lo])),
    );
    if (swMode === "swPath") {
      const chi = tau.at(-1) - (tau[lo] + dt);
      band.forEach(({ k }, b) => {
        means[1] += weights[b] * sphericalBessel(0, k * chi) * rayGravityEndpoint(fields.psi[b], exp_m_kappa, bracket);
      });
    }
    return means;
  };
}
export function selectedMonopole(means, term) {
  return means.reduce((sum, v, j) => sum + (includesConeTerm(term, coneTerms[j]) ? v : 0), 0);
}

export function rayTemperatureHistory(cone, first, last, azimuth, swMode, reference) {
  const rows = swMode === "swPath" ? cone.rayHistory : cone.integrals;
  const history = rows.map(() => new Float64Array(last - first + 1));
  for (let t = first; t <= last; t++) {
    const means = reference === "skyRelative" ? cone.monopole({ lo: t, hi: t, f: 0 }, swMode) : null;
    for (let j = 0; j < rows.length; j++)
      history[j][t - first] = rows[j][t * cone.count + azimuth] - (means ? means[j] : 0);
  }
  return history;
}

export function buildCone(band, fields, bg, count) {
  const { tau } = bg;
  const { rates, rateLimit, potentialAt } = greatCircleSources(band, fields, bg, count);
  const integrals = integrateRates(rates, tau, count);
  const monopole = coneMonopole(band, fields, bg);
  const rayHistory = integrals.slice();
  const gravity = coneTerms.indexOf("gravity");
  rayHistory[gravity] = integrals[gravity].slice();
  for (let t = 0; t < tau.length; t++) {
    if (!bg.exp_m_kappa[t]) continue;
    const potential = potentialAt({ lo: t, hi: t, f: 0 });
    for (let a = 0; a < count; a++) rayHistory[gravity][t * count + a] -= bg.exp_m_kappa[t] * potential[a];
  }
  const skyLimit = Math.max(conePeak(rayHistory), conePeak(integrals));
  return { rates, integrals, rayHistory, monopole, potentialAt, survival: bg.exp_m_kappa, tau, count, rateLimit, skyLimit };
}
export function timeBracket(tau, time) {
  let hi = tau.findIndex((t) => t >= time);
  if (hi < 0) hi = tau.length - 1;
  const lo = Math.max(0, hi - 1);
  return { lo, hi, f: hi === lo ? 0 : Math.min(1, Math.max(0, (time - tau[lo]) / (tau[hi] - tau[lo]))) };
}
export function coneFrame(cone, time, term, swMode = "swPath", reference = "skyAbsolute") {
  const { tau, rates, integrals, count } = cone,
    { lo, hi, f } = timeBracket(tau, time);
  const potential = cone.potentialAt({ lo, hi, f });
  const w = cone.survival[lo] + f * (cone.survival[hi] - cone.survival[lo]);
  const sky = swMode === "swPath" && includesConeTerm(term, "gravity")
    ? potential.map((v) => -w * v) : new Float64Array(count);
  const source = new Float64Array(count);
  const parts = rates.map(() => new Float64Array(count));
  for (let j = 0; j < rates.length; j++) {
    const include = includesConeTerm(term, coneTerms[j]);
    for (let a = 0; a < count; a++) {
      const i = lo * count + a,
        v = rates[j][i],
        now = v + f * (rates[j][hi * count + a] - v);
      parts[j][a] = now;
      if (!include) continue;
      source[a] += now;
      sky[a] += integrals[j][i] + (f * (tau[hi] - tau[lo]) * (v + now)) / 2;
    }
  }
  const mean = selectedMonopole(cone.monopole({ lo, hi, f }, swMode), term);
  if (reference === "skyRelative") {
    for (let a = 0; a < count; a++) sky[a] -= mean;
  }
  return { source, parts, potential, sky, mean, lo, hi, f };
}
