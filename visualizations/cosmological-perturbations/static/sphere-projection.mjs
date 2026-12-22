import { cross, dot, photonDirection } from "./physics.mjs";

export const wrapLongitude = (degrees) => ((((degrees + 180) % 360) + 360) % 360) - 180;
export function sphereCamera(longitude, latitude) {
  const front = photonDirection(90 - latitude, longitude);
  // Defining east from longitude also keeps the basis valid at either pole.
  const az = (longitude * Math.PI) / 180,
    right = [-Math.sin(az), Math.cos(az), 0],
    up = cross(front, right);
  return { front, right, up };
}
export function visibleDirection(camera, x, y) {
  const z = 1 - x * x - y * y;
  if (z < -1e-12) return null;
  return camera.front.map((v, i) => Math.sqrt(Math.max(0, z)) * v + x * camera.right[i] + y * camera.up[i]);
}
export function projectDirection(camera, n) {
  return [dot(n, camera.right), dot(n, camera.up)];
}
