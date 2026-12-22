import test from "node:test";
import assert from "node:assert/strict";
import {
  angularKernel,
  evaluate,
  frame,
  legendre,
  localQuadrupole,
  localStokes,
  scatterMoments,
  thomsonContribution,
  multipolePhase,
  polarHarmonic,
  scattered,
  planeWave,
  photonDirection,
  dot,
} from "../static/physics.mjs";
function close(actual, expected, tol = 1e-9) {
  assert.ok(Math.abs(actual - expected) < tol, actual + " ≠ " + expected);
}
function gauss(n) {
  const points = [];
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)),
      d;
    for (let j = 0; j < 12; j++) {
      d = (n * (z * legendre(n, z) - legendre(n - 1, z))) / (z * z - 1);
      z -= legendre(n, z) / d;
    }
    points.push([z, 2 / ((1 - z * z) * d * d)]);
  }
  return points;
}
test("scalar radiation on the direction sphere projects back to all eight input orders", () => {
  const w = planeWave(),
    mom = [0.2, -0.39, 0.145, 0.11, -0.021, 0.23, 0.01, -0.31, 0.04],
    nodes = gauss(20);
  for (let target = 0; target < mom.length; target++) {
    // Use two plane-wave phases so an imaginary odd multipole is observable.
    const phase = (target * Math.PI) / 2;
    let recovered = 0;
    for (const [mu, weight] of nodes) {
      const n = [mu, Math.sqrt(1 - mu * mu), 0];
      const rows = angularKernel(
        n,
        w,
        0,
        mom.map((_, l) => l),
        "T",
      );
      const temp = rows.reduce((s, row, l) => s + mom[l] * evaluate(row, phase)[0], 0);
      recovered += (temp * weight * legendre(target, mu) * (2 * target + 1)) / 2;
    }
    close(recovered, mom[target]);
  }
});
test("spin harmonics retain their normalization for every physical helicity", () => {
  for (const m of [-2, -1, 0, 1, 2])
    for (const s of [-2, 0, 2])
      for (let l = Math.max(Math.abs(s), Math.abs(m)); l <= 8; l++) {
        const integral = gauss(20).reduce((v, [x, w]) => v + w * polarHarmonic(s, l, m, x) ** 2, 0);
        close(integral, 2 / (2 * l + 1));
      }
});
test("a scalar E pattern rotates into a common tangent basis with twice the basis angle", () => {
  const n = photonDirection(48, 72),
    screen = frame(n);
  for (const wave of [planeWave(), planeWave(0, 17, 38), planeWave(0, 120, -15)]) {
    const mu = dot(n, wave.axis);
    const expectedDirection = n.map((v, i) => (mu * v - wave.axis[i]) / Math.sqrt(1 - mu * mu));
    const alpha = Math.atan2(dot(expectedDirection, screen.east), dot(expectedDirection, screen.south));
    const [, q, u] = evaluate(angularKernel(n, wave, 0, [2], "E")[0], Math.PI);
    const expected = polarHarmonic(2, 2, 0, mu);
    close(q, expected * Math.cos(2 * alpha));
    close(u, expected * Math.sin(2 * alpha));
  }
});
test("direct Thomson angular integration recovers the outgoing scalar quadrupole", () => {
  const w = planeWave(),
    phase = Math.PI,
    observer = [0, 0, 1],
    screen = frame(observer);
  let q = 0,
    u = 0,
    t = 0;
  for (const [mu, weight] of gauss(14))
    for (let j = 0; j < 32; j++) {
      const az = (j * Math.PI) / 16;
      const n = [mu, Math.sqrt(1 - mu * mu) * Math.cos(az), Math.sqrt(1 - mu * mu) * Math.sin(az)];
      const v = (evaluate(angularKernel(n, w, 0, [2], "T")[0], phase)[0] * weight) / 64;
      const a = dot(n, screen.south),
        b = dot(n, screen.east);
      t += 0.75 * v * (2 - a * a - b * b);
      q += 0.75 * v * (b * b - a * a);
      u -= 1.5 * v * a * b;
    }
  const amp = scattered("T", 2, 0),
    rt = evaluate(angularKernel(observer, w, 0, [2], "T")[0], phase);
  const rp = evaluate(angularKernel(observer, w, 0, [2], "E")[0], phase);
  close(t, amp.T * rt[0]);
  close(q, amp.E * rp[1]);
  close(u, amp.E * rp[2]);
  close(scattered("T", 3, 0).E, 0);
});

test("integrating each incident ray reproduces the local Thomson gain in all three Stokes components", () => {
  for (const moments of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.3, -0.4, 0.7], [0, 1, 1 / Math.sqrt(6)]]) {
    for (const out of [[1, 0, 0], [0, 0, 1], photonDirection(66, -35)]) {
      const screen = frame(out), total = [0, 0, 0];
      for (const [mu, weight] of gauss(8)) {
        for (let i = 0; i < 16; i++) {
          const n = photonDirection(Math.acos(mu) * 180 / Math.PI, i * 360 / 16);
          const ray = localStokes(localQuadrupole(n), moments);
          const gain = thomsonContribution(ray, frame(n), screen);
          gain.forEach((v, j) => total[j] += v * weight / 32);
        }
      }
      const expected = localStokes(localQuadrupole(out), scatterMoments(...moments));
      total.forEach((v, j) => close(v, expected[j], 2e-13));
    }
  }
});

