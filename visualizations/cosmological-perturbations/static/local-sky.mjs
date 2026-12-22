import { bandTransfers } from "./band-field.mjs";
import { radialWeights } from "./radial-field.mjs";
import { bandSkyGeometry, scalarBasis, screenBasis, skyScaleHistory, skyOrder, skySize } from "./sky-field.mjs";
import { scaleLine } from "./charts.mjs";
import { hemisphere } from "./hemisphere.mjs";
import { bounded, choices, el, fromList, load, num, select, sync, tr } from "./ui.mjs";

export async function photonTables(m) {
  const nt = m.a.length;
  const lowFields = ["delta_g", "v_g", "shear_g"];
  const [skies, low] = await Promise.all([
    Promise.all(m.k.map((_, i) => load("data/sky-" + i + ".bin"))),
    Promise.all(lowFields.map((key) => load("data/map-" + m.fields.indexOf(key) + ".bin"))),
  ]);
  const channels = [];
  for (const kind of ["T", "E"])
    for (let l = kind === "T" ? 0 : 2; l <= skyOrder; l++) {
      if (kind === "T" && l < 3) {
        channels.push({ kind, l, ks: m.field_k, table: low[l], factor: [0.25, 1, 2.5][l] });
      } else {
        const channel = m.moments.indexOf("s" + kind + l),
          table = new Float32Array(skies.length * nt);
        skies.forEach((sky, i) => table.set(sky.subarray(channel * nt, (channel + 1) * nt), i * nt));
        channels.push({ kind, l, ks: m.k, table, factor: 1 });
      }
    }
  return channels;
}
export function localSky(host, m, channels, redraw) {
  const nt = m.a.length;
  const display = select(
    "skyLayers",
    "skyLayers",
    choices(["skyBoth", "skyTemp", "skyPol"]),
    fromList("skyLayers", ["skyBoth", "skyTemp", "skyPol"], "skyBoth"),
    (v) => {
      sync({ skyLayers: v });
      redraw();
    },
  );
  const flip = el("button", { type: "button" }, tr("skyFlip"));
  const head = host.parentElement.querySelector("h3");
  head.append(el("sup", {}, el("a", {
    id: "local-sky-note-ref",
    href: "#local-sky-note",
    role: "doc-noteref",
    "aria-label": tr("localSkyNoteMark") + " " + tr("localSkyNoteTitle"),
  }, tr("localSkyNoteMark"))));
  const header = el(
    "div",
    { class: "space-card-heading local-sky-heading" },
    head,
    display.parentElement,
    flip,
  );
  display.setAttribute("aria-label", tr("skyLayers"));
  host.before(header);
  const legend = el("p", { class: "sample-value" });
  const footer = el("div", { class: "local-sky-legend" });
  const colorScale = scaleLine(footer);
  footer.append(legend);
  host.after(footer);
  let longitude = bounded("localLon", -30, -180, 180),
    latitude = bounded("localLat", 20, -90, 90);
  const holder = el("div", { class: "local-sky-fit" });
  host.append(holder);
  const sphere = hemisphere(holder, "localScalarSky", longitude, latitude, {
    count: 69,
    onView: changeCamera,
  });
  const bases = sphere.tiles.map((tile) => screenBasis(tile.n));
  function changeCamera(x, y, commit) {
    longitude = x;
    latitude = y;
    sphere.setView(x, y);
    if (commit) sync({ localLon: +x.toFixed(3), localLat: +y.toFixed(3) });
  }
  flip.onclick = () => changeCamera(longitude >= 0 ? longitude - 180 : longitude + 180, -latitude, true);
  let previousBand, geometryKey, geometry, rows, radialKernels, scaleWidth, scales;
  return (band, point, it, width, factor, colors, fixedScale) => {
    const radius = Math.hypot(...point),
      key = point.join(",") + "/" + width;
    if (band !== previousBand) {
      previousBand = band;
      geometryKey = null;
      scales = null;
      rows = band && channels.map((c) => bandTransfers(band, c.ks, c.table, nt));
    }
    if (!scales || width !== scaleWidth) {
      const envelopes = band ? null : channels.map(c => radialWeights(c.ks, [0], width)[0]);
      scales = skyScaleHistory(channels, nt, band, rows, envelopes);
      scaleWidth = width;
    }
    if (key !== geometryKey) {
      if (band) geometry = bandSkyGeometry(band, point);
      else {
        // Angular integration of exp(ik·x) contributes i^l j_l(kr),
        // canceling the (-i)^l of the photon hierarchy.
        geometry = scalarBasis(radius ? point.map((x) => x / radius) : [0, 0, 1]);
        radialKernels = channels.map((c) => radialWeights(c.ks, [radius], width, false, false, c.l)[0]);
      }
      geometryKey = key;
    }
    const T = new Float64Array(skySize),
      E = new Float64Array(skySize);
    channels.forEach(({ kind, l, table, factor: unit }, j) => {
      const out = kind === "T" ? T : E,
        start = l * l,
        end = (l + 1) ** 2;
      if (band) {
        for (let b = 0; b < band.length; b++) {
          const a = unit * rows[j][b][it];
          for (let i = start; i < end; i++) out[i] += a * geometry[b][i];
        }
      } else {
        let amp = 0;
        for (let k = 0; k < radialKernels[j].length; k++) {
          const a = unit * table[k * nt + it];
          amp += radialKernels[j][k] * a;
        }
        for (let i = start; i < end; i++) out[i] = amp * geometry[i];
      }
    });
    const mode = display.value;
    const values = bases.map(([b, q, u]) => {
      let t = 0,
        Q = 0,
        U = 0;
      for (let i = 0; i < skySize; i++) {
        t += T[i] * b[i];
        Q += E[i] * q[i];
        U += E[i] * u[i];
      }
      return [factor * t, factor * Q, factor * U];
    });
    const tScale = factor * (fixedScale ? scales.fixedT : scales.T[it]),
      pScale = factor * (fixedScale ? scales.fixedE : scales.E[it]);
    sphere.draw(
      values,
      null,
      (mode === "skyPol" ? pScale : tScale) || 1,
      mode === "skyPol" ? "P" : "T",
      mode !== "skyTemp",
      null,
      { stickScale: pScale || 1, showAxes: true, palette: mode === "skyPol" ? undefined : colors.palette },
    );
    if (mode === "skyPol") colorScale(pScale, false);
    else colorScale(tScale, true, colors.gradient);
    legend.hidden = mode === "skyTemp";
    legend.textContent = tr("stickLimit") + " " + num(pScale);
  };
}
