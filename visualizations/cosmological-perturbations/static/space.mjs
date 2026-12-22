import { localSky, photonTables } from "./local-sky.mjs";
import {
  $,
  bindPlot,
  bounded,
  choices,
  clearPanels,
  el,
  fieldChoices,
  figure,
  fromList,
  groupControls,
  integer,
  load,
  metrics,
  nearest,
  note,
  num,
  plot,
  range,
  select,
  sync,
  timeBar,
  tr,
} from "./ui.mjs";
import { fieldMap, scaleLine } from "./charts.mjs";
import { fieldNames, initial, safeMax, sliders, tables, bgValues } from "./views.mjs";
import {
  sampleBand,
  bandTransfers,
  slicePatterns,
  pointPatterns,
  evolveSlice,
  bandColorLimits,
  sliceFrame,
  slicePoint,
} from "./band-field.mjs";
import { sliceColors } from "./space-colors.mjs";
import { radialWeights, radialResponse, radialProfileAt, sampleRadialProfile } from "./radial-field.mjs";
import { drawBox } from "./space-box.mjs";

const names = {
  ...fieldNames,
  slip: ["Metric potential difference φ − ψ", "計量ポテンシャル差 φ − ψ"],
  h: ["Tensor metric zz", "テンソル計量の zz 成分"],
  h_plus: ["In-plane tensor plus", "断面内のテンソル ＋ 成分"],
  h_cross: ["In-plane tensor cross", "断面内のテンソル × 成分"],
};
for (const [id, en, jp] of [
  ["g", "Photon", "光子"],
  ["b", "Baryon", "バリオン"],
  ["c", "CDM", "CDM"],
  ["ur", "Neutrino", "ニュートリノ"],
]) {
  names["theta_" + id] = fieldNames["v_" + id];
  names["v_" + id] = [en + " velocity x", jp + "速度の x 成分"];
  names["u_" + id] = [en + " velocity potential [Mpc]", jp + "速度ポテンシャル（Mpc）"];
}
const tensor = (q) => ["h", "h_plus", "h_cross"].includes(q);
const tableKey = (q) => (tensor(q) ? "h" : q.replace(/^(u|theta)_/, "v_"));
const patternKey = (q) => (tensor(q) ? q : q.startsWith("v_") ? "v_x" : "scalar");
const clamp = (v) => Math.max(-1, Math.min(1, v));
const ids = ["q", "q2", "q3", "q4"];

export async function space(m) {
  const [bg, channels] = await Promise.all([tables(m.background, "background"), photonTables(m)]);
  const hints = el("div");
  $("context").prepend(hints);
  const footnote = el("aside", {
    id: "local-sky-note", role: "doc-footnote", tabindex: "-1", "aria-labelledby": "local-sky-note-title",
  },
    el("strong", { id: "local-sky-note-title" }, tr("localSkyNoteMark") + " " + tr("localSkyNoteTitle")),
    note(tr("localSkyNote")),
    el("a", { href: "#local-sky-note-ref", role: "doc-backlink" }, tr("localSkyNoteReturn")),
  );
  $("context").after(footnote);
  let setup = fromList("setup", ["band", "shell", "gauss"], "band"),
    count = integer("panels", 4, 1, 4);
  async function change(id, value) {
    const nextSetup = id === "setup" ? value : setup;
    const nextCount = id === "panels" ? +value : count;
    const controls = $("controls"), figures = $("figures");
    if (controls.inert) return;
    controls.inert = figures.inert = $("time-controls").inert = true;
    try {
      await renderSpace(m, bg, channels, hints, nextSetup, nextCount, change);
      setup = nextSetup;
      count = nextCount;
      sync({ setup, panels: count });
      $("status").hidden = true;
    } catch (error) {
      $(id).value = id === "setup" ? setup : count;
      $("status").textContent = tr("fail");
      $("status").hidden = false;
      console.error(error);
    } finally {
      controls.inert = figures.inert = $("time-controls").inert = false;
      $(id).focus({ preventScroll: true });
    }
  }
  await renderSpace(m, bg, channels, hints, setup, count, change);
}