test("a single unpolarized ray polarizes perpendicular to its scattering plane at a right angle", () => {
  const screen = frame([0, 0, 1]);
  const perpendicular = thomsonContribution([1, 0, 0], frame(screen.south), screen);
  close(perpendicular[0], 0.75);
  close(perpendicular[1], -0.75);
  close(perpendicular[2], 0);
  const forward = thomsonContribution([1, 0, 0], screen, screen);
  close(forward[0], 1.5);
  close(forward[1], 0);
  close(forward[2], 0);
});

test("an oblique, multi-wavelength slice has the same local value as the direction sphere", async () => {
  const { fieldAtPosition, phase } = await import("../static/physics.mjs");
  const ks = [0.004, 0.006, 0.009, 0.013, 0.017, 0.021, 0.028, 0.037, 0.045, 0.057, 0.071, 0.082],
    ik = 3;
  const waveList = ks.map((k, i) => ({
      ...planeWave(i, 11 * i, 3 * i),
      ratio: k / ks[ik],
      weight: 1 / Math.sqrt(ks.length),
    })),
    n = photonDirection(75, -12);
  const kernels = waveList.map((w) => angularKernel(n, w, 0, [2], "T")[0]);
  for (const z of [-0.3, 0.2, 0.8]) {
    const sample = fieldAtPosition(waveList, kernels, 0.2, -0.1, z);
    const expected = waveList.reduce(
      (sum, w) => sum - w.weight * legendre(2, dot(n, w.axis)) * Math.cos(phase(w, 0.2, -0.1, z)),
      0,
    );
    close(sample[0], expected);
    close(sample[1], 0);
    close(sample[2], 0);
  }
});

test("the metric slice includes the cross component of an oblique helicity wave", async () => {
  const { realField, phase } = await import("../static/physics.mjs");
  // Rotate the transverse frame so both polarization components project onto zz.
  const base = planeWave(0, 17, 38),
    w = {
      ...base,
      e1: base.e1.map((v, i) => (v + base.e2[i]) / Math.sqrt(2)),
      e2: base.e2.map((v, i) => (v - base.e1[i]) / Math.sqrt(2)),
    },
    x = 0.19,
    y = 0.08,
    z = -0.31;
  const p = phase(w, x, y, z);
  const plus = (w.e1[2] ** 2 - w.e2[2] ** 2) * Math.cos(p) * w.weight;
  const cross = 2 * w.e1[2] * w.e2[2] * Math.sin(p) * w.weight;
  assert.ok(Math.abs(cross) > 0.01);
  close(realField("h", 1, w, x, y, z, 1), plus - cross);
  close(realField("h", 1, w, x, y, z, -1), plus + cross);
});

import {
  sampleBand,
  bandTransfers,
  slicePatterns,
  pointPatterns,
  evolveSlice,
} from "../static/band-field.mjs";
test("the sampled band integrates primordial power per log k and retains its initial realization", () => {
  const options = { low: 0.002, high: 0.2, bins: 16, directions: 24, seed: 19, tilt: 0 };
  const band = sampleBand(options);
  assert.deepEqual(band, sampleBand(options));
  assert.notDeepEqual(band, sampleBand({ ...options, seed: 20 }));
  close(
    band.reduce((v, b) => v + b.variance, 0),
    Math.log(options.high / options.low),
  );
  for (const b of band) for (const w of b.modes) close(Math.hypot(...w.axis), 1);
  const shell = sampleBand({ ...options, high: options.low });
  assert.equal(shell.length, 1);
  close(shell[0].variance, 1);
  const samples = Array.from({ length: 400 }, (_, seed) =>
    pointPatterns(sampleBand({ ...options, bins: 4, directions: 8, seed }), "R", 0, 0, 0).reduce(
      (a, b) => a + b,
      0,
    ),
  );
  const rms2 = samples.reduce((v, x) => v + x * x, 0) / samples.length;
  close(rms2, Math.log(100), 0.65);
});
test("cached slice and selected-point histories agree for scalar, velocity and tensor fields", () => {
  const band = sampleBand({ low: 0.01, high: 0.25, bins: 8, directions: 12, seed: 95, tilt: -0.035 });
  const ks = [0.001, 0.1, 1],
    table = ks.flatMap((k) => [Math.log(k), 3 * Math.log(k)]);
  const transfers = bandTransfers(band, ks, table, 2);
  band.forEach((b, i) => close(transfers[i][0], Math.log(b.k)));
  for (const key of ["delta_g", "v_b", "h"]) {
    const half = 75,
      z = 12,
      size = 13;
    const patterns = slicePatterns(band, key, half, z, size);
    const values = evolveSlice(patterns, transfers, 1),
      ix = 5,
      iy = 7;
    const point = pointPatterns(
      band,
      key,
      ((2 * ix) / (size - 1) - 1) * half,
      ((2 * iy) / (size - 1) - 1) * half,
      z,
    );
    close(
      values[iy * size + ix],
      point.reduce((s, p, i) => s + p * transfers[i][1], 0),
      5e-6,
    );
  }
});

