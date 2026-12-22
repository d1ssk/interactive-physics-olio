import {
  $,
  animate,
  bindPlot,
  bounded,
  canvas,
  choices,
  el,
  figure,
  fromList,
  heat,
  integer,
  math,
  metrics,
  note,
  num,
  range,
  select,
  sync,
  timeBar,
  typeset,
  tr,
} from "./ui.mjs";
import { coneData, coneSkyControls } from "./cone-data.mjs";
import {
  buildCone,
  coneFrame,
  coneTerms,
  greatCircleCount,
  timeBracket,
  conePlaneFields,
  includesConeTerm,
  rayTemperatureHistory,
} from "./lightcone-field.mjs";
import { coneContrast, scaleLine, symmetricLog } from "./charts.mjs";

const sourceThreshold = 1e-7; // Temperature source per Mpc.
const sourceCoordinate = (value) => symmetricLog(value, sourceThreshold);

function sourceAxis(peak) {
  const limit = sourceCoordinate(peak || sourceThreshold) * 1.05;
  const tickvals = [0], ticktext = ["0"];
  const highest = Math.floor(Math.log10(peak || sourceThreshold));
  const lowest = Math.min(highest, Math.log10(sourceThreshold) + 1);
  const step = Math.max(1, Math.ceil((highest - lowest + 1) / 3));
  for (let exponent = highest; exponent >= lowest; exponent -= step) {
    const coordinate = sourceCoordinate(10 ** exponent);
    tickvals.push(coordinate, -coordinate);
    ticktext.push(`10<sup>${exponent}</sup>`, `−10<sup>${exponent}</sup>`);
  }
  return { range: [-limit, limit], tickvals, ticktext, autorange: false, fixedrange: true };
}
const count = greatCircleCount,
  gridSize = 177,
  arrowGrid = 21,
  steps = 1600,
  tauCircle = 2 * Math.PI;
