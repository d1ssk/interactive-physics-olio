// The fixed x-y slice intersects each expanding shell in a circle.
import { initialTemperature, photonPosition, referenceWavelength } from "./photon-field.mjs";
import { TAU } from "./physics.mjs";
import { canvas, heat } from "./ui.mjs";

const width = 420, height = 330;
const bounds = { left: 36, right: 412, top: 12, bottom: 294 };
const cx = (bounds.left + bounds.right) / 2, cy = (bounds.top + bounds.bottom) / 2;
export const flightHalfWidth = 1.3 * referenceWavelength;
const scale = (bounds.right - bounds.left) / (2 * flightHalfWidth);
export const flightHalfHeight = (bounds.bottom - bounds.top) / (2 * scale);
const spacing = 0.2 * referenceWavelength;
const directions = Array.from({ length: 16 }, (_, i) => {
  const angle = TAU * i / 16;
  return [Math.cos(angle), Math.sin(angle)];
});

export function flightParticles(host, selectPoint) {
  const view = canvas(host, width, height, "particleFlight");
  view.element.classList.add("interactive");
  view.element.onclick = event => {
    const [u, v] = view.point(event), x = u * width, y = v * height;
    if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom)
      selectPoint((x - cx) / scale, (cy - y) / scale);
  };

  let groups = [];
  function sample(band, limit, depth) {
    groups = [];
    const nx = Math.floor(flightHalfWidth / spacing), ny = Math.floor(flightHalfHeight / spacing);
    for (let j = -ny; j <= ny; j++) {
      for (let i = -nx; i <= nx; i++) {
        const origin = [i * spacing, j * spacing];
        const rgb = heat(initialTemperature(band, [...origin, depth]) / limit);
        groups.push({ origin, color: "rgb(" + rgb.join(",") + ")" });
      }
    }
  }

  function draw(distance, point) {
    view.paint((g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.scale(w / width, h / height);
      g.save();
      g.beginPath();
      g.rect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      g.clip();

      function disk(x, y, radius) {
        g.moveTo(x + radius, y);
        g.arc(x, y, radius, 0, TAU);
      }
      for (const { origin, color } of groups) {
        g.beginPath();
        if (distance === 0) {
          disk(cx + scale * origin[0], cy - scale * origin[1], 4.5);
        } else {
          for (const n of directions) {
            const [x, y] = photonPosition(origin, n, distance);
            disk(cx + scale * x, cy - scale * y, 1.5);
          }
        }
        g.fillStyle = color;
        g.strokeStyle = "rgba(50,56,60,.36)";
        g.lineWidth = 0.55;
        g.fill();
        g.stroke();
      }

      // A white under-stroke keeps the observer visible against both color extremes.
      const observerX = cx + scale * point[0], observerY = cy - scale * point[1];
      g.beginPath();
      g.moveTo(observerX - 7, observerY);
      g.lineTo(observerX + 7, observerY);
      g.moveTo(observerX, observerY - 7);
      g.lineTo(observerX, observerY + 7);
      g.strokeStyle = "white";
      g.lineWidth = 3.7;
      g.stroke();
      g.strokeStyle = "#24292d";
      g.lineWidth = 1.45;
      g.stroke();
      g.restore();

      g.strokeStyle = "#8c8981";
      g.lineWidth = 0.7;
      g.strokeRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      g.fillStyle = "#393633";
      g.font = "12px Arial, sans-serif";
      g.textAlign = "center";
      for (const x of [-100, -50, 0, 50, 100]) g.fillText(String(x), cx + scale * x, bounds.bottom + 14);
      g.fillText("x [Mpc]", cx, height - 4);
      g.textAlign = "right";
      for (const y of [-50, 0, 50]) g.fillText(String(y), bounds.left - 4, cy - scale * y + 4);
      g.save();
      g.translate(10, cy);
      g.rotate(-Math.PI / 2);
      g.textAlign = "center";
      g.fillText("y [Mpc]", 0, 0);
      g.restore();
    });
  }
  return { sample, draw };
}