test("oblique slices use the same comoving point and tensor basis as direct Fourier evaluation", async () => {
  const { sliceFrame, slicePoint } = await import("../static/band-field.mjs");
  const b = sampleBand({ low: 0.011, high: 0.18, bins: 8, directions: 16, seed: 12, tilt: 0 });
  for (const angles of [
    [0, 0],
    [64, -29],
    [90, 90],
    [180, 57],
  ]) {
    const basis = sliceFrame(...angles),
      half = 50,
      offset = -8,
      size = 17,
      ix = 6,
      iy = 10;
    close(dot(basis.u, basis.v), 0);
    close(dot(basis.n, basis.v), 0);
    close(dot(basis.n, basis.u), 0);
    const point = slicePoint(basis, (ix / 8 - 1) * half, (iy / 8 - 1) * half, offset);
    close(dot(point, basis.n), offset);
    for (const key of ["delta_b", "v_g", "h_plus", "h_cross"]) {
      const grid = slicePatterns(b, key, half, offset, size, basis);
      const sample = pointPatterns(b, key, ...point, basis);
      grid.forEach((g, j) => close(g[iy * size + ix], sample[j], 2e-6));
    }
  }
});
test("tensor plus and cross rotate by twice the in-plane angle", async () => {
  const { sliceFrame } = await import("../static/band-field.mjs");
  const b = sampleBand({ low: 0.02, high: 0.02, bins: 1, directions: 48, seed: 17, tilt: 0 });
  const value = (key, phi) => pointPatterns(b, key, 3, -2, 7, sliceFrame(0, phi))[0];
  close(value("h_plus", 45), value("h_cross", 0));
  close(value("h_cross", 45), -value("h_plus", 0));
});

test("the color reference for isotropic bands integrates component variance across the spectrum", async () => {
  const { bandColorLimits } = await import("../static/band-field.mjs");
  const band = [{ variance: 0.5 }, { variance: 2 }];
  const transfers = [
    [2, -4, 0],
    [1, -2, 0],
  ];
  for (const [q, weight] of [
    ["theta_g", 1],
    ["delta_g", 1],
    ["v_g", 1 / 3],
    ["h", 4 / 15],
    ["h_plus", 1 / 5],
    ["h_cross", 1 / 5],
  ]) {
    const limits = bandColorLimits(band, transfers, q);
    [6, 12, 0].forEach((v, t) => close(limits[t], v * Math.sqrt(weight)));
  }
});

test("Gaussian scalar and radial velocity transforms reproduce a Gaussian and its negative derivative", async () => {
  const { radialResponse, radialWeights } = await import("../static/radial-field.mjs");
  const ks = Array.from({ length: 100 }, (_, i) => 1e-4 * 10 ** ((4 * i) / 99)),
    radii = [0, 10, 20, 40, 120],
    nt = 5;
  for (const width of [10, 20, 40]) {
    for (const [velocity, potential] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const tables = ks.flatMap((k) =>
        Array.from({ length: nt }, (_, t) => (1 + t) * (velocity || potential ? k : 1)),
      );
      const values = radialResponse(radialWeights(ks, radii, width, velocity, potential), tables, nt, 2);
      radii.forEach((r, i) => {
        const expected = Math.exp(-0.5 * (r / width) ** 2) * (velocity ? r / width ** 2 : potential ? -1 : 1);
        [1, 3, 5].forEach((a, t) => close(values[i * 3 + t], a * expected, 2e-6));
      });
    }
  }
});

test("translated slices of a localized seed sample one radial profile at the interpolated epoch", async () => {
  const { radialProfileAt, sampleRadialProfile } = await import("../static/radial-field.mjs");
  const profile = radialProfileAt([1, 3, 0.5, 1.5, 0, 0], 2, 0.5);
  assert.deepEqual([...profile], [2, 1, 0]);
  close(sampleRadialProfile(profile, 10, 0), 2);
  close(sampleRadialProfile(profile, 10, 15), 0.5);
  close(sampleRadialProfile(profile, 10, 15, -9), -0.3);
  close(sampleRadialProfile(profile, 10, 0, 0), 0);
});

test("the point sky adds the same directional T and common-basis Q,U as the Fourier realization", async () => {
  const { bandSkyGeometry, screenBasis } = await import("../static/sky-field.mjs");
  const band = sampleBand({ low: 0.04, high: 0.04, bins: 1, directions: 8, seed: 45, tilt: 0 });
  const point = [13, -45, 22],
    modes = band[0].modes;
  const [coeff] = bandSkyGeometry(band, point);
  for (const n of [[0, 0, 1], photonDirection(61, -31), photonDirection(178, 81)]) {
    const bases = screenBasis(n);
    for (let l = 0; l <= 8; l++) {
      const expected = [0, 0, 0];
      for (const w of modes) {
        const wave = { axis: w.axis, e1: w.south, e2: w.east },
          phi = band[0].k * dot(point, w.axis) + w.phase;
        for (const type of ["T", "E"]) {
          const v = evaluate(angularKernel(n, wave, 0, [l], type)[0], phi, w.amplitude);
          v.forEach((x, i) => (expected[i] += x));
        }
      }
      bases.forEach((b, j) =>
        close(
          b.slice(l * l, (l + 1) ** 2).reduce((s, v, i) => s + v * coeff[l * l + i], 0),
          expected[j],
          1e-6,
        ),
      );
    }
  }
});
test("a central Gaussian has exactly isotropic illumination and zero polarization", async () => {
  const { radialWeights, sphericalBessel } = await import("../static/radial-field.mjs");
  for (let l = 1; l <= 8; l++)
    assert.ok(radialWeights([0.001, 0.01, 0.1, 1], [0], 20, false, false, l)[0].every((x) => x === 0));
  for (let l = 1; l < 8; l++)
    for (const x of [0.2, 2.5, 6.5, 10, 50])
      close(
        sphericalBessel(l + 1, x) + sphericalBessel(l - 1, x),
        ((2 * l + 1) / x) * sphericalBessel(l, x),
        1e-11,
      );
});
test("the past light cone weights scattering and ISW separately and integrates signed source terms", async () => {
  const { buildCone, coneFrame, coneTerms } = await import("../static/lightcone-field.mjs");
  const tau = [1, 2, 4, 8],
    bg = { tau, visibility: [1, 1, 0, 0], exp_m_kappa: [0, 0, 1, 1] };
  const fields = {};
  for (const q of ["delta_g", "phi", "psi", "shear_g", "pol0_g", "pol2_g", "v_b"]) fields[q] = [[0, 0, 0, 0]];
  fields.delta_g = [[4, 4, 4, 4]];
  fields.phi = [tau.map((x) => x * 2)];
  fields.v_b = [[1, 1, 1, 1]];
  fields.shear_g = [[8, 8, 8, 8]];
  const band = [{ k: 0.2, modes: [{ axis: [1, 0, 0], amplitude: 1, phase: 0.3 }] }],
    cone = buildCone(band, fields, bg, 8);
  const phase = 0.2 * 7 + 0.3;
  close(coneFrame(cone, 1, "doppler").source[0], -Math.sin(phase), 1e-7);
  close(coneFrame(cone, 1, "quadrupole").source[0], -2 * Math.cos(phase), 1e-7);
  close(coneFrame(cone, 1, "doppler").source[2], 0);
  close(coneFrame(cone, 8, "intrinsic").source[0], 0);
  close(coneFrame(cone, 8, "integrated").source[0], 2 * Math.cos(0.3), 1e-7);
  for (const time of [1, 1.5, 4.25, 8]) {
    const total = coneFrame(cone, time, "total").sky,
      parts = coneTerms.map((q) => coneFrame(cone, time, q).sky);
    const subtotal = coneFrame(cone, time, "primarySum");
    subtotal.source.forEach((v, i) =>
      close(v, subtotal.parts[0][i] + subtotal.parts[1][i] + subtotal.parts[2][i]),
    );
    subtotal.sky.forEach((v, i) => close(v, parts[0][i] + parts[1][i] + parts[2][i]));
    total.forEach((v, i) =>
      close(
        v,
        parts.reduce((s, a) => s + a[i], 0),
      ),
    );
  }
  const s1 = coneFrame(cone, 1, "intrinsic"),
    s2 = coneFrame(cone, 2, "intrinsic"),
    mid = coneFrame(cone, 1.5, "intrinsic");
  close(mid.sky[0], 0.5 * (0.75 * s1.source[0] + 0.25 * s2.source[0]));
});

