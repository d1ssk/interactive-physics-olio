// A fixed grid of physical propagation directions feeds a movable orthographic camera.
// A camera change reprojects the cached samples, including their tangent-plane sticks.
import { dot, frame, photonDirection, TAU } from "./physics.mjs";
import { canvas, heat, tr } from "./ui.mjs";
import { projectDirection, sphereCamera, visibleDirection, wrapLongitude } from "./sphere-projection.mjs";
const cx = 210,
  cy = 157;
const gridLines = [
  ...[30, 60, 90, 120, 150].map((lat) => Array.from({ length: 121 }, (_, i) => photonDirection(lat, i * 3))),
  ...[0, 45, 90, 135, 180, 225, 270, 315].map((lon) =>
    Array.from({ length: 61 }, (_, i) => photonDirection(i * 3, lon)),
  ),
];
const defaultPalette = Array.from({ length: 2049 }, (_, i) => heat(i / 1024 - 1));

const colorFields = {
  T: { label: "Temperature ΔT/T", sample: ([t]) => t },
  P: { label: "Linear polarization |P|", sample: ([, q, u]) => Math.hypot(q, u) },
  Q: { label: "Stokes Q", sample: ([, q]) => q },
  U: { label: "Stokes U", sample: ([, , u]) => u },
};

// The axial profile is fixed in units of the sphere radius. Only the two
// exposed ends have surfaces. Revolve each profile around the wavevector.
const arrowTail = [[-1.24, 0], [-1.24, 0.022], [-1, 0.022]];
const arrowHead = [[1, 0.022], [1.12, 0.022], [1.12, 0.060], [1.24, 0]];
const arrowSides = 32;
const arrowRing = Array.from({ length: arrowSides + 1 }, (_, i) => {
  const angle = TAU * i / arrowSides;
  return [Math.cos(angle), Math.sin(angle)];
});

