import { dot, TAU } from "./physics.mjs";
import { sampleBand } from "./band-field.mjs";
import { sphericalBessel } from "./radial-field.mjs";
import { skyOrder, skySize } from "./sky-field.mjs";

export const referenceWavelength = 100; // comoving Mpc
export function initialPhotonBand(random, seed) {
  const k = TAU / referenceWavelength;
  if (random) return sampleBand({ low: k / 1.5, high: k * 1.5, bins: 3, directions: 5, seed, tilt: 0 });
  return [{ k, modes: [{ axis: [1, 0, 0], amplitude: 1, phase: 0 }] }];
}
export function photonPosition(origin, n, distance) {
  return origin.map((v, i) => v + distance * n[i]);
}
export function photonOrigin(point, n, distance) {
  return photonPosition(point, n, -distance);
}
export function initialTemperature(band, point) {
  let value = 0;
  for (const { k, modes } of band)
    for (const mode of modes) value += mode.amplitude * Math.cos(k * dot(mode.axis, point) + mode.phase);
  return value;
}

// The addition theorem expands exp(-ik·n s) in spherical Bessel functions.
// Each scaled real harmonic has sky-mean square 1/(2ell+1).
export function streamingRms(band, geometry, distance) {
  const rms = new Float64Array(skyOrder + 1);
  const coeff = new Float64Array(skySize);
  for (let l = 0; l <= skyOrder; l++) {
    const size = 2 * l + 1;
    band.forEach(({ k }, j) => {
      const transfer = size * sphericalBessel(l, k * distance);
      for (let i = l * l; i < (l + 1) ** 2; i++) coeff[i] += transfer * geometry[j][i];
    });
    for (let i = l * l; i < (l + 1) ** 2; i++) rms[l] += coeff[i] ** 2 / size;
    rms[l] = Math.sqrt(rms[l]);
  }
  return rms;
}