test("an orthographic pick returns the same world direction after rotating the camera, including the poles", async () => {
  const { sphereCamera, visibleDirection, projectDirection, wrapLongitude } =
    await import("../static/sphere-projection.mjs");
  for (const lon of [-180, -56, 0, 123, 180, 360])
    for (const lat of [-90, -33, 0, 41, 90]) {
      const camera = sphereCamera(lon, lat);
      for (const [x, y] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [0.45, -0.23],
      ]) {
        const n = visibleDirection(camera, x, y);
        close(Math.hypot(...n), 1);
        const [u, v] = projectDirection(camera, n);
        close(u, x);
        close(v, y);
        close(dot(camera.front, n), Math.sqrt(Math.max(0, 1 - x * x - y * y)));
      }
      assert.equal(visibleDirection(camera, 0.9, 0.9), null);
      const wrapped = sphereCamera(wrapLongitude(lon + 360), lat);
      close(dot(camera.right, wrapped.right), 1);
    }
});

test("the two in-plane velocity components are the gradient of the chosen species' potential", async () => {
  const { conePlaneFields } = await import("../static/lightcone-field.mjs");
  const k = 0.012,
    half = 10,
    size = 21,
    axis = [0.36, 0.48, 0.8],
    phase = 0.75;
  const band = [{ k, variance: 1, modes: [{ amplitude: 1, axis, phase }] }];
  const fields = { psi: [[2, 4]], delta_g: [[4, 8]], v_g: [[1, 2]], v_b: [[-1, -2]] };
  const plane = conePlaneFields(band, fields, half, size, size);
  const index = 10 * size + 10,
    time = { lo: 0, hi: 1, f: 0.5 };
  for (const [key, sign] of [
    ["v_g", 1],
    ["v_b", -1],
  ]) {
    const { images, vectors } = plane.sample(time, key);
    close(images[0][index], 1.5 * Math.cos(phase), 1e-6);
    close(images[1][index], 3 * Math.cos(phase), 1e-6);
    close(images[2][index], (-sign * 1.5 * Math.cos(phase)) / k, 1e-5);
    for (const [axisIndex, stride] of [
      [0, 1],
      [1, size],
    ]) {
      const derivative = (images[2][index + stride] - images[2][index - stride]) / 2;
      close(vectors[axisIndex][index], sign * 1.5 * axis[axisIndex] * Math.sin(phase), 1e-6);
      close(vectors[axisIndex][index], derivative, 1e-5);
    }
  }
});

import { initialPhotonBand, initialTemperature, photonOrigin, photonPosition, streamingRms } from "../static/photon-field.mjs";
import { bandSkyGeometry, scalarBasis } from "../static/sky-field.mjs";

test("the scalar temperature at a point factors into the signed plane wave and its Legendre pattern", () => {
  const wave = planeWave(0, 42, 23);
  for (let l = 0; l <= 8; l++) {
    const phi = 0.61;
    const spatial = Math.cos(multipolePhase(l, phi));
    close(spatial, [Math.cos(phi), Math.sin(phi), -Math.cos(phi), -Math.sin(phi)][l % 4]);
    for (const n of [wave.axis, photonDirection(82, -34), photonDirection(15, 71)]) {
      const [kernel] = angularKernel(n, wave, 0, [l], "T");
      close(evaluate(kernel, phi)[0], spatial * legendre(l, dot(n, wave.axis)));
    }
  }
});