function drawWaveArrow(g, camera, axis, radius) {
  const [x, y] = projectDirection(camera, axis);
  const across = Math.hypot(x, y);
  const depth = dot(axis, camera.front);
  const angle = Math.atan2(-y, x);
  // Express a screen-fixed light from the upper left in the rotated view.
  const lightX = -0.4 * Math.cos(angle) - 0.6 * Math.sin(angle);
  const lightY = 0.4 * Math.sin(angle) - 0.6 * Math.cos(angle);
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  g.scale(radius, radius);

  // In this rotated view the projected axis points right. The perpendicular
  // cross section projects to an ellipse, including a full circle end-on.
  function ringAt([along, width]) {
    return arrowRing.map(([c, s]) => [along * across + width * c * depth, width * s]);
  }
  for (const profile of [arrowTail, arrowHead]) {
    g.save();
    if (profile[0][0] * depth < 0) {
      g.beginPath();
      g.rect(-2, -2, 4, 4);
      g.moveTo(1, 0);
      g.arc(0, 0, 1, 0, TAU);
      g.clip("evenodd");
    }
    const rings = profile.map(ringAt);
    // Paint the shoulder and shaft in depth order where the cone overhangs them.
    for (let step = 0; step < rings.length - 1; step++) {
      const j = depth >= 0 ? step : rings.length - 2 - step;
      const axial = profile[j][1] - profile[j + 1][1];
      const radial = profile[j + 1][0] - profile[j][0];
      const norm = Math.hypot(axial, radial);
      for (let i = 0; i < arrowSides; i++) {
        const phi = TAU * (i + 0.5) / arrowSides;
        const c = Math.cos(phi), s = Math.sin(phi);
        const nz = (axial * depth - radial * c * across) / norm;
        if (nz <= 0) continue;
        const nx = (axial * across + radial * c * depth) / norm;
        const ny = radial * s / norm;
        const light = Math.max(0, nx * lightX + ny * lightY + nz * 0.69);
        const shade = Math.round(48 * light);
        g.fillStyle = g.strokeStyle = `rgb(${shade}, ${shade}, ${shade})`;
        g.lineWidth = 0.45 / radius;
        g.beginPath();
        g.moveTo(...rings[j][i]);
        g.lineTo(...rings[j][i + 1]);
        g.lineTo(...rings[j + 1][i + 1]);
        g.lineTo(...rings[j + 1][i]);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }
  g.restore();
}

export function hemisphere(host, label, longitude, latitude, { onPick, onView, count = 89, waveArrow = false, stickDirections = null } = {}) {
  const R = waveArrow ? 122 : 139;
  const c = canvas(host, 420, 330, label),
    element = c.element;
  let camera = sphereCamera(longitude, latitude),
    animation = 0;
  element.classList.add("direction-sphere");
  element.tabIndex = 0;
  element.title = tr(onPick ? "spherePickGesture" : "sphereGesture");
  element.setAttribute("aria-label", tr(label) + ". " + element.title);
  const cols = 2 * (count - 1),
    rows = count,
    tiles = [],
    sticks = [];
  for (let row = 0; row < rows; row++) {
    const polar = (180 * row) / (rows - 1);
    const stickRow = row % Math.max(1, Math.round((rows - 1) / 18)) === 0;
    const nSticks = Math.max(1, Math.round(36 * Math.sin((polar * Math.PI) / 180)));
    for (let col = 0; col < cols; col++) {
      const n = photonDirection(polar, (360 * col) / cols);
      tiles.push({ n });
      if (stickRow && col === Math.round((Math.round((col * nSticks) / cols) * cols) / nSticks))
        sticks.push({ n, basis: frame(n), index: row * cols + col });
    }
  }
  const polarizationSticks = stickDirections?.map((n, index) => ({ n, basis: frame(n), index })) ?? sticks;
  const texture = document.createElement("canvas");
  texture.width = texture.height = count;
  const context = texture.getContext("2d"),
    pixels = context.createImageData(count, count);
  const footprint = [];
  const step = (2 * R) / (count - 1);
  for (let j = 0; j < count; j++)
    for (let i = 0; i < count; i++) {
      const x = (2 * i) / (count - 1) - 1,
        y = 1 - (2 * j) / (count - 1),
        r = Math.hypot(x, y);
      if (r > 1 + (2 * step) / R) continue;
      const scale = Math.max(1, r);
      footprint.push({ x: x / scale, y: y / scale, pixel: 4 * (j * count + i) });
    }
  function updateProjection() {
    for (const p of footprint) {
      const n = visibleDirection(camera, p.x, p.y);
      const col = ((Math.atan2(n[1], n[0]) / TAU + 1) % 1) * cols,
        row = (Math.acos(Math.max(-1, Math.min(1, n[2]))) / Math.PI) * (rows - 1);
      const i = Math.floor(col),
        j = Math.min(rows - 2, Math.floor(row)),
        k = (i + 1) % cols;
      p.a = j * cols + i;
      p.b = j * cols + k;
      p.fx = col - i;
      p.fy = row - j;
    }
  }
  let dirty = true, radiusFraction = 1;
  function setView(lon, lat) {
    longitude = lon;
    latitude = lat;
    camera = sphereCamera(lon, lat);
    dirty = true;
    if (!animation)
      animation = requestAnimationFrame(() => {
        animation = 0;
        c.paint();
      });
  }
  function change(lon, lat, commit) {
    const x = wrapLongitude(lon),
      y = Math.max(-90, Math.min(90, lat));
    onView(x, y, commit);
  }
  const point = (e) => {
    const [u, v] = c.point(e);
    return radiusFraction > 0 ? [(u * 420 - cx) / (R * radiusFraction), (cy - v * 330) / (R * radiusFraction)] : [2, 2];
  };
  let drag = null,
    suppressClick = false;
  element.onpointerdown = (e) => {
    if (drag || !e.isPrimary || e.button !== 0 || !visibleDirection(camera, ...point(e))) return;
    suppressClick = false;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lon: longitude, lat: latitude, active: false };
    element.setPointerCapture(e.pointerId);
  };
  function move(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.active && Math.hypot(dx, dy) < 4) return;
    drag.active = true;
    element.classList.add("rotating");
    const rect = element.getBoundingClientRect();
    change(
      drag.lon - (((dx * 420) / (rect.width * R)) * 180) / Math.PI,
      drag.lat + (((dy * 330) / (rect.height * R)) * 180) / Math.PI,
      false,
    );
  }
  element.onpointermove = move;
  function finish(e) {
    if (!drag || drag.id !== e.pointerId) return;
    if (e.type === "pointerup") move(e);
    suppressClick = drag.active || e.type !== "pointerup";
    if (drag.active) change(longitude, latitude, true);
    drag = null;
    element.classList.remove("rotating");
    if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
  }
  element.onpointerup = element.onpointercancel = element.onlostpointercapture = finish;
  element.onclick = (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const n = visibleDirection(camera, ...point(e));
    if (n && onPick) onPick(n);
  };
  element.onkeydown = (e) => {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (!arrows[e.key]) return;
    e.preventDefault();
    const [x, y] = arrows[e.key];
    change(longitude + 10 * x, latitude + 10 * y, true);
  };
  function project(n) {
    const [x, y] = projectDirection(camera, n);
    return [cx + R * x, cy - R * y];
  }
  return {
    tiles,
    setView,
    draw(values, selected, scale, colorField, showSticks, axis, options = {}) {
      const { stickScale = scale, showAxes = false, palette = defaultPalette } = options;
      radiusFraction = options.radiusFraction ?? 1;
      const { label, sample } = colorFields[colorField];
      const colors = Float64Array.from(values, v => sample(v) / scale);
      c.paint((g, width, height) => {
        if (dirty) {
          updateProjection();
          dirty = false;
        }
        g.clearRect(0, 0, width, height);
        g.scale(width / 420, height / 330);
        g.save();
        g.translate(cx, cy);
        g.scale(radiusFraction, radiusFraction);
        g.translate(-cx, -cy);
        for (const p of footprint) {
          const a = colors[p.a] + p.fx * (colors[p.b] - colors[p.a]);
          const d = colors[p.a + cols] + p.fx * (colors[p.b + cols] - colors[p.a + cols]);
          const v = a + p.fy * (d - a);
          const color = palette[Math.max(0, Math.min(2048, Math.round(1024 * (1 + v))))];
          pixels.data.set(color, p.pixel);
          pixels.data[p.pixel + 3] = 255;
        }
        context.putImageData(pixels, 0, 0);
        g.save();
        g.beginPath();
        g.arc(cx, cy, R, 0, TAU);
        g.clip();
        g.drawImage(texture, cx - R - step / 2, cy - R - step / 2, count * step, count * step);
        g.lineWidth = 0.6;
        g.strokeStyle = "rgba(70,72,70,.28)";
        for (const line of gridLines) {
          let active = false;
          g.beginPath();
          for (const n of line) {
            if (dot(n, camera.front) < 0) {
              active = false;
              continue;
            }
            const [x, y] = project(n);
            if (active) g.lineTo(x, y);
            else g.moveTo(x, y);
            active = true;
          }
          g.stroke();
        }
        if (showSticks) {
          g.beginPath();
          g.lineWidth = 1.6;
          g.strokeStyle = "#272d31";
          for (const { n, basis, index } of polarizationSticks) {
            if (dot(n, camera.front) <= 0) continue;
            const [, q, u] = (options.stokes ?? values)[index],
              p = Math.hypot(q, u);
            if (p < stickScale * 0.003) continue;
            const a = Math.atan2(u, q) / 2,
              d = basis.south.map((v, i) => v * Math.cos(a) + basis.east[i] * Math.sin(a));
            const length = 8 * Math.min(1, p / stickScale),
              [sx, sy] = projectDirection(camera, d),
              [x, y] = project(n);
            g.moveTo(x - length * sx, y + length * sy);
            g.lineTo(x + length * sx, y - length * sy);
          }
          g.stroke();
        }
        if (options.planeNormal) {
          const { south, east } = frame(options.planeNormal);
          g.save();
          g.strokeStyle = "#484351";
          g.lineWidth = 1.5;
          g.setLineDash([4, 3]);
          g.beginPath();
          let visible = false;
          for (let i = 0; i <= 144; i++) {
            const a = TAU * i / 144;
            const n = south.map((v, j) => Math.cos(a) * v + Math.sin(a) * east[j]);
            if (dot(n, camera.front) < 0) {
              visible = false;
              continue;
            }
            const xy = project(n);
            if (visible) g.lineTo(...xy);
            else g.moveTo(...xy);
            visible = true;
          }
          g.stroke();
          g.restore();
        }
        if (selected && dot(selected, camera.front) >= 0) {
          const [x, y] = project(selected);
          if (options.showBasis) {
            const basis = frame(selected);
            g.save();
            g.font = "bold 12px Arial, sans-serif";
            g.textAlign = "center";
            for (const [i, vector] of [basis.south, basis.east].entries()) {
              const [dx, dy] = projectDirection(camera, vector);
              g.beginPath();
              g.moveTo(x, y);
              g.lineTo(x + 19 * dx, y - 19 * dy);
              g.lineWidth = 3.5;
              g.strokeStyle = "white";
              g.stroke();
              g.strokeStyle = "#222";
              g.lineWidth = 1.5;
              g.stroke();
              g.lineWidth = 3;
              g.strokeStyle = "white";
              g.fillStyle = "#222";
              g.strokeText(String(i + 1), x + 25 * dx, y - 25 * dy + 3);
              g.fillText(String(i + 1), x + 25 * dx, y - 25 * dy + 3);
            }
            g.restore();
          }
          g.beginPath();
          g.arc(x, y, 4.5, 0, TAU);
          g.fillStyle = "white";
          g.fill();
          g.strokeStyle = "#242525";
          g.stroke();
        }
        g.restore();
        g.beginPath();
        g.arc(cx, cy, R, 0, TAU);
        g.strokeStyle = "#74726a";
        g.lineWidth = 1;
        g.stroke();
        g.fillStyle = "#343633";
        g.font = Math.max(13, (14 * 420) / width) + "px Inter, Arial, sans-serif";
        g.textAlign = "center";
        if (showAxes) {
          for (let i = 0; i < 3; i++)
            for (const sign of [-1, 1]) {
              const n = [0, 0, 0];
              n[i] = sign;
              if (dot(n, camera.front) <= 0) continue;
              const [x, y] = project(n);
              g.fillText((sign > 0 ? "+" : "−") + "xyz"[i], x, y - 3);
            }
        }
        if (axis && waveArrow) {
          drawWaveArrow(g, camera, axis, R);
        } else if (axis && dot(axis, camera.front) >= 0) {
          const [x, y] = project(axis);
          g.fillText("k̂", x, y - 6);
        }
        g.restore();
        if (radiusFraction === 0) {
          g.beginPath();
          g.arc(cx, cy, 2, 0, TAU);
          g.fillStyle = options.pointColor ?? "#343633";
          g.fill();
          g.fillStyle = "#343633";
        }
        g.textAlign = "center";
        g.font = Math.max(13, (14 * 420) / width) + "px Inter, Arial, sans-serif";
        g.fillText(options.caption ?? label, cx, 322);
      });
    },
  };
}
