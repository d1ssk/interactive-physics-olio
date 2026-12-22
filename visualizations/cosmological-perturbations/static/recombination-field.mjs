import { dot, frame, scalarStokesProjection } from "./physics.mjs";
import { timeBracket, sourceAmplitudes } from "./lightcone-field.mjs";
import { bandColorLimits } from "./band-field.mjs";

// Independent entries of a symmetric trace-free tensor: xx, yy, xy, xz, yz.
// The sky average of (T_ij p_i p_j)^2 is 2 T_ij T_ij / 15.
function tensorNorm2(a, i) {
  const xx = a[0][i],
    yy = a[1][i];
  return xx * xx + yy * yy + (xx + yy) ** 2 + 2 * (a[2][i] ** 2 + a[3][i] ** 2 + a[4][i] ** 2);
}
function scalarShape([x, y, z]) {
  return [(3 * x * x - 1) / 2, (3 * y * y - 1) / 2, 1.5 * x * y, 1.5 * x * z, 1.5 * y * z];
}

export function recombinationShells(band, fields, bg, times, directions, tensorBand = []) {
  const today = bg.tau.at(-1),
    count = directions.length;
  const prepare = (bins) =>
    bins.map(({ modes }) =>
      modes.map((mode) => ({
        ...mode,
        shape: mode.shape ?? scalarShape(mode.axis),
        mu: Float64Array.from(directions, (n) => dot(n, mode.axis)),
      })),
    );
  const scalar = prepare(band),
    tensor = prepare(tensorBand);
  const start = timeBracket(bg.tau, times[0]).hi;
  const stop = timeBracket(bg.tau, times.at(-1)).hi + 1;
  const timeMax = (values) => Math.max(...values.subarray(start, stop));
  const limits = [
    timeMax(bandColorLimits(band, fields.v_g, "v_x")),
    (2.5 / Math.sqrt(5)) * timeMax(bandColorLimits(band, fields.shear_g, "scalar")),
  ];
  const tensorLimits = tensorBand.length
    ? [
        Math.max(
          ...bandColorLimits(
            tensorBand,
            tensorBand.map((b) => b.hprime),
            "scalar",
          ),
        ) / Math.sqrt(2),
        Math.max(
          ...bandColorLimits(
            tensorBand,
            tensorBand.map((b) => b.quadrupole),
            "scalar",
          ),
        ) / Math.sqrt(30),
      ]
    : [];
  return {
    limits,
    tensorLimits,
    sample(time, useTensor = false) {
      const bins = useTensor ? tensorBand : band;
      const { lo, hi, f } = timeBracket(useTensor ? times : bg.tau, time);
      const at = (row) => row[lo] + f * (row[hi] - row[lo]);
      const arrays = (n) => Array.from({ length: n }, () => new Float64Array(count));
      const driver = arrays(useTensor ? 5 : 3),
        quad = arrays(5);
      bins.forEach((bin, b) => {
        const d = useTensor ? at(bin.hprime) / Math.SQRT2 : at(fields.v_g[b]);
        const q = useTensor ? at(bin.quadrupole) / Math.sqrt(8) : -2.5 * at(fields.shear_g[b]);
        const kChi = bin.k * (today - time);
        for (const { axis, shape, mu, amplitude, phase } of (useTensor ? tensor : scalar)[b]) {
          for (let i = 0; i < count; i++) {
            const angle = kChi * mu[i] + phase;
            const wave = amplitude * Math.cos(angle);
            const quadrupole = q * wave;
            for (let j = 0; j < 5; j++) quad[j][i] += quadrupole * shape[j];
            if (useTensor) {
              const strain = d * wave;
              for (let j = 0; j < 5; j++) driver[j][i] += strain * shape[j];
            } else {
              const velocity = d * amplitude * Math.sin(angle);
              for (let j = 0; j < 3; j++) driver[j][i] += velocity * axis[j];
            }
          }
        }
      });
      const strength = new Float64Array(count),
        rms = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        strength[i] = Math.sqrt(
          useTensor
            ? tensorNorm2(driver, i) / 2
            : (driver[0][i] ** 2 + driver[1][i] ** 2 + driver[2][i] ** 2) / 3,
        );
        rms[i] = Math.sqrt((2 * tensorNorm2(quad, i)) / 15);
      }
      return [strength, rms];
    },
  };
}

// Combine the scalar source from the same realization with the two independent
// tensor parity maps. All channels are dimensionless per Mpc on this time grid.
export function recombinationRates(band, fields, bg, times, directions, sqrtAs, tensor) {
  const count = directions.length,
    width = 2 * count;
  const rates = new Float64Array(times.length * 3 * width);
  const screens = directions.map(frame);
  const today = bg.tau.at(-1);
  const indices = times.map((t) => timeBracket(bg.tau, t).hi);
  for (let t = 0; t < times.length; t++)
    rates.set(tensor.subarray(t * 2 * width, (t + 1) * 2 * width), (3 * t + 1) * width);
  band.forEach(({ k, modes }, b) => {
    const source = indices.map(
      (i) => 3 * sqrtAs * sourceAmplitudes(fields, b, i, bg.tau, bg.visibility, bg.exp_m_kappa)[3],
    );
    for (const { axis, phase, amplitude } of modes) {
      directions.forEach((n, i) => {
        const kmu = k * dot(n, axis);
        const [q, u] = scalarStokesProjection(axis, screens[i]);
        for (let t = 0; t < times.length; t++) {
          const wave = amplitude * Math.cos(kmu * (today - times[t]) + phase) * source[t];
          const offset = t * 3 * width + 2 * i;
          rates[offset] += q * wave;
          rates[offset + 1] += u * wave;
        }
      });
    }
  });
  return rates;
}
const microkelvin = 2.7255e6;
export function recombinationStokes(tau, rate, count) {
  const stride = 6 * count;
  const integral = new Float64Array(rate.length);
  const limits = { recInstant: 0, recCumulative: 0 };
  for (let t = 0; t < tau.length; t++) {
    const base = t * stride;
    if (t) {
      const halfStep = (tau[t] - tau[t - 1]) / 2;
      for (let i = base; i < base + stride; i++)
        integral[i] = integral[i - stride] + halfStep * (rate[i - stride] + rate[i]);
    }
    for (const [key, table] of [
      ["recInstant", rate],
      ["recCumulative", integral],
    ]) {
      const squared = [0, 0, 0];
      for (let i = base; i < base + 2 * count; i++) {
        const s = table[i],
          e = table[i + 2 * count],
          b = table[i + 4 * count];
        squared[0] += s * s;
        squared[1] += (e + b) ** 2;
        squared[2] += b * b;
      }
      // The same full-stick reference for all skies, fixed throughout playback.
      limits[key] = Math.max(limits[key], 2.5 * microkelvin * Math.sqrt(Math.max(...squared) / count));
    }
  }
  return {
    limits,
    sample({ lo, hi, f }, kind, tensor, bOnly) {
      const dt = f * (tau[hi] - tau[lo]);
      function at(offset) {
        const i = lo * stride + offset,
          left = rate[i];
        const now = left + f * (rate[hi * stride + offset] - left);
        return kind === "recInstant" ? now : integral[i] + (dt * (left + now)) / 2;
      }
      return Array.from({ length: count }, (_, i) => {
        const row = [0, 0, 0];
        for (let j = 0; j < 2; j++) {
          const offset = 2 * i + j;
          let value = bOnly ? 0 : at(tensor ? offset + 2 * count : offset);
          if (tensor) value += at(offset + 4 * count);
          row[j + 1] = value * microkelvin;
        }
        return row;
      });
    },
  };
}