test("signed plane-wave Stokes components reverse after half a wavelength, preserving polarized intensity", () => {
  const wave = planeWave(), n = photonDirection(63, 42);
  for (const field of ["E", "B"]) {
    for (const m of [0, -2, 2]) {
      const [kernel] = angularKernel(n, wave, m, [2], field);
      const [, q, u] = evaluate(kernel, 0.73);
      const [, oppositeQ, oppositeU] = evaluate(kernel, 0.73 + Math.PI);
      assert.ok(Math.hypot(q, u) > 0.01);
      close(oppositeQ, -q);
      close(oppositeU, -u);
      close(Math.hypot(q, u), Math.hypot(oppositeQ, oppositeU));
    }
  }
});

test("photons from one point stay on a growing shell and carry its temperature through the observer", () => {
  const band = initialPhotonBand(true, 3), observer = [7, -13, 8], arrival = 50;
  for (const n of [photonDirection(32, 78), photonDirection(113, -49), [1, 0, 0]]) {
    const source = photonOrigin(observer, n, arrival);
    for (const distance of [0, 12.5, arrival, 91]) {
      const current = photonPosition(source, n, distance);
      close(Math.hypot(...current.map((v, i) => v - source[i])), distance);
      close(initialTemperature(band, photonOrigin(current, n, distance)), initialTemperature(band, source));
      if (distance === arrival) current.forEach((v, i) => close(v, observer[i]));
    }
  }
});

test("unpolarized free streaming projects to the measured local angular RMS at every displayed order", () => {
  const point = [12.5, 9, -6];
  for (const random of [false, true]) {
    const band = initialPhotonBand(random, 3);
    const geometry = bandSkyGeometry(band, point);
    const initial = streamingRms(band, geometry, 0);
    close(initial[0], Math.abs(initialTemperature(band, point)));
    for (const rms of initial.slice(1)) close(rms, 0);
    const distance = 91;
    const projected = new Float64Array(81);
    for (const [z, weight] of gauss(32)) {
      for (let i = 0; i < 64; i++) {
        const az = 2 * Math.PI * i / 64, sin = Math.sqrt(1 - z * z);
        const n = [sin * Math.cos(az), sin * Math.sin(az), z];
        const value = initialTemperature(band, photonOrigin(point, n, distance));
        scalarBasis(n).forEach((v, j) => { projected[j] += v * value * weight / 128; });
      }
    }
    streamingRms(band, geometry, distance).forEach((rms, l) => {
      const row = projected.slice(l * l, (l + 1) ** 2);
      close(rms, Math.sqrt(2 * l + 1) * Math.hypot(...row), 1e-10);
    });
  }
});

test("a wave crest preserves parity while its slope generates a dipole by transporting the initial temperature", () => {
  const band = initialPhotonBand(false, 1);
  const n = [1, 0, 0], point = [12.5, 0, 0];
  close(initialTemperature(band, photonOrigin(point, n, 12.5)), 1);
  const atCrest = streamingRms(band, bandSkyGeometry(band, [0, 0, 0]), 12.5);
  for (const l of [1, 3, 5, 7]) close(atCrest[l], 0);
  assert.ok(streamingRms(band, bandSkyGeometry(band, point), 12.5)[1] > 0);
});

import { buildCone, coneFrame, coneTerms, rayTemperatureHistory } from "../static/lightcone-field.mjs";

import { electronDistribution, sphericalCone, shellGeometry } from "../static/sphere-cone-field.mjs";
import { skyScaleHistory } from "../static/sky-field.mjs";

test("the electron's last-scattering sphere is internally tangent to ours along the selected ray", () => {
  const n = photonDirection(53, 27);
  for (const eta of [3, 9, 15]) {
    const { outer, radius, point, past } = shellGeometry(15, 3, eta, n);
    close(radius + past, outer);
    point.forEach((x, i) => close(x + past * n[i], outer * n[i]));
  }
});

test("electron-frame dipole is relative velocity and cannot polarize; quadrupole polarization vanishes on axis", () => {
  const row = a => [a, a];
  const fields = Object.fromEntries(Object.entries({delta_g: 0, v_g: 2, v_b: 1.5, shear_g: 0.4, pol0_g:0, pol2_g:0}).map(([key, v])=>[key,[row(v)]]));
  const sky = (phase, filter, n) => electronDistribution(
    [{k:1, modes:[{axis:[1,0,0],phase,amplitude:1}]}], fields, [], [0,10], [0,0,0], 4, n, filter);
  const dip = sky(Math.PI / 2, "incidentDipole", photonDirection(63,26));
  close(dot(dip.coeff, scalarBasis([1,0,0])), -0.5);
  close(dot(dip.coeff, scalarBasis([-1,0,0])), 0.5);
  close(Math.hypot(dip.q,dip.u), 0);
  const quad = sky(0, "incidentQuad", [0,1,0]);
  close(dot(quad.coeff, scalarBasis([1,0,0])), -1);
  close(dot(quad.coeff, scalarBasis([0,1,0])), 0.5);
  close(Math.hypot(quad.q,quad.u), 0.15);
  const axial = sky(0, "incidentQuad", [1,0,0]);
  close(Math.hypot(axial.q,axial.u), 0);
});