async function renderSpace(m, bg, channels, hints, setup, count, change) {
  const st = initial(m, 0);
  const localized = setup === "gauss";
  const rad = localized ? await load("data/radial.json") : null;
  const savedProfiles = new Map(),
    profiles = new Map(),
    kernels = new Map(),
    colorHistory = new Map();
  const ks = m.field_k,
    last = ks.length - 1,
    nt = m.a.length;
  const options = [
    "delta_c",
    "delta_b",
    "delta_g",
    "delta_ur",
    "Delta_c",
    "Delta_b",
    "Delta_g",
    "Delta_ur",
    "Delta_m",
    "phi",
    "psi",
    "Theta0psi",
    "R",
    "v_b",
    "v_g",
    "v_c",
    "v_ur",
    "u_b",
    "u_g",
    "u_c",
    "u_ur",
    "theta_c",
    "theta_b",
    "theta_g",
    "theta_ur",
    "shear_g",
    "shear_ur",
    "slip",
    ...(localized ? [] : ["h", "h_plus", "h_cross"]),
  ];
  const defaults = ["delta_b", "delta_g", "delta_c", "phi"];
  const keys = ids.map((id, i) => fromList(id, options, defaults[i]));
  let which = integer("p3", 1, 1, count) - 1;
  let width = integer("width", 1, 0, localized ? rad.widths.length - 1 : 1);
  let x = bounded("x", 0.125, -1, 1),
    y = bounded("y", 0.125, -1, 1),
    z = bounded("z", 0, -1, 1);
  let theta = bounded("theta", 0, 0, 180),
    phi = bounded("azimuth", 0, -180, 180),
    basis = sliceFrame(theta, phi);
  let display = fromList("display", ["flat", "box"], "box"),
    speed = Number(fromList("speed", ["1", "2", "4"], "1"));
  const maxBox = localized ? Math.floor((2 * rad.r.at(-1)) / Math.sqrt(3)) : 800;
  let length = bounded("boxMpc", localized ? 450 : 400, 100, maxBox),
    half = length / 2;
  let lower = Math.min(last - 1, nearest(ks, bounded("kmin", ks[0], ks[0], ks[last])));
  let upper = Math.max(lower + 1, nearest(ks, bounded("kmax", ks[last], ks[0], ks[last])));
  let seed = integer("seed", 1, 0, 2147483647),
    bins = Number(fromList("bins", ["16", "32", "64"], "32")),
    smooth = bounded("smooth", 0, 0, 20);
  let initialUnit = fromList("initialUnit", ["unitAmplitude", "pivotAmplitude"], "unitAmplitude"),
    amplitude = bounded("amp", 1, 0, 4);
  let norm = fromList("cnorm", ["autoColor", "fixedColor", "logColor"], "autoColor"),
    cmap = fromList("cmap", ["div", "viridis", "cividis", "magma", "plasma"], "div");
  let decades = integer("decades", 4, 2, 8),
    gain = bounded("gain", 1, 0.125, 8),
    shared = fromList("shared", ["yes", "no"], "no") === "yes";
  let circles = fromList("circles", ["yes", "no"], "no") === "yes";
  const data = new Map(),
    bands = new Map(),
    transfers = new Map(),
    patterns = new Map(),
    fixed = new Map(),
    histories = new Map();
  let geometrySize = 0;
  async function tableFor(key) {
    if (!data.has(key)) {
      if (key === "slip") {
        const [phi, psi] = await Promise.all(["phi", "psi"].map(tableFor));
        data.set(
          key,
          phi.map((v, i) => v - psi[i]),
        );
      } else data.set(key, await load("data/map-" + m.fields.indexOf(key) + ".bin"));
    }
    return data.get(key);
  }
  async function need(q) {
    if (localized && rad.fields.includes(q)) {
      if (!savedProfiles.has(q))
        savedProfiles.set(q, await load("data/radial-" + rad.fields.indexOf(q) + ".bin"));
    } else await tableFor(tableKey(q));
  }
  function radialTable(q) {
    const nr = rad.r.length,
      nTimes = Math.ceil(nt / rad.step),
      stride = nr * nTimes;
    if (savedProfiles.has(q)) return savedProfiles.get(q).subarray(width * stride, (width + 1) * stride);
    if (!profiles.has(q)) {
      const velocity = q.startsWith("v_"),
        potential = q.startsWith("u_");
      const kernel = velocity ? "velocity" : potential ? "potential" : "scalar";
      if (!kernels.has(kernel))
        kernels.set(kernel, radialWeights(ks, rad.r, rad.widths[width], velocity, potential));
      profiles.set(q, radialResponse(kernels.get(kernel), data.get(tableKey(q)), nt, rad.step));
    }
    return profiles.get(q);
  }
  await Promise.all(keys.slice(0, count).map(need));
  clearPanels();
  const nearestDrag = nearest(m.a, m.epochs.find((e) => e.id === "drag").a);
  const lengths = [
    ["Hubble radius", bgValues("conf_H", bg, m), [], "#494542"],
    ["Particle horizon", bg.tau, [7, 4], "#66687f"],
    ["Sound horizon", bg.rs.map((v, i) => (i < nearestDrag ? v : bg.rs[nearestDrag])), [5, 3], "#177057"],
    ["Diffusion length", bgValues("lambda_D", bg, m), [2, 3], "#a24531"],
  ];
  function button(key, fn) {
    const b = el("button", { type: "button" }, tr(key));
    b.onclick = fn;
    $("controls").append(b);
    return b;
  }
  function setting(key, id, list, value, update, host) {
    return select(key, id, list, value, (v) => {
      sync({ [id]: v });
      update(v);
    }, host);
  }
  function slider(key, id, min, max, step, value, fn, format = String) {
    const input = range(key, id, min, max, step, value, (v) => {
      fn(v);
      refresh();
    });
    const out = el("output", { for: id });
    input.parentElement.firstElementChild.append(" ", out);
    const refresh = () => {
      out.textContent = format(+input.value);
      input.setAttribute("aria-valuetext", out.textContent);
    };
    input.refresh = refresh;
    refresh();
    return input;
  }
  select("configuration", "setup", choices(["band", "shell", "gauss"]), setup, (v) => change("setup", v));
  select(
    "panelCount",
    "panels",
    [1, 2, 3, 4].map((i) => [i, String(i)]),
    count,
    (v) => change("panels", v),
  );
  let shellIndex = st.ik;
  let clock;
  const set = sliders(
    m,
    st,
    () => {
      if (setup === "shell" && st.ik !== shellIndex) {
        shellIndex = st.ik;
        resetBand();
      } else draw();
    },
    setup === "shell",
    () => speed,
    (slider, play) => {
      clock = timeBar(slider, play, "z");
    },
  );
  setting(
    "playSpeed",
    "speed",
    [1, 2, 4].map((v) => [v, "×" + v]),
    speed,
    (v) => {
      speed = +v;
    },
    clock.options,
  );
  const epoch = el("select", { id: "epochJump" }, el("option", { value: "" }, tr("epochJump")));
  m.epochs.forEach((e, i) => epoch.append(el("option", { value: nearest(m.a, e.a) }, tr("eventNames")[i])));
  epoch.onchange = () => {
    if (epoch.value !== "") {
      set(st.ik, +epoch.value);
      epoch.value = "";
    }
  };
  clock.options.append(el("label", {}, el("span", {}, tr("epoch")), epoch));
  if (localized) {
    setting(
      "width",
      "width",
      rad.widths.map((w, i) => [i, String(w)]),
      width,
      (v) => {
        width = +v;
        profiles.clear();
        kernels.clear();
        fixed.clear();
        draw();
      },
    );
  }
  if (setup === "band") {
    function bandLimits(lo, hi) {
      lower = lo;
      upper = hi;
      for (const [id, i] of [
        ["kmin", lo],
        ["kmax", hi],
      ]) {
        $(id).value = i;
        $(id).refresh();
      }
      sync({ kmin: ks[lo], kmax: ks[hi] });
      resetBand();
    }
    slider(
      "lowerK",
      "kmin",
      0,
      last - 1,
      1,
      lower,
      (i) => bandLimits(i, Math.max(i + 1, upper)),
      (i) => num(ks[i]),
    );
    slider(
      "upperK",
      "kmax",
      1,
      last,
      1,
      upper,
      (i) => bandLimits(Math.min(i - 1, lower), i),
      (i) => num(ks[i]),
    );
    button("fullBand", () => bandLimits(0, last));
    setting(
      "bandBins",
      "bins",
      [16, 32, 64].map((v) => [v, String(v)]),
      bins,
      (v) => {
        bins = +v;
        resetBand();
      },
    );
  }
  if (!localized) {
    button("newRealization", () => {
      seed = (seed + 1) % 2147483648;
      sync({ seed });
      resetBand();
    });
    slider("smoothSize", "smooth", 0, 20, 0.5, smooth, (v) => {
      smooth = v;
      sync({ smooth });
      resetBand();
    });
  }
  slider("boxSize", "boxMpc", 100, maxBox, 1, length, (v) => {
    length = v;
    half = v / 2;
    sync({ boxMpc: v });
    resetSlice();
  });
  setting("plot3d", "display", choices(["flat", "box"]), display, (v) => {
    display = v;
    box.parentElement.hidden = v !== "box";
    p3.parentElement.hidden = v !== "box";
    if (v === "box") draw();
  });
  const p3 = setting(
    "boxPanel",
    "p3",
    keys.slice(0, count).map((_, i) => [i + 1, String(i + 1)]),
    which + 1,
    (v) => {
      which = +v - 1;
      draw();
    },
  );
  p3.parentElement.hidden = display !== "box";
  function orient(t, p) {
    theta = t;
    phi = p;
    basis = sliceFrame(t, p);
    sync({ theta: t, azimuth: p });
    resetSlice();
  }
  slider(
    "slicePolar",
    "theta",
    0,
    180,
    1,
    theta,
    (v) => orient(v, phi),
    (v) => v + "°",
  );
  slider(
    "sliceAz",
    "azimuth",
    -180,
    180,
    1,
    phi,
    (v) => orient(theta, v),
    (v) => v + "°",
  );
  function offset(v) {
    if (Math.abs(z - clamp(v)) < 1e-8) return;
    z = clamp(v);
    $("z").value = z;
    $("z").refresh();
    sync({ z });
    resetSlice();
  }
  slider("sliceOffset", "z", -1, 1, 0.01, z, offset, (v) => num(v * half) + " Mpc");
  const xs = slider(
    "sliceU",
    "x",
    -1,
    1,
    0.01,
    x,
    (v) => position(v, y),
    (v) => num(v * half) + " Mpc",
  );
  const ys = slider(
    "sliceV",
    "y",
    -1,
    1,
    0.01,
    y,
    (v) => position(x, v),
    (v) => num(v * half) + " Mpc",
  );
  function position(u, v) {
    if (Math.abs(x - clamp(u)) < 1e-8 && Math.abs(y - clamp(v)) < 1e-8) return;
    x = clamp(u);
    y = clamp(v);
    xs.value = x;
    ys.value = y;
    xs.refresh();
    ys.refresh();
    sync({ x, y });
    histories.clear();
    draw();
  }
  setting("normalization", "cnorm", choices(["autoColor", "fixedColor", "logColor"]), norm, (v) => {
    norm = v;
    dec.parentElement.hidden = v !== "logColor";
    draw();
  });
  const dec = setting(
    "colorDecades",
    "decades",
    [2, 3, 4, 6, 8].map((i) => [i, String(i)]),
    decades,
    (v) => {
      decades = +v;
      draw();
    },
  );
  dec.parentElement.hidden = norm !== "logColor";
  setting(
    "colorGain",
    "gain",
    [0.125, 0.25, 0.5, 1, 2, 4, 8].map((i) => [i, "×" + i]),
    gain,
    (v) => {
      gain = +v;
      draw();
    },
  );
  setting(
    "panelRange",
    "shared",
    [
      ["no", tr("perPanel")],
      ["yes", tr("perUnit")],
    ],
    shared ? "yes" : "no",
    (v) => {
      shared = v === "yes";
      draw();
    },
  );
  setting(
    "palette",
    "cmap",
    ["div", "viridis", "cividis", "magma", "plasma"].map((k) => [k, k === "div" ? tr("diverging") : k]),
    cmap,
    (v) => {
      cmap = v;
      draw();
    },
  );
  setting("lengthCircles", "circles", choices(["no", "yes"]), circles ? "yes" : "no", (v) => {
    circles = v === "yes";
    draw();
  });
  setting("initialUnits", "initialUnit", choices(["unitAmplitude", "pivotAmplitude"]), initialUnit, (v) => {
    initialUnit = v;
    draw();
  });
  slider("initialMultiplier", "amp", 0, 4, 0.1, amplitude, (v) => {
    amplitude = v;
    sync({ amp: v });
    draw();
  });
  groupControls(
    "imageControls",
    ["cnorm", "decades", "gain", "shared", "cmap", "circles", "initialUnit", "amp"],
    { collapsible: false },
  );
  groupControls("sliceControls", ["theta", "azimuth", "z", "x", "y"]);
  if (!localized) groupControls("sampling", ["bins", "smooth"]);
  const comparison = el("div", { class: "space-comparison" });
  $("figures").append(comparison);
  const bounds = [-half, half];
  const panels = keys.slice(0, count).map((q, i) => {
    const host = figure("slice");
    host.className = "slice-body";
    let version = 0;
    const chooser = select("quantity", ids[i], fieldChoices(options, names), q, async (next) => {
      const ticket = ++version;
      try {
        await need(next);
        if (ticket !== version || !chooser.isConnected || $("figures").inert) return;
        keys[i] = next;
        const neededPatterns = new Set(keys.slice(0, count).map(patternKey));
        for (const key of patterns.keys()) if (!neededPatterns.has(key)) patterns.delete(key);
        sync({ [ids[i]]: next });
        draw();
        $("status").hidden = true;
      } catch {
        if (ticket === version) {
          chooser.value = keys[i];
          $("status").hidden = false;
          $("status").textContent = tr("fail");
        }
      }
    });
    const card = host.parentElement,
      heading = card.querySelector("h3");
    heading.textContent = tr("slice") + " " + (i + 1);
    chooser.setAttribute("aria-label", heading.textContent + " · " + tr("quantity"));
    const header = el("div", { class: "space-card-heading" }, heading, chooser.parentElement);
    card.prepend(header);
    comparison.append(card);
    const map = fieldMap(host, "slice", 510, 510, bounds, bounds, true);
    map.pick((a, b) => position(2 * a - 1, 2 * b - 1));
    const legend = scaleLine(host),
      picked = el("p", { class: "sample-value" });
    host.append(picked);
    return { map, legend, picked };
  });
  const box = figure("spatialPlane", false, "boxHint");
  box.classList.add("space-box");
  box.parentElement.classList.add("spatial-box-card");
  comparison.prepend(box.parentElement);
  const sky = figure("localScalarSky");
  sky.className = "local-sky";
  sky.parentElement.classList.add("local-sky-card");
  box.parentElement.after(sky.parentElement);
  const drawSky = localSky(sky, m, channels, draw);
  const boxTitle = box.parentElement.querySelector("h3");
  box.parentElement.hidden = display !== "box";
  const cut = figure(localized ? "radial" : "sampleHistory", false, localized ? null : "sampleHistoryHint");
  const scalePlot = figure("scales");
  hints.replaceChildren(note(tr("skyPanelHint")), note(tr(localized ? "radialHint" : "bandHint")));

  function resetBand() {
    bands.clear();
    fixed.clear();
    colorHistory.clear();
    transfers.clear();
    resetSlice();
  }
  function resetSlice() {
    patterns.clear();
    histories.clear();
    bounds[0] = -half;
    bounds[1] = half;
    for (const id of ["x", "y", "z"]) $(id).refresh();
    draw();
  }
  function band(q) {
    const sector = tensor(q) ? "tensor" : "scalar";
    if (!bands.has(sector)) {
      const shell = setup === "shell",
        low = shell ? m.k[st.ik] : ks[lower],
        high = shell ? low : ks[upper];
      bands.set(
        sector,
        sampleBand({
          low,
          high,
          bins,
          directions: shell ? 96 : 24,
          seed,
          tilt: tensor(q) ? 0 : m.params.n_s - 1,
          smoothing: smooth,
        }),
      );
    }
    return bands.get(sector);
  }
  function transfer(q) {
    if (!transfers.has(q)) {
      const b = band(q),
        rows = bandTransfers(b, ks, data.get(tableKey(q)), nt);
      if (q.startsWith("u_"))
        rows.forEach((row, i) => {
          for (let t = 0; t < nt; t++) row[t] /= -b[i].k;
        });
      transfers.set(q, rows);
    }
    return transfers.get(q);
  }
  function valuesAt(q, it, point) {
    let values, history;
    if (localized) {
      const table = radialTable(q);
      const profile = radialProfileAt(table, Math.ceil(nt / rad.step), it / rad.step);
      const dr = rad.r[1] - rad.r[0];
      const g = geometrySize,
        step = (2 * half) / (g - 1),
        offset = z * half;
      values = new Float32Array(g * g);
      const velocity = q.startsWith("v_");
      for (let j = 0; j < g; j++)
        for (let i = 0; i < g; i++) {
          const u = step * i - half,
            v = step * j - half;
          const worldX = velocity ? basis.u[0] * u + basis.v[0] * v + basis.n[0] * offset : null;
          values[j * g + i] = sampleRadialProfile(profile, dr, Math.hypot(u, v, offset), worldX);
        }
      history = profile;
      if (norm !== "autoColor" && !fixed.has(q)) {
        fixed.set(q, safeMax(table));
      }
    } else {
      const key = patternKey(q),
        b = band(q),
        rows = transfer(q);
      if (!patterns.has(key)) patterns.set(key, slicePatterns(b, key, half, z * half, geometrySize, basis));
      const p = patterns.get(key);
      values = evolveSlice(p, rows, it);
      if (!histories.has(q)) {
        const weights = pointPatterns(b, key, ...point, basis);
        const line = m.a.map((_, t) => weights.reduce((s, w, i) => s + w * rows[i][t], 0));
        histories.set(q, { line, peak: safeMax(line) });
      }
      history = histories.get(q).line;
      if (!colorHistory.has(q)) colorHistory.set(q, bandColorLimits(b, rows, q));
      if (norm !== "autoColor" && !fixed.has(q)) fixed.set(q, safeMax(colorHistory.get(q)));
    }
    return {
      values,
      history,
      limit: norm === "autoColor" ? (localized ? safeMax(history) : colorHistory.get(q)[it]) : fixed.get(q),
    };
  }
  function draw() {
    const { ik, it } = st,
      point = slicePoint(basis, x * half, y * half, z * half),
      r = Math.hypot(...point);
    geometrySize = localized
      ? 201
      : Math.max(
          129,
          Math.ceil((4 * (setup === "shell" ? m.k[ik] : ks[upper]) * length) / (2 * Math.PI)) + 1,
        );
    const selected = keys.slice(0, count),
      unique = [...new Set(selected)],
      frames = new Map(unique.map((q) => [q, valuesAt(q, it, point)]));
    const factor =
      amplitude * (initialUnit === "pivotAmplitude" ? Math.sqrt(Math.exp(m.params.ln_A_s_1e10) * 1e-10) : 1);
    const colors = sliceColors(cmap);
    drawSky(localized ? null : band("R"), point, it, localized ? rad.widths[width] : 0, factor, colors, norm !== "autoColor");
    if (factor !== 1)
      for (const f of frames.values()) {
        f.limit *= factor;
        for (let i = 0; i < f.values.length; i++) f.values[i] *= factor;
      }
    const scaleLines = circles
      ? lengths.flatMap(([, values, dash, color]) => {
          const R = values[it],
            radius = localized ? Math.sqrt(R * R - (z * half) ** 2) : R;
          if (!(radius > 0 && radius <= Math.SQRT2 * half)) return [];
          return [
            {
              dash,
              color,
              points: Array.from({ length: 145 }, (_, i) => [
                0.5 + ((0.5 * radius) / half) * Math.cos((i * Math.PI) / 72),
                0.5 + ((0.5 * radius) / half) * Math.sin((i * Math.PI) / 72),
              ]),
            },
          ];
        })
      : [];
    for (const [q, f] of frames) {
      const range = shared
        ? Math.max(
            ...unique
              .filter((k) => k.startsWith("u_") === q.startsWith("u_"))
              .map((k) => frames.get(k).limit),
          )
        : f.limit;
      f.span = range / gain;
      const span = f.span || 1;
      f.normalize =
        norm === "logColor"
          ? (v) => Math.sign(v) * Math.max(0, Math.min(1, 1 + Math.log10(Math.abs(v) / span) / decades))
          : (v) => v / span;
    }
    panels.forEach(({ map, legend, picked }, i) => {
      const q = keys[i],
        f = frames.get(q);
      map.draw(null, "u [Mpc]", "v [Mpc]", [[(x + 1) / 2, (y + 1) / 2]], scaleLines, f.normalize, 1, {
        size: geometrySize,
        values: f.values,
        palette: colors.palette,
      });
      legend(f.span, true, colors.gradient);
      picked.textContent =
        tr("atPoint") +
        " " +
        num(
          factor *
            (localized
              ? sampleRadialProfile(f.history, rad.r[1] - rad.r[0], r, q.startsWith("v_") ? point[0] : null)
              : f.history[it]),
        ) +
        (q.startsWith("u_") ? " Mpc" : "");
    });
    if (display === "box") {
      boxTitle.textContent = tr("spatialPlane") + " · " + tr("slice") + " " + (which + 1);
      const f = frames.get(keys[which]);
      drawBox(box, {
        basis,
        half,
        offset: z * half,
        u: x * half,
        v: y * half,
        values: f.values,
        size: geometrySize,
        colors,
        normalize: f.normalize,
        selectPoint: position,
        selectDepth: offset,
      });
    }
    const lines = unique.map((q) => {
      const f = frames.get(q);
      if (localized)
        return {
          name: q.startsWith("v_") ? names[q][0].replace("velocity x", "radial velocity") : names[q][0],
          x: rad.r,
          y: f.history.map((v) => v * factor),
        };
      const peak = histories.get(q).peak || 1;
      return { name: names[q][0], x: m.a, y: f.history.map((v) => (factor === 0 ? 0 : v / peak)) };
    });
    plot(
      cut,
      lines,
      localized ? "Radius [Mpc]" : "Scale factor a",
      localized ? "Perturbation amplitude" : "Local amplitude / peak",
      { xlog: !localized, marker: localized ? r : m.a[it] },
    ).then(() => {
      if (!localized) bindPlot(cut, (p) => set(st.ik, nearest(m.a, p.x)));
    });
    plot(
      scalePlot,
      [
        ...lengths.map(([name, y, , color], i) => ({
          name,
          x: m.a,
          y,
          color,
          dash: ["solid", "dash", "dashdot", "dot"][i],
        })),
        { name: "Box side", x: m.a, y: m.a.map(() => length), dash: "dot" },
      ],
      "Scale factor a",
      "Comoving length [Mpc]",
      { xlog: true, ylog: true, marker: m.a[it] },
    ).then(() => bindPlot(scalePlot, (p) => set(st.ik, nearest(m.a, p.x))));
    const unit = "\\mathrm{Mpc}",
      inv = "\\mathrm{Mpc}^{-1}";
    const info = localized
      ? [["r", num(r), unit]]
      : setup === "shell"
        ? [["k", num(m.k[ik]), inv]]
        : [
            ["k_{\\min}", num(ks[lower]), inv],
            ["k_{\\max}", num(ks[upper]), inv],
          ];
    metrics([
      ...info,
      ["a", num(m.a[it])],
      ["L", num(length), unit],
      ...point.map((value, i) => [["x", "y", "z_{\\rm box}"][i], num(value), unit]),
    ]);
    clock.update(1 / m.a[it] - 1);
  }
  draw();
}
