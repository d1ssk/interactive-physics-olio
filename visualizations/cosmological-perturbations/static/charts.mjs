import { canvas, el, heat, num } from "./ui.mjs";

export const symmetricLog = (value, threshold) =>
  (Math.sign(value) * Math.log1p(Math.abs(value) / threshold)) / Math.LN10;

// Interpolate cell values before applying the color scale. Indices may be fractional.
export function sampleGrid(values, width, height, x, y, offset = 0) {
  const i = Math.min(width - 2, Math.max(0, Math.floor(x)));
  const j = Math.min(height - 2, Math.max(0, Math.floor(y)));
  const a = Math.max(0, Math.min(1, x - i)),
    b = Math.max(0, Math.min(1, y - j));
  const n = offset + j * width + i;
  const top = values[n] + a * (values[n + 1] - values[n]);
  const bottom = values[n + width] + a * (values[n + width + 1] - values[n + width]);
  return top + b * (bottom - top);
}
export function gridPosition(axis, value) {
  let lo = 0,
    hi = axis.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (axis[mid] <= value) lo = mid;
    else hi = mid;
  }
  return lo + Math.max(0, Math.min(1, (value - axis[lo]) / (axis[hi] - axis[lo])));
}
export function fieldMap(host, label, width, height, xBounds = [-1, 1], yBounds = [-1, 1], equal = false) {
  const c = canvas(host, width, equal ? width : height, label);
  const raster = document.createElement("canvas");
  const rasterContext = raster.getContext("2d");
  const palette = Array.from({ length: 2049 }, (_, i) => heat(i / 1024 - 1));
  return {
    draw(fn, xLabel, yLabel, markers = [], lines = [], transform = (x) => x, limit = null, image = null) {
      return c.paint((g, width, height) => {
        const right = image ? 16 : 23,
          bottom = image ? 36 : 48;
        let left = image ? 51 : 61,
          top = image ? 8 : 16;
        let W = Math.max(2, Math.floor(width - left - right)),
          H = Math.max(2, Math.floor(height - top - bottom));
        if (equal) {
          const pixelsPerUnit = Math.min(W / (xBounds[1] - xBounds[0]), H / (yBounds[1] - yBounds[0]));
          const w = Math.round(pixelsPerUnit * (xBounds[1] - xBounds[0])),
            h = Math.round(pixelsPerUnit * (yBounds[1] - yBounds[0]));
          left += (W - w) / 2;
          top += (H - h) / 2;
          W = w;
          H = h;
        }
        this.bounds = { left, top, W, H, width, height };
        const rw = image?.size ?? W,
          rh = image?.size ?? H;
        if (raster.width !== rw || raster.height !== rh) {
          raster.width = rw;
          raster.height = rh;
        }
        const pixels = rasterContext.createImageData(rw, rh);
        const vals = image?.values ?? new Float32Array(rw * rh);
        let peak = 0;
        if (!image)
          for (let y = 0; y < rh; y++)
            for (let x = 0; x < rw; x++) {
              const v = transform(fn(x / (rw - 1), 1 - y / (rh - 1)));
              vals[y * rw + x] = v;
              peak = Math.max(peak, Math.abs(v) || 0);
            }
        const scale = limit ?? (peak || 1),
          colors = image?.palette ?? palette;
        for (let y = 0; y < rh; y++)
          for (let x = 0; x < rw; x++) {
            const i = y * rw + x;
            const v = image ? transform(vals[(rh - 1 - y) * rw + x]) : vals[i];
            const idx = Math.min(2048, Math.max(0, Math.round(1024 * (1 + v / scale))));
            const color = colors[idx] ?? colors[1024];
            const off = 4 * i;
            pixels.data[off] = color[0];
            pixels.data[off + 1] = color[1];
            pixels.data[off + 2] = color[2];
            pixels.data[off + 3] = 255;
          }
        rasterContext.putImageData(pixels, 0, 0);
        g.clearRect(0, 0, width, height);
        g.drawImage(raster, left, top, W, H);
        g.save();
        g.beginPath();
        g.rect(left, top, W, H);
        g.clip();
        for (const { points, dash = [], color = "#252f31" } of lines) {
          g.beginPath();
          g.setLineDash(dash);
          g.strokeStyle = color;
          g.lineWidth = 2;
          let active = false;
          for (const [x, y] of points) {
            if (!Number.isFinite(y)) {
              active = false;
              continue;
            }
            const X = left + x * W,
              Y = top + (1 - y) * H;
            if (active) g.lineTo(X, Y);
            else g.moveTo(X, Y);
            active = true;
          }
          g.stroke();
        }
        g.setLineDash([]);
        for (const [x, y] of markers) {
          g.beginPath();
          g.arc(left + x * W, top + (1 - y) * H, 5, 0, Math.PI * 2);
          g.fillStyle = "white";
          g.fill();
          g.strokeStyle = "#272421";
          g.stroke();
        }
        g.restore();
        g.fillStyle = "#393633";
        g.font = "13px Inter, Arial, sans-serif";
        const tick = (bounds, f) =>
          Number((bounds[0] + f * (bounds[1] - bounds[0])).toPrecision(3)).toString();
        for (const f of [0, 0.25, 0.5, 0.75, 1]) {
          const px = left + f * W,
            py = top + (1 - f) * H;
          g.textAlign = "center";
          g.fillText(tick(xBounds, f), px, top + H + 16);
          g.textAlign = "right";
          g.fillText(tick(yBounds, f), left - 5, py + 3);
        }
        g.font = "15px Inter, Arial, sans-serif";
        g.textAlign = "center";
        g.fillText(xLabel, left + W / 2, top + H + (image ? 32 : 40));
        g.save();
        g.translate(image ? left - 42 : 16, top + H / 2);
        g.rotate(-Math.PI / 2);
        g.fillText(yLabel, 0, 0);
        g.restore();
        return peak;
      });
    },
    pick(callback) {
      c.element.classList.add("interactive");
      c.element.onclick = (e) => {
        const [u, v] = c.point(e),
          { left, top, W, H, width, height } = this.bounds,
          x = u * width,
          y = v * height;
        if (x >= left && x <= left + W && y >= top && y <= top + H)
          callback((x - left) / W, 1 - (y - top) / H);
      };
    },
  };
}
export function scaleLine(host) {
  const left = el("span"),
    center = el("span"),
    right = el("span");
  const swatch = el("div", { class: "swatch", "aria-hidden": "true" });
  const e = el("div", { class: "color-scale" }, swatch, el("div", { class: "limits" }, left, center, right));
  host.append(e);
  return (amp, signed = true, gradient) => {
    swatch.style.background =
      gradient ??
      (signed
        ? "linear-gradient(to right,#285b8b,#f6f3ec,#ad462c)"
        : "linear-gradient(to right,#f6f3ec,#ad462c)");
    left.textContent = signed ? "−" + num(amp) : "0";
    center.textContent = signed ? "0" : "";
    right.textContent = num(amp);
  };
}

// Signed source color coordinate shared by the great circle and the shrinking spheres.
export const coneContrast = v => Math.asinh(150 * v) / Math.asinh(150);