test("3D sources and accumulated temperature recover every 2D equatorial contribution for a non-axisymmetric band", () => {
  const band = sampleBand({low:0.04,high:0.8,bins:3,directions:5,seed:12,tilt:-0.04});
  const tau = Array.from({length:33},(_,i)=>i*2);
  const bg = {tau, visibility:tau.map(t=>Math.exp(-((t-12)**2)/8)), exp_m_kappa:tau.map(t=>1-Math.exp(-t/10))};
  const fields = Object.fromEntries(["delta_g","psi","phi","v_g","v_b","shear_g","pol0_g","pol2_g"].map((key,i) =>
    [key,band.map((b,j)=>tau.map(t=>Math.cos(t*b.k+i+j)))]));
  const directions = Array.from({length:24},(_,i)=>photonDirection(90,i*15));
  const ring = buildCone(band, fields, bg, 24);
  const sphere = sphericalCone(band, fields, bg, directions);
  for (const term of ["total","primarySum",...coneTerms]) {
    for (const time of [0,12.7,50.5,64]) {
      const data = sphere.sample(time,term);
      const expected = coneFrame(ring,time,term);
      directions.forEach((_,i)=>{
        for (let j = 0; j < 3; j++) close(data.parts[i][j], expected.parts[j][i], 2e-6);
        close(data.sky[i][0],expected.sky[i],4e-5);
      });
    }
  }
});

test("3D off-equator velocity is the gradient of the potential and integrated polarization uses the local screen", () => {
  const band = sampleBand({low:0.04,high:0.08,bins:2,directions:5,seed:3,tilt:0});
  const tau = [0,2,7], bg = {tau,visibility:[1,0.5,0.2],exp_m_kappa:[1,1,1]};
  const fields = Object.fromEntries(["delta_g","psi","phi","v_g","v_b","shear_g","pol0_g","pol2_g"].map((key,i)=>
    [key,band.map((_,j)=>tau.map(t=>Math.cos(t+j+i)))]));
  const n = photonDirection(49,27), model = sphericalCone(band,fields,bg,[n]);
  const point = n.map(x => 5*x);
  const potential = x => band.reduce((sum,b,j) => sum+b.modes.reduce((v,m) =>
    v - fields.v_b[j][1]*m.amplitude*Math.cos(b.k*dot(x,m.axis)+m.phase)/b.k,0),0);
  const dx = point.map((x,i) => x + n[i]*1e-4);
  const sx = point.map((x,i) => x - n[i]*1e-4);
  close(model.sample(2,"total").parts[0][2], -bg.visibility[1]*(potential(dx)-potential(sx))/2e-4);
  const pol = tau.map((t,i) => {
    const p=electronDistribution(band,fields,[],tau,n.map(x=>(7-t)*x),t,n,"incidentAll");
    return [p.q*bg.visibility[i],p.u*bg.visibility[i]];
  });
  const sky=model.sample(7,"total").sky[0];
  for (let j=0;j<2;j++) close(sky[j+1],pol[0][j]+3.5*pol[1][j]+2.5*pol[2][j],1e-9);
});

test("all three shells lose their color with the visibility, on a common time-independent scale", () => {
  const band = sampleBand({ low: 0.04, high: 0.08, bins: 2, directions: 3, seed: 6, tilt: 0 });
  const tau = [0, 1, 2];
  const fields = Object.fromEntries(["delta_g", "v_b", "psi", "phi", "shear_g", "pol0_g", "pol2_g"].map(
    key => [key, band.map(() => [1, 1, 1])],
  ));
  const directions = [photonDirection(61, 22)];
  const run = g => sphericalCone(band, fields, { tau, visibility: [1, g, 0], exp_m_kappa: [1,1,1] }, directions);
  const full = run(1).sample(1, "total").parts[0];
  const weak = run(0.001);
  const limit = weak.rateLimit;
  assert.ok(limit > 0);
  const faded = weak.sample(1, "total").parts[0];
  const transparent = weak.sample(2, "integrated").parts[0];
  full.forEach((v, i) => {
    assert.ok(Math.abs(v) > 1e-5);
    close(faded[i], 0.001 * v);
    close(transparent[i], 0);
  });
  assert.equal(weak.rateLimit, limit);
});

test("all-time temperature and polarization scales retain independent peaks for band and Gaussian seeds", () => {
  const channels = [
    { kind: "T", factor: 1, l: 0, table: [1, 3, 2] },
    { kind: "E", factor: 2, l: 2, table: [-4, 1, 2] },
  ];
  for (const band of [null, [{ variance: 1 }]]) {
    const scales = skyScaleHistory(channels, 3, band, channels.map(c => [c.table]), [[1], [1]]);
    close(scales.fixedT, 6);
    close(scales.fixedE, 16 / Math.sqrt(5));
    close(scales.T[0], 2);
    close(scales.E[1], 4 / Math.sqrt(5));
  }
});