const labels = ["Intrinsic", "Gravitational", "Doppler", "Quadrupole", "ISW"];
const sourceColors = ["#286692", "#926032", "#397761", "#b34c66", "#6251aa"];
const rgb = (v) => "rgb(" + heat(v).join(",") + ")";
const mix = (a, b, t) => a + (b - a) * t;
function ring(g, cx, cy, r, width, data, limit, stretch = false) {
  for (let i = 0; i < data.length; i++) {
    let v = data[i] / (limit || 1);
    if (stretch) v = coneContrast(v);
    g.strokeStyle = rgb(v);
    g.lineWidth = width;
    g.beginPath();
    g.arc(
      cx,
      cy,
      Math.max(0.2, r),
      (-tauCircle * (i + 0.55)) / data.length,
      (-tauCircle * (i - 0.55)) / data.length,
    );
    g.stroke();
  }
}
const shadeOf = (v) => Math.round(173 + 75 * Math.max(-1, Math.min(1, v)));
function drawArrows(g, r, [vx, vy], scale) {
  if (!scale) return;
  const pitch = (2 * r) / (arrowGrid - 1);
  g.beginPath();
  for (let j = 1; j < arrowGrid - 1; j++)
    for (let i = 1; i < arrowGrid - 1; i++) {
      const x = i * pitch - r,
        y = r - j * pitch;
      if (Math.hypot(x, y) > r - pitch / 2) continue;
      const at = j * arrowGrid + i,
        dx = (pitch * vx[at]) / scale,
        dy = (-pitch * vy[at]) / scale,
        len = Math.hypot(dx, dy);
      if (len < 0.4) continue;
      const tx = x + dx / 2,
        ty = y + dy / 2,
        head = Math.min(3, len * 0.35) / len;
      g.moveTo(x - dx / 2, y - dy / 2);
      g.lineTo(tx, ty);
      g.lineTo(tx - head * (dx + dy * 0.55), ty - head * (dy - dx * 0.55));
      g.moveTo(tx, ty);
      g.lineTo(tx - head * (dx - dy * 0.55), ty - head * (dy + dx * 0.55));
    }
  g.strokeStyle = "rgba(255,255,255,.85)";
  g.lineWidth = 2.4;
  g.stroke();
  g.strokeStyle = "#182633";
  g.lineWidth = 1.25;
  g.stroke();
}
function rayPick(element, onPick) {
  element.classList.add("interactive");
  element.onclick = (e) => {
    const rect = element.getBoundingClientRect(),
      x = e.clientX - rect.left - rect.width / 2,
      y = rect.height / 2 - e.clientY + rect.top;
    if (Math.hypot(x, y) > 3) onPick(Math.atan2(y, x));
  };
}
function disc(host, label, render, onPick) {
  const c = canvas(host, 500, 365, label);
  rayPick(c.element, onPick);
  return (state) =>
    c.paint((g, w, h) => {
      g.clearRect(0, 0, w, h);
      const r = 0.4 * Math.min(w, h),
        x = w / 2,
        y = h / 2;
      g.save();
      g.translate(x, y);
      render(g, r, state);
      g.fillStyle = "#423e39";
      g.font = "12px Arial";
      g.textAlign = "center";
      g.fillText("0°", r + 16, 4);
      g.fillText("90°", 0, -r - 8);
      g.fillText("180°", -r - 19, 4);
      g.fillText("270°", 0, r + 18);
      g.restore();
    });
}
export async function lightcone(m) {
  const { bg, realization: makeField } = await coneData(m);
  const tau = bg.tau, end = tau.at(-1);
  const rec = m.epochs.find((e) => e.id === "rec").tau,
    reio = m.epochs.find((e) => e.id === "reio").tau;
  const windows = {
    allTimes: [tau[0], end],
    recWindow: [rec - 115, rec + 190],
    reioWindow: [reio - 1900, reio + 2600],
  };
  let seed = integer("coneSeed", 1, 0, 2147483647),
    term = fromList("effect", ["total", "primarySum", ...coneTerms], "total"),
    windowKey = fromList("coneWindow", Object.keys(windows), "allTimes"),
    [start, stop] = windows[windowKey];
  let time = bounded("eta", windowKey === "reioWindow" ? reio : rec, start, stop);
  let azimuth = integer("ray", 0, 0, count - 1);
  let cone, plane, angularAxis, diagnosticKey;
  let species = fromList("coneVelocity", ["v_g", "v_b"], "v_g");
  function realization() {
    const { band, fields } = makeField(seed);
    cone = buildCone(band, fields, bg, count);
    angularAxis = sourceAxis(cone.rateLimit);
    plane = conePlaneFields(band, fields, end, gridSize, arrowGrid);
    diagnosticKey = null;
  }
  realization();
  const settings = coneSkyControls(draw);
  select("coneEffect", "effect", choices(["total", "primarySum", ...coneTerms]), term, (v) => {
    term = v;
    sync({ effect: v });
    draw();
  });
  const period = select("conePeriod", "coneWindow", choices(Object.keys(windows)), windowKey, (v) => {
    windowKey = v;
    [start, stop] = windows[v];
    setTime(v === "allTimes" ? time : v === "recWindow" ? rec : reio);
    sync({ coneWindow: v });
  });
  const gains = ["1", "2", "4", "8"];
  let gain = Number(fromList("coneGain", gains, "2"));
  select(
    "colorGain",
    "coneGain",
    gains.map((v) => [v, "×" + v]),
    gain,
    (v) => {
      gain = Number(v);
      sync({ coneGain: v });
      draw();
    },
  );
  const toStep = () => Math.round((steps * (time - start)) / (stop - start));
  const stepToTime = (i) => setTime(mix(start, stop, i / steps));
  const slider = range("conformalTime", "coneTime", 0, steps, 1, toStep(), stepToTime);
  function setTime(v) {
    time = Math.max(start, Math.min(stop, v));
    slider.value = toStep();
    sync({ eta: Number(time.toFixed(4)) });
    draw();
  }
  const play = animate(toStep, stepToTime, steps, undefined, "playShort");
  const clock = timeBar(slider, play, "\\eta", "Mpc");
  clock.options.append(period.parentElement);
  const ray = range("coneRay", "ray", 0, count - 1, 1, azimuth, (i) => setRay(i));
  function setRay(i) {
    azimuth = (i + count) % count;
    ray.value = azimuth;
    sync({ ray: azimuth });
    draw();
  }
  const pick = (angle) => setRay(Math.round((angle / tauCircle) * count));
  const reroll = el("button", { type: "button" }, tr("newRealization"));
  reroll.onclick = () => {
    seed = (seed + 1) % 2147483648;
    sync({ coneSeed: seed });
    realization();
    draw();
  };
  $("controls").append(reroll);
  const deck = el("div", { class: "cone-fields" });
  $("figures").classList.add("cone-layout");
  $("figures").append(deck);
  const panels = ["coneTemperature", "conePotential", "coneVelocity"].map((key, index) => {
    const host = figure(key, false, ["coneTemperatureHint", "conePotentialHint", "coneVelocityHint"][index]);
    deck.append(host.parentElement);
    const texture = document.createElement("canvas");
    texture.width = texture.height = gridSize;
    const ctx = texture.getContext("2d"),
      pixels = ctx.createImageData(gridSize, gridSize);
    const paint = disc(
      host,
      key,
      (g, r, s) => {
        g.save();
        g.beginPath();
        g.arc(0, 0, r, 0, tauCircle);
        g.clip();
        g.drawImage(texture, -r, -r, 2 * r, 2 * r);
        if (index === 2) drawArrows(g, r, s.spatial.vectors, s.spatial.arrowScale);
        g.restore();
        g.strokeStyle = "#716e69";
        g.lineWidth = 1;
        g.beginPath();
        g.arc(0, 0, r, 0, tauCircle);
        g.stroke();
        const radius = (r * (end - time)) / end;
        const showPotential = index === 1 && settings.swMode === "swPath";
        ring(g, 0, 0, radius, 6, showPotential ? s.potential : s.parts[index],
          (showPotential ? plane.limits.potential : cone.rateLimit) / gain, !showPotential);
        const a = (azimuth * tauCircle) / count;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(radius * Math.cos(a), -radius * Math.sin(a));
        g.strokeStyle = "#514b44";
        g.lineWidth = 1;
        g.stroke();
        g.beginPath();
        g.arc(0, 0, 2, 0, tauCircle);
        g.fillStyle = showPotential && radius === 0 ? rgb(s.potential[0] / (plane.limits.potential / gain || 1)) : "#242424";
        g.fill();
      },
      pick,
    );
    const formula = el("span");
    host.append(formula);
    const legend = scaleLine(host);
    const potentialKey = index === 1 ? el("div", {}, tr("potentialRingScale")) : null;
    if (potentialKey) host.append(potentialKey);
    const potentialLegend = potentialKey && scaleLine(potentialKey);
    const output = el("p", { class: "cone-source-value" });
    host.append(output);
    function label() {
      const symbol = species === "v_g" ? "\\gamma" : "b";
      formula.replaceChildren(
        math(
          [
            String.raw`\Theta_0=\delta_\gamma/4`,
            String.raw`\Psi`,
            "u_{" + symbol + String.raw`}\;(\mathrm{Mpc})`,
          ][index],
        ),
      );
    }
    label();
    if (index === 2) {
      const sel = select(
        "coneFlow",
        "coneVelocity",
        [
          ["v_g", tr("conePhotons")],
          ["v_b", tr("coneBaryons")],
        ],
        species,
        (v) => {
          species = v;
          sync({ coneVelocity: v });
          label();
          typeset(formula);
          draw();
        },
      );
      const heading = host.parentElement.querySelector("h3");
      const header = el("div", { class: "cone-flow-choice" });
      heading.before(header);
      header.append(heading, sel.parentElement);
      sel.setAttribute("aria-label", tr("coneFlow"));
    }
    return (state) => {
      const limit = plane.limits[["temperature", "potential", species][index]] / gain,
        image = state.spatial.images[index];
      for (let y = 0; y < gridSize; y++)
        for (let x = 0; x < gridSize; x++) {
          const v = image[(gridSize - 1 - y) * gridSize + x] / (limit || 1),
            shade = shadeOf(v),
            i = 4 * (gridSize * y + x);
          pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = shade;
          pixels.data[i + 3] = 255;
        }
      ctx.putImageData(pixels, 0, 0);
      paint(state);
      legend(limit, true, "linear-gradient(to right,rgb(98,98,98),rgb(248,248,248))");
      output.textContent =
        tr(["intrinsic", "gravityAtScattering", "doppler"][index]) + "  " + num(state.parts[index][azimuth]) + " Mpc⁻¹";
      if (potentialKey) {
        potentialKey.hidden = settings.swMode !== "swPath";
        if (!potentialKey.hidden) {
          potentialLegend(limit);
          output.textContent = tr("potentialOnShell") + "  " + num(state.potential[azimuth]);
        }
      }
      if (index === 2) output.append(" · " + tr("coneArrowKey") + " " + num(state.spatial.arrowScale) + " c");
    };
  });
  const right = figure("coneSky", false, "coneSkyHint");
  deck.append(right.parentElement);
  const ringKey = el("div", { class: "cone-ring-key" }, el("span", {}, tr("coneRingScale")));
  deck.append(ringKey);
  const ringLegend = scaleLine(ringKey);
  const vis = figure("coneVisibility", false, "coneVisibilityHint");
  const angularHost = figure("coneSourceSum", false, "coneSumHint");
  const drawRight = disc(
    right,
    "coneSky",
    (g, r, s) => {
      ring(g, 0, 0, r * 0.87, r * 0.19, s.sky, cone.skyLimit / gain);
      const a = (azimuth * tauCircle) / count;
      g.save();
      g.rotate(-a);
      g.beginPath();
      g.moveTo(r * 0.73, 0);
      g.lineTo(r * 0.99, 0);
      g.strokeStyle = "#282522";
      g.lineWidth = 2;
      g.stroke();
      g.restore();
      g.textAlign = "center";
      g.fillStyle = "#3b3834";
      g.font = "15px Arial";
      g.fillText("ΔT/T", 0, -4);
      g.fillText(num(s.sky[azimuth]), 0, 16);
    },
    pick,
  );
  const rightLegend = scaleLine(right);
  angularHost.classList.add("plot");
  const angles = Array.from({ length: count + 1 }, (_, i) => (i * 360) / count);
  function drawAngular(state) {
    const curve = (values) => {
      const raw = [...values, values[0]];
      return {
        x: angles,
        y: raw.map(sourceCoordinate),
        customdata: raw,
        hovertemplate: "%{x:.1f}° · %{customdata:.4g} Mpc⁻¹<extra>%{fullData.name}</extra>",
      };
    };
    const lines = state.parts.map((v, i) => ({
      ...curve(v),
      name: labels[i],
      mode: "lines",
      line: { color: sourceColors[i], width: 1.6 },
    }));
    const subtotal = state.parts[0].map((v, i) => v + state.parts[1][i] + state.parts[2][i]);
    const total = subtotal.map((v, i) => v + state.parts[3][i] + state.parts[4][i]);
    lines.push(
      {
        ...curve(subtotal),
        name: "Three-term sum",
        mode: "lines",
        line: { color: "#8b497f", width: 2, dash: "dash" },
      },
      { ...curve(total), name: "Total", mode: "lines", line: { color: "#202629", width: 2, dash: "dot" } },
    );
    const a = angles[azimuth];
    Plotly.react(
      angularHost,
      lines,
      {
        margin: { l: 64, r: 12, t: 12, b: 45 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        xaxis: { title: { text: "Viewing angle [°]" }, range: [0, 360], dtick: 90 },
        yaxis: {
          title: { text: "Temperature source [Mpc⁻¹]" },
          ...angularAxis,
          automargin: true,
        },
        legend: { orientation: "h", y: 1.02, yanchor: "bottom" },
        shapes: [
          {
            type: "line",
            x0: a,
            x1: a,
            y0: 0,
            y1: 1,
            yref: "paper",
            line: { width: 1, dash: "dot", color: "#555" },
          },
        ],
      },
      { responsive: true, displaylogo: false },
    ).then(() => bindPlot(angularHost, (p) => setRay(Math.round((p.x / 360) * count))));
  }
  const history = figure("coneHistory");
  vis.classList.add("plot");
  history.classList.add("plot");
  $("context").append(note(tr("rayGravityHint")), note(tr("coneScope")));
  const peaks = [
    [rec - 115, rec + 190, "Recombination"],
    [reio - 1900, reio + 2600, "Reionization"],
  ].map(([a, b, label]) => {
    let index = timeBracket(tau, a).hi;
    for (let i = index; i < tau.length && tau[i] <= b; i++)
      if (bg.visibility[i] > bg.visibility[index]) index = i;
    return { x: tau[index], y: bg.visibility[index], label };
  });
  function diagnostics() {
    const { swMode, skyReference } = settings;
    const key = [seed, azimuth, windowKey, term, swMode, skyReference].join("/");
    const cursor = {
      type: "line",
      x0: time,
      x1: time,
      y0: 0,
      y1: 1,
      yref: "paper",
      line: { color: "#635950", width: 1.4, dash: "dot" },
    };
    if (key === diagnosticKey) {
      for (const graph of [vis, history])
        Plotly.relayout(graph, { "shapes[0].x0": time, "shapes[0].x1": time });
      return;
    }
    diagnosticKey = key;
    const startIndex = timeBracket(tau, start).lo,
      last = timeBracket(tau, stop).hi;
    const x = tau.slice(startIndex, last + 1);
    const historyRows = rayTemperatureHistory(cone, startIndex, last, azimuth, swMode, skyReference);
    const lines = historyRows.map((y, j) => ({
      name: j === 1 ? (swMode === "swPath" ? "Gravitational redshift along ray" : "SW at scattering") : labels[j],
      x,
      y,
      mode: "lines",
      line: { color: sourceColors[j], width: 1.6 },
    }));
    const selected =
      term === "total" ? [...lines] : lines.filter((_, i) => includesConeTerm(term, coneTerms[i]));
    if (term === "total" || term === "primarySum")
      selected.push({
        name: term === "total" ? "Total" : "Three-term sum",
        x,
        y: x.map((_, i) => selected.reduce((v, line) => v + line.y[i], 0)),
        mode: "lines",
        line: { color: "#262627", width: 2 },
      });
    for (const [host, data, title] of [
      [
        vis,
        [
          {
            x,
            y: Array.from(bg.visibility.slice(startIndex, last + 1), (v) => (v > 0 ? v : null)),
            mode: "lines",
            name: "Visibility",
            connectgaps: false,
            line: { color: "#47776d" },
          },
        ],
        "Visibility [Mpc⁻¹]",
      ],
      [history, selected, "Observer-bound ΔT/T"],
    ]) {
      Plotly.react(
        host,
        data,
        {
          margin: { l: 60, r: 14, t: 8, b: 45 },
          paper_bgcolor: "rgba(0,0,0,0)",
          plot_bgcolor: "rgba(0,0,0,0)",
          xaxis: { title: { text: "Conformal time [Mpc]" }, range: [start, stop] },
          yaxis:
            host === vis
              ? {
                  title: { text: title },
                  type: "log",
                  range: windowKey === "reioWindow" ? [-7, -4] : [-8, -1],
                  exponentformat: "power",
                  dtick: 1,
                  automargin: true,
                }
              : { title: { text: title }, automargin: true },
          annotations:
            host === vis
              ? peaks
                  .filter((p) => p.x >= start && p.x <= stop)
                  .map((p) => ({
                    x: p.x,
                    y: Math.log10(p.y),
                    text: p.label,
                    showarrow: true,
                    ax: 35,
                    ay: -18,
                    font: { size: 11 },
                  }))
              : [],
          showlegend: data.length > 1,
          legend: { orientation: "h", y: 1.02, yanchor: "bottom" },
          shapes: [cursor],
        },
        { responsive: true, displaylogo: false },
      ).then(() => bindPlot(host, (p) => setTime(p.x)));
    }
  }
  function draw() {
    const state = coneFrame(cone, time, term, settings.swMode, settings.skyReference),
      { lo, hi, f } = state;
    state.spatial = plane.sample(state, species);
    panels.forEach((panel) => panel(state));
    ringKey.firstElementChild.textContent = tr(settings.swMode === "swPath" ? "coneSourceRingScale" : "coneRingScale");
    ringLegend(cone.rateLimit / gain);
    drawAngular(state);
    drawRight(state);
    rightLegend(cone.skyLimit / gain);
    diagnostics();
    const a = mix(m.a[lo], m.a[hi], f);
    metrics([
      ["\\eta", num(time), "\\mathrm{Mpc}"],
      ["z", num(1 / a - 1)],
      ["\\chi", num(end - time), "\\mathrm{Mpc}"],
      ["\\varphi", num((azimuth * 360) / count), "{}^\\circ"],
      ["g", num(mix(bg.visibility[lo], bg.visibility[hi], f)), "\\mathrm{Mpc}^{-1}"],
      ["S_{T}", num(state.source[azimuth]), "\\mathrm{Mpc}^{-1}"],
      [settings.skyReference === "skyRelative" ? "\\Theta-\\langle\\Theta\\rangle_{\\Omega}" : "\\Theta", num(state.sky[azimuth])],
      ["\\langle\\Theta\\rangle_{\\Omega}", num(state.mean)],
    ]);
    clock.update(time);
    ray.setAttribute("aria-valuetext", num((azimuth * 360) / count) + "°");
  }
  draw();
}
