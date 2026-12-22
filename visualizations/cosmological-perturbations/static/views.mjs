import {
  $,
  showLoadError,
  animate,
  bindPlot,
  bounded,
  choices,
  el,
  fieldChoices,
  figure,
  fromList,
  integer,
  ja,
  link,
  load,
  math,
  metrics,
  nearest,
  note,
  num,
  plot,
  params,
  range,
  readout,
  select,
  sync,
  tr,
} from "./ui.mjs";
import { fieldMap, gridPosition, sampleGrid, scaleLine, symmetricLog } from "./charts.mjs";
export const fieldNames = {
  h: ["Tensor metric amplitude", "テンソル計量振幅"],
  hdot_k: ["Tensor metric time derivative / wavenumber", "テンソル計量の時間微分／波数"],
  h_nonu: ["Tensor without neutrino response", "ニュートリノ応答を省いたテンソル"],
  R: ["Comoving curvature", "共動曲率"],
  phi: ["Spatial potential", "空間計量ポテンシャル"],
  psi: ["Time potential", "時間計量ポテンシャル"],
  Theta0psi: ["Intrinsic temperature + time potential", "固有温度と時間ポテンシャルの和"],
  pol0_g: ["Stokes Q Legendre monopole (brightness)", "Stokes Q の Legendre 単極子（輝度）"],
  pol2_g: ["Stokes Q Legendre quadrupole (brightness)", "Stokes Q の Legendre 四重極子（輝度）"],
  a: ["Scale factor", "スケール因子"],
  tau: ["Conformal time", "共形時間"],
  conf_H: ["Comoving Hubble radius", "共動ハッブル半径"],
  R_b: ["Baryon loading", "バリオン負荷"],
  rs: ["Sound horizon", "音響地平線"],
  lambda_D: ["Diffusion length", "拡散長"],
  x_e: ["Free-electron fraction", "自由電子比"],
  kappa_dot: ["Scattering rate", "散乱率"],
  exp_m_kappa: ["Survival probability", "無散乱確率"],
  visibility: ["Visibility per conformal time", "共形時間あたりの可視度"],
  cb2: ["Baryon sound speed squared", "バリオン音速の二乗"],
};
const species = {
  g: ["Photon", "光子"],
  b: ["Baryon", "バリオン"],
  c: ["CDM", "CDM"],
  cdm: ["CDM", "CDM"],
  ur: ["Neutrino", "ニュートリノ"],
  m: ["Matter", "全物質"],
  lambda: ["Dark energy", "暗黒エネルギー"],
};
for (const [s, [en, jp]] of Object.entries(species)) {
  for (const [prefix, e, j] of [
    ["delta", "density contrast", "密度揺らぎ"],
    ["Delta", "comoving density", "共動密度"],
    ["v", "velocity divergence / wavenumber", "速度発散／波数"],
    ["shear", "shear", "のシア"],
    ["Omega", "density fraction", "密度比"],
  ])
    fieldNames[prefix + "_" + s] = [en + " " + e, jp + j];
}
const fieldLabel = (q) => fieldNames[q]?.[0] || q;
export async function tables(keys, prefix) {
  const arrays = await Promise.all(keys.map((_, i) => load("data/" + prefix + "-" + i + ".bin")));
  return Object.fromEntries(keys.map((key, i) => [key, arrays[i]]));
}
export function sliders(m, state, draw, withK = true, speed, arrangeTime) {
  const set = (id, v) => {
    state[id] = v;
    document.getElementById(id).value = v;
    sync({ [id]: v });
    draw();
  };
  if (withK) range("wave", "ik", 0, m.k.length - 1, 1, state.ik, (v) => set("ik", v));
  const time = range("time", "it", 0, m.a.length - 1, 1, state.it, (v) => set("it", v));
  const play = animate(
    () => state.it,
    (v) => set("it", v),
    m.a.length - 1,
    speed,
    arrangeTime ? "playShort" : "play",
  );
  arrangeTime?.(time, play);
  return (ik, it) => {
    state.ik = ik;
    state.it = it;
    if (withK) $("ik").value = ik;
    $("it").value = it;
    sync({ ik, it });
    draw();
  };
}
export const initial = (m, defaultTime = nearest(m.a, m.epochs[1].a)) => ({
  ik: integer("ik", nearest(m.k, 0.025), 0, m.k.length - 1),
  it: integer("it", defaultTime, 0, m.a.length - 1),
});
export const safeMax = (arr) => arr.reduce((a, b) => (Number.isFinite(b) ? Math.max(a, Math.abs(b)) : a), 0);
export function bgValues(key, bg, m) {
  if (key === "conf_H") return bg.conf_H.map((v) => 1 / v);
  if (key === "rs") return bg.rs.map((v, i) => (m.a[i] <= m.epochs[2].a ? v : NaN));
  if (key === "lambda_D") return bg.lambda_D.map((v, i) => (i <= m.cutoff ? v : NaN));
  return bg[key];
}
function epochTable(m) {
  const host = el("div", { class: "scroll" }, el("h3", {}, tr("epoch")));
  const table = el("table");
  const body = el("tbody");
  table.append(
    el(
      "thead",
      {},
      el("tr", {}, ...["", "a", "z", "\\tau\\;(\\mathrm{Mpc})"].map((x) => el("th", {}, x ? math(x) : ""))),
    ),
    body,
  );
  m.epochs.forEach((e, i) =>
    body.append(
      el("tr", {}, el("td", {}, tr("eventNames")[i]), ...[e.a, e.z, e.tau].map((v) => el("td", {}, num(v)))),
    ),
  );
  host.append(table);
  $("context").append(host);
}
export async function background(m) {
  const bg = await tables(m.background, "background"),
    st = initial(m);
  let q = fromList("q", m.background, "visibility");
  select("quantity", "q", fieldChoices(m.background, fieldNames), q, (v) => {
    q = v;
    sync({ q });
    draw();
  });
  const set = sliders(m, st, draw, false);
  const fractions = figure("fractions"),
    scales = figure("scales", false, "scalesHint"),
    chosen = figure("quantity", true);
  function draw() {
    const marker = m.a[st.it],
      opts = { xlog: true, marker };
    plot(
      fractions,
      Object.keys(bg)
        .filter((k) => k.startsWith("Omega_"))
        .map((k) => ({ x: m.a, y: bg[k], name: fieldLabel(k) })),
      "Scale factor a",
      "Density fraction",
      opts,
    );
    plot(
      scales,
      ["conf_H", "rs", "lambda_D"].map((k) => ({ x: m.a, y: bgValues(k, bg, m), name: fieldLabel(k) })),
      "Scale factor a",
      "Comoving length [Mpc]",
      { ...opts, ylog: true },
    );
    plot(
      chosen,
      [{ x: m.a, y: bgValues(q, bg, m), name: fieldLabel(q) }],
      "Scale factor a",
      fieldLabel(q),
      opts,
    ).then(() => bindPlot(chosen, (p) => set(st.ik, nearest(m.a, p.x))));
    metrics([
      ["a", num(marker)],
      ["z", num(1 / marker - 1)],
      ["\\tau", num(bg.tau[st.it]), "\\mathrm{Mpc}"],
    ]);
  }
  draw();
  epochTable(m);
}
function photonView(q) {
  const tensor = ["h", "h_nonu", "hdot_k"].includes(q);
  return {
    view: "sky",
    skyPage: "angularDefinition",
    entry: null,
    mode: tensor ? "t" : "s",
    field: q.startsWith("pol") ? "E" : "T",
    part: "one",
    order: tensor || q.startsWith("pol") || q.startsWith("shear") ? 2 : q.startsWith("v_") ? 1 : 0,
  };
}
export async function modes(m) {
  const bg = await tables(m.background, "background");
  const fields = new Map();
  const st = initial(m),
    n = m.a.length,
    nk = m.field_k.length;
  let q = fromList("q", m.fields, "delta_g"),
    other = fromList(
      "compare",
      ["none", ...m.fields],
      q === "h" ? "h_nonu" : q === "delta_g" ? "delta_b" : "none",
    );
  let selectionVersion = 0;
  async function updateSelection() {
    const version = ++selectionVersion;
    const requested = other === "none" || other === q ? [q] : [q, other];
    try {
      await Promise.all(requested.map(async (key) => {
        if (!fields.has(key)) fields.set(key, await load("data/map-" + m.fields.indexOf(key) + ".bin"));
      }));
      if (version !== selectionVersion) return;
      draw();
      $("status").hidden = true;
    } catch (error) {
      if (version !== selectionVersion) return;
      showLoadError();
      console.error(error);
    }
  }
  select("quantity", "q", fieldChoices(m.fields, fieldNames), q, (v) => {
    q = v;
    sync({ q });
    updateSelection();
  });
  select("compare", "compare", [["none", tr("none")], ...fieldChoices(m.fields, fieldNames)], other, (v) => {
    other = v;
    sync({ compare: other });
    updateSelection();
  });
  const set = sliders(m, st, draw),
    mapHost = figure("map", false, "mapHint"),
    map = fieldMap(mapHost, "map", 550, 285, [-7, 0], [-4, 0]);
  const legend = scaleLine(mapHost);
  const keyBox = el("p");
  mapHost.append(keyBox);
  const history = figure("history"),
    cut = figure("cut"),
    length = figure("scales");
  const logK = m.field_k.map(Math.log);
  const yMin = logK[0],
    ySpan = Math.log(m.k.at(-1)) - yMin;
  const overlays = ["conf_H", "rs", "lambda_D"].map((key, j) => ({
    dash: [[], [6, 3], [2, 2]][j],
    points: Array.from(bgValues(key, bg, m), (v, i) => [i / (n - 1), (Math.log(1 / v) - yMin) / ySpan]),
  }));
  let previous = "";
  function draw() {
    if (!fields.has(q) || (other !== "none" && !fields.has(other))) return;
    const { it, ik } = st,
      k = m.k[ik],
      a = m.a[it],
      fullIndex = nearest(m.field_k, k),
      row = fields.get(q),
      keys = [q, ...(other === "none" || other === q ? [] : [other])];
    const peak = safeMax(row),
      threshold = Math.max(peak / 1000, 1e-14),
      transform = (v) => Math.sign(v) * Math.log1p(Math.abs(v) / threshold);
    map.draw(
      (x, y) => sampleGrid(row, n, nk, x * (n - 1), gridPosition(logK, yMin + y * ySpan)),
      "log₁₀ a",
      "log₁₀ (k / Mpc⁻¹)",
      [[it / (n - 1), (Math.log(k) - yMin) / ySpan]],
      overlays,
      transform,
      transform(peak) || 1,
    );
    keyBox.textContent = fieldNames[q][ja ? 1 : 0];
    legend(peak);
    plot(
      history,
      keys.map((key) => ({
        x: m.a,
        y: fields.get(key).subarray(fullIndex * n, (fullIndex + 1) * n),
        name: fieldLabel(key),
      })),
      "Scale factor a",
      "Transfer",
      { xlog: true, marker: a, revision: q + other + ik },
    ).then(() => bindPlot(history, (p) => set(ik, nearest(m.a, p.x))));
    plot(
      cut,
      keys.map((key) => ({
        x: m.field_k,
        y: m.field_k.map((_, i) => fields.get(key)[i * n + it]),
        name: fieldLabel(key),
      })),
      "k [Mpc⁻¹]",
      "Transfer",
      { xlog: true, marker: k, revision: q + other + it },
    ).then(() => bindPlot(cut, (p) => set(nearest(m.k, p.x), it)));
    if (previous !== String(ik) + ":" + it) {
      plot(
        length,
        [
          ...["conf_H", "rs", "lambda_D"].map((key) => ({
            x: m.a,
            y: bgValues(key, bg, m),
            name: fieldLabel(key),
          })),
          { x: m.a, y: m.a.map(() => 1 / k), name: "1/k", dash: "dot" },
        ],
        "Scale factor a",
        "Comoving length [Mpc]",
        { xlog: true, ylog: true, marker: a },
      );
      previous = String(ik) + ":" + it;
    }
    readout(m, ik, it, [["T_X", num(row[fullIndex * n + it])]]);
  }
  function nearestIndex(count, frac) {
    return Math.round(frac * (count - 1));
  }
  map.pick((x, y) => set(nearest(m.k, Math.exp(yMin + y * ySpan)), nearestIndex(n, x)));
  await updateSelection();
  $("context").append(
    el(
      "p",
      { class: "related" },
      link(tr("evolution"), { view: "evolution", entry: null }),
      link(tr("skyLink"), () => photonView(q)),
    ),
  );
}
// The three panels share one Plotly x axis, so pan, zoom and time selection stay aligned.
export async function evolution(m) {
  const [fields, bg] = await Promise.all([tables(m.fields, "fields"), tables(m.background, "background")]);
  const st = initial(m),
    n = m.a.length;
  const times = { a: m.a, z: m.a.map((a) => 1 / a), tau: bg.tau };
  const axisTitles = { a: "Scale factor a", z: "1 + z", tau: "Conformal time τ [Mpc]" };
  let time = fromList("clock", Object.keys(times), "a");
  let density = fromList("density", ["newton", "comoving"], "newton");
  let scale = fromList("yscale", ["symlog", "linear"], "symlog");
  let threshold = fromList("threshold", ["0.01", "0.001", "0.0001", "0.00001"], "0.001");
  const selection = params.has("curves")
    ? new Set(params.get("curves").split(","))
    : new Set([
        "delta_c",
        "delta_b",
        "delta_g",
        "delta_ur",
        "phi",
        "psi",
        "R",
        "conf_H",
        "tau",
        "rs",
        "lambda_D",
        "invk",
      ]);
  const set = sliders(m, st, draw);
  select(
    "evolutionAxes",
    "clock",
    [
      ["a", tr("scaleFactor")],
      ["z", tr("redshiftAxis")],
      ["tau", tr("conformalAxis")],
    ],
    time,
    (v) => {
      time = v;
      sync({ clock: v });
      draw();
    },
  );
  select("densityChoice", "density", choices(["newton", "comoving"]), density, (v) => {
    density = v;
    sync({ density: v });
    draw();
  });
  select("amplitudeAxis", "yscale", choices(["symlog", "linear"]), scale, (v) => {
    scale = v;
    sync({ yscale: v });
    draw();
  });
  const thresholdControl = select(
    "linearWidth",
    "threshold",
    ["0.01", "0.001", "0.0001", "0.00001"].map((v) => [v, v]),
    threshold,
    (v) => {
      threshold = v;
      sync({ threshold: v });
      draw();
    },
  );
  const host = figure("overlay", true),
    controls = el("div", { class: "curve-controls" });
  host.before(controls);
  const traces = [];
  const colors = getComputedStyle(document.documentElement);
  function panel(name, series, axis) {
    const group = el("fieldset", {}, el("legend", {}, name));
    controls.append(group);
    for (const [key, tex, caption, color, dash = "solid"] of series) {
      const input = el("input", { type: "checkbox", value: key });
      input.checked = selection.has(key);
      const swatch = el("span", { class: "curve-swatch", "aria-hidden": "true" });
      swatch.style.borderColor = color;
      swatch.style.borderTopStyle = { dash: "dashed", dot: "dotted" }[dash] || "solid";
      const label = el("label", {}, input, swatch, math(tex));
      group.append(label);
      input.onchange = () => {
        if (input.checked) selection.add(key);
        else selection.delete(key);
        sync({ curves: [...selection].join(",") });
        draw();
      };
      traces.push({ key, caption, color, dash, axis });
    }
  }
  for (const [id, tok] of [
    ["c", "cdm"],
    ["b", "baryon"],
    ["g", "photon"],
    ["ur", "neutrino"],
  ]) {
    const color = colors.getPropertyValue("--" + tok).trim(),
      name = species[id][0];
    const items = [
      ["delta_" + id, "\\delta,\\,\\Delta", name + " density", color],
      ["v_" + id, "\\theta/k", name + " θ/k", color, "dash"],
    ];
    if (id === "g" || id === "ur") items.push(["shear_" + id, "\\sigma", name + " shear", color, "dot"]);
    if (id === "g") items.push(["Theta0psi", "\\Theta_0+\\psi", "Photon Θ₀+ψ", color, "dashdot"]);
    panel(species[id][ja ? 1 : 0], items, "y");
  }
  panel(
    tr("metricGroup"),
    [
      ["phi", "\\phi", "φ", "#75548d"],
      ["psi", "\\psi", "ψ", "#9a5436", "dash"],
      ["R", "\\mathcal R", "ℛ", "#217268"],
      ["slip", "\\phi-\\psi", "φ−ψ", "#4f535a", "dot"],
    ],
    "y2",
  );
  panel(
    tr("scales"),
    [
      ["conf_H", "\\mathcal H^{-1}", "Hubble radius", "#394c65"],
      ["tau", "\\tau", "Particle horizon", "#777270", "dash"],
      ["rs", "r_s", "Sound horizon", "#287858"],
      ["lambda_D", "1/k_D", "Diffusion length", "#aa522c", "dot"],
      ["invk", "1/k", "1/k", "#814668"],
    ],
    "y3",
  );
  const lengths = Object.fromEntries(
    ["conf_H", "tau", "rs", "lambda_D"].map((key) => [key, bgValues(key, bg, m)]),
  );
  const axis = { automargin: true, gridcolor: "#e2dfda", zerolinecolor: "#aaa39b", exponentformat: "power" };
  function draw() {
    const { ik, it } = st,
      k = m.k[ik],
      x = times[time];
    const sym = (v) => symmetricLog(v, Number(threshold));
    thresholdControl.disabled = scale === "linear";
    let peak = 0;
    const data = traces
      .filter((t) => selection.has(t.key))
      .map(({ key, caption, color, dash, axis }) => {
        const field = density === "comoving" ? key.replace(/^delta_/, "Delta_") : key;
        let values;
        if (key === "slip")
          values = fields.phi.subarray(ik * n, (ik + 1) * n).map((p, i) => p - fields.psi[ik * n + i]);
        else if (key === "invk") values = x.map(() => 1 / k);
        else if (axis === "y3") values = lengths[key];
        else values = fields[field].subarray(ik * n, (ik + 1) * n);
        const scaled = axis === "y" && scale === "symlog";
        if (scaled) peak = Math.max(peak, safeMax(values));
        return {
          type: "scatter",
          mode: "lines",
          x,
          y: scaled ? values.map(sym) : values,
          customdata: values,
          name: caption,
          yaxis: axis,
          line: { color, dash, width: 2 },
          hovertemplate: "%{customdata:.5g}<extra>%{fullData.name}</extra>",
        };
      });
    const ticks = [0],
      labels = ["0"];
    const first = Math.log10(Number(threshold)),
      last = Math.ceil(Math.log10(Math.max(peak, Number(threshold))));
    for (let e = last; e >= first; e -= Math.max(1, Math.ceil((last - first + 1) / 4))) {
      const v = 10 ** e;
      ticks.push(sym(v), sym(-v));
      labels.push("10<sup>" + e + "</sup>", "−10<sup>" + e + "</sup>");
    }
    const marker = (v, dash, color) => ({
      type: "line",
      xref: "x",
      yref: "paper",
      x0: v,
      x1: v,
      y0: 0,
      y1: 1,
      layer: "below",
      line: { color, dash, width: 1 },
    });
    const layout = {
      dragmode: "pan",
      hovermode: "x unified",
      showlegend: false,
      margin: { l: 65, r: 16, t: 12, b: 58 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { size: 13, family: "Inter, Arial, sans-serif" },
      xaxis: {
        ...axis,
        type: "log",
        anchor: "y3",
        title: { text: axisTitles[time] },
        autorange: time === "z" ? "reversed" : true,
        uirevision: time,
      },
      yaxis: {
        ...axis,
        domain: [0.54, 1],
        title: { text: "Fluid perturbations" },
        ...(scale === "symlog" ? { tickvals: ticks, ticktext: labels } : {}),
        uirevision: [density, scale, threshold, ik, ...selection].join(","),
      },
      yaxis2: {
        ...axis,
        domain: [0.29, 0.48],
        title: { text: "Metric" },
        uirevision: "metric" + ik + [...selection].join(","),
      },
      yaxis3: { ...axis, domain: [0, 0.23], type: "log", title: { text: "Length [Mpc]" } },
      shapes: [
        ...m.epochs.map((e) => marker(x[nearest(m.a, e.a)], "dot", "#bdb7ae")),
        marker(x[it], "solid", "#706358"),
      ],
    };
    Plotly.react(host, data, layout, { responsive: true, scrollZoom: true, displaylogo: false }).then(() =>
      bindPlot(host, (p) => set(st.ik, nearest(x, p.x))),
    );
    readout(m, ik, it);
  }
  host.classList.add("history-panels");
  draw();
  $("context").append(link(tr("modes"), { view: "modes", entry: null }));
}