test("observer-bound photons cool continuously while leaving a static well in both cone views", () => {
  // A triangular visibility pulse of unit integral, followed by free flight.
  const tau = [0, 0.001, 0.002, 1, 2, 3, 4];
  const bg = { tau, visibility: [0, 1000, 0, 0, 0, 0, 0], exp_m_kappa: [0, 0.5, 1, 1, 1, 1, 1] };
  const k = Math.PI / (2 * (4 - tau[1]));
  const phase = -k * (4 - tau[1]);
  const band = [{ k, variance: 1, modes: [{ axis: [1, 0, 0], amplitude: 1, phase }] }];
  const fields = {};
  for (const [key, value] of Object.entries({
    delta_g: 8 / 3,
    phi: -1,
    psi: -1,
    v_b: 0,
    shear_g: 0,
    pol0_g: 0,
    pol2_g: 0,
  }))
    fields[key] = [tau.map(() => value)];
  const directions = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const ring = buildCone(band, fields, bg, 4);
  const sphere = sphericalCone(band, fields, bg, directions);
  for (const time of [tau[2], 1.25, 2.5, 3, 4]) {
    const gravity = -1 + Math.cos(k * (4 - time) + phase);
    for (const [term, expected] of [
      ["gravity", gravity],
      ["integrated", 0],
      ["intrinsic", 2 / 3],
      ["primarySum", 2 / 3 + gravity],
      ["total", 2 / 3 + gravity],
    ]) {
      close(coneFrame(ring, time, term).sky[0], expected, 1e-7);
      close(sphere.sample(time, term).sky[0][0], expected, 1e-7);
    }
  }
  for (let t = 0; t < tau.length; t++)
    close(coneFrame(ring, tau[t], "gravity").sky[0], ring.rayHistory[1][4 * t]);
  // With a different phase the observer is in a nonzero potential. Every ray
  // then gets the same endpoint shift; angular differences are preserved.
  const shifted = [{ ...band[0], modes: [{ ...band[0].modes[0], phase: 0.37 }] }];
  const other = buildCone(shifted, fields, bg, 4);
  const otherSphere = sphericalCone(shifted, fields, bg, directions).sample(4, "total");
  const final = coneFrame(other, 4, "total");
  for (let i = 0; i < 4; i++) {
    const oldSky = other.integrals.reduce((v, row) => v + row[4 * (tau.length - 1) + i], 0);
    close(final.sky[i] - oldSky, Math.cos(0.37));
    if (i < 2) close(otherSphere.sky[i][0] - oldSky, Math.cos(0.37), 1e-7);
  }
});

test("time-varying spatially uniform lapse cancels between the path redshift and ISW in free flight", () => {
  const tau = [0, 1, 2, 3, 4],
    bg = { tau, visibility: [0, 1, 0, 0, 0], exp_m_kappa: [0, 0.5, 1, 1, 1] };
  const band = [{ k: 0, variance: 1, modes: [{ axis: [1, 0, 0], phase: 0, amplitude: 1 }] }];
  const fields = Object.fromEntries(
    ["delta_g", "phi", "v_b", "shear_g", "pol0_g", "pol2_g"].map((key) => [key, [tau.map(() => 0)]]),
  );
  fields.psi = [tau.slice()];
  const ring = buildCone(band, fields, bg, 4),
    sphere = sphericalCone(band, fields, bg, [[0, 0, 1]]);
  for (const [term, change] of [
    ["gravity", -1.5],
    ["integrated", 1.5],
    ["total", 0],
  ]) {
    close(coneFrame(ring, 3.5, term).sky[0] - coneFrame(ring, 2, term).sky[0], change);
    close(sphere.sample(3.5, term).sky[0][0] - sphere.sample(2, term).sky[0][0], change);
  }
});

test("SW at scattering and along the path share today's mean-subtracted sky", () => {
  const tau = Float32Array.of(0, 1, 2, 3, 4);
  const bg = { tau, visibility: [0, 1, 0, 0, 0], exp_m_kappa: [0, 0.5, 1, 1, 1] };
  const k = 0.82, phase = 0.31;
  const band = [{ k, variance: 1, modes: [{ axis: [0, 0, 1], phase, amplitude: 1 }] }];
  const fields = Object.fromEntries(Object.entries({
    delta_g: 1, psi: 2, phi: 0, v_b: 0.7, shear_g: 0.25, pol0_g: 0, pol2_g: 0,
  }).map(([key, value]) => [key, [tau.map(() => value)]]));
  fields.phi = [tau.slice()];
  // For a polar wave, equal steps in mu integrate the full sky; the entire
  // equatorial great circle has mu=0 and a different mean.
  const n = 256;
  const directions = Array.from({ length: n }, (_, j) => {
    const mu = (2 * j + 1) / n - 1;
    return [Math.sqrt(1 - mu * mu), 0, mu];
  });
  const sphere = sphericalCone(band, fields, bg, [...directions, [1, 0, 0]]);
  const ring = buildCone(band, fields, bg, 8);
  for (const sw of ["swEmission", "swPath"]) {
    for (const reference of ["skyRelative", "skyAbsolute"]) {
      const first = 2, last = 4, azimuth = 3;
      const history = rayTemperatureHistory(ring, first, last, azimuth, sw, reference);
      for (let t = first; t <= last; t++) {
        coneTerms.forEach((term, j) => {
          close(history[j][t - first], coneFrame(ring, tau[t], term, sw, reference).sky[azimuth], 1e-7);
        });
      }
    }
  }
  for (const term of [...coneTerms, "primarySum", "total"]) {
    for (const time of [1.35, 3.4, 4]) {
      for (const sw of ["swEmission", "swPath"]) {
        const raw = sphere.sample(time, term, sw, "skyAbsolute");
        const relative = sphere.sample(time, term, sw, "skyRelative");
        const equator = coneFrame(ring, time, term, sw, "skyRelative");
        close(relative.sky.slice(0, n).reduce((s, row) => s + row[0], 0) / n, 0, 2e-5);
        close(equator.mean, raw.mean);
        close(equator.sky[0], relative.sky[n][0], 1e-7);
        relative.sky.forEach(([t, q, u], i) => {
          close(t + relative.mean, raw.sky[i][0]);
          close(q, raw.sky[i][1]);
          close(u, raw.sky[i][2]);
        });
      }
    }
    const a = sphere.sample(4, term, "swPath", "skyRelative");
    const b = sphere.sample(4, term, "swEmission", "skyRelative");
    a.sky.forEach((row, i) => close(row[0], b.sky[i][0]));
  }
  for (const time of [0, 2.25, 4]) {
    const { potential, parts } = sphere.sample(time, "gravity", "swPath");
    const equator = coneFrame(ring, time, "gravity", "swEmission");
    const expected = 2 * Math.cos(phase);
    close(potential[n], expected);
    close(equator.potential[0], expected);
    close(parts[n][1], 0);
    close(equator.parts[1][0], 0);
    close(equator.sky[0], time === 0 ? 0 : expected, 1e-7);
    close(potential[0], 2 * Math.cos(k * (4 - time) * directions[0][2] + phase));
  }
  assert.ok(Math.abs(coneFrame(ring, 3.4, "gravity", "swEmission", "skyRelative").sky[0]) > 0.01);
});

test("recombination Stokes playback separates scalar and tensor skies and integrates signed Q/U", async () => {
  const { recombinationStokes } = await import("../static/recombination-field.mjs");
  const tau = [1, 3, 7];
  const rates = [0, 1, 2].flatMap(i => [i, 1 - i, 2*i, 0, -i, i]);
  const sky = recombinationStokes(tau, rates, 1);
  const at = (lo, hi, f, ...options) => sky.sample({lo, hi, f}, ...options)[0].slice(1).map(x => x / 2.7255e6);
  for (const kind of ["recInstant", "recCumulative"])
    assert.deepEqual(at(1, 2, 0.5, kind, false, true), [0, 0]);
  assert.deepEqual(at(0, 0, 0, "recCumulative", true, false), [0, 0]);
  assert.deepEqual(at(1, 2, 0.5, "recCumulative", false, false), [3.5, 0.5]);
  assert.deepEqual(at(1, 2, 0.5, "recInstant", true, false), [1.5, 1.5]);
  assert.deepEqual(at(1, 2, 0.5, "recCumulative", true, false), [3.5, 3.5]);
  assert.deepEqual(at(1, 2, 0.5, "recInstant", true, true), [-1.5, 1.5]);

});

test("moving recombination shells and Stokes source sample the same inward rays", async () => {
  const { recombinationShells, recombinationRates, recombinationStokes } = await import("../static/recombination-field.mjs");
  const { sphericalCone } = await import("../static/sphere-cone-field.mjs");
  const tau = [0, 0.5, 1, 1.5, 2], times = tau.slice(1, 4);
  const bg = { tau, visibility: [0, 0, 1, 1, 0], exp_m_kappa: [0, 0, 0.3, 1, 1] };
  const k = 0.7, phase = 0.32, amplitude = 1.2;
  const band = [{ k, variance: 1, modes: [{ axis: [1,0,0], amplitude, phase }] }];
  const fields = Object.fromEntries(Object.entries({v_g: 1, v_b: 1, delta_g: 0, phi: 0, psi: 0,
    shear_g: 0.5, pol0_g: 0.4, pol2_g: -0.2}).map(([key, val]) => [key, [tau.map(() => val)]]));
  const directions = [[1,0,0], [0,1,0], [1/Math.sqrt(3), Math.sqrt(2/3),0], [0.6,0,0.8]];
  const count = directions.length;
  const shells = recombinationShells(band, fields, bg, times, directions);
  const rates = recombinationRates(band, fields, bg, times, directions, 1, new Float32Array(times.length*4*count));
  const stokes = recombinationStokes(times, rates, count);
  const cone = sphericalCone(band, fields, bg, directions);
  for (const t of [0.5,0.73,1,1.3,1.5]) {
    const [dip, quad] = shells.sample(t);
    directions.forEach(([mu], i) => {
      const angle = k*(2-t)*mu+phase;
      close(dip[i], Math.abs(amplitude*Math.sin(angle))/Math.sqrt(3));
      close(quad[i], Math.abs(1.25*amplitude*Math.cos(angle))/Math.sqrt(5));
    });
  }
  const cell = (lo, hi, f, kind) => stokes.sample({lo,hi,f},kind,false,false);
  const instant = cell(0, 1, 1, "recInstant");
  close(instant[0][1], 0); close(instant[0][2], 0);
  assert(Math.abs(instant[2][1])>1); // The transverse polarization survives even at the radial P2 node.
  assert(cell(0,0,0,"recInstant").every(row => row.every(v => v===0)));
  for (const [t,lo,hi,f] of [[1,0,1,1], [1.25,1,2,0.5],[1.5,1,2,1]]) {
    const sky = cone.sample(t,"total").sky;
    const rec = cell(lo,hi,f,"recCumulative");
    sky.forEach((row,i) => {
      close(rec[i][1]/2.7255e6, row[1], 1e-8); close(rec[i][2]/2.7255e6, row[2], 1e-8);
    });
  }
});


test("local RMS combines waves before squaring and retains transverse TT strain", async () => {
  const {recombinationShells} = await import("../static/recombination-field.mjs");
  const times = [1,2], bg = {tau:times}, directions = [[1,0,0],[0,1,0],[0,0,1]];
  const mode = {axis:[0,0,1],amplitude:1,phase:Math.PI/4};
  const make = modes => [{k:1,variance:1,modes}];
  const fields = {v_g:[[1,1]],shear_g:[[1,1]]};
  const cancelled = recombinationShells(make([mode,{...mode,phase:mode.phase+Math.PI}]),fields,bg,times,directions);
  for(const row of cancelled.sample(1.3)) for(const v of row) close(v,0);
  const bins = [{...make([{...mode,shape:[1,-1,0,0,0]}])[0],hprime:[2,2],quadrupole:[1,1]}];
  const tensor = recombinationShells(make([mode]),fields,bg,times,directions,bins);
  const [strain,quad] = tensor.sample(1.5,true);
  directions.forEach((n,i)=>{
    const c = Math.abs(Math.cos(.5*n[2]+mode.phase));
    close(strain[i],Math.SQRT2*c);
    close(quad[i],c/Math.sqrt(30));
  });
});
