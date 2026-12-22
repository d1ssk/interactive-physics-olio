import {
  $,
  animate,
  bounded,
  choices,
  el,
  figure,
  fromList,
  load,
  math,
  note,
  num,
  params,
  range,
  select,
  sync,
  timeBar,
  tr,
} from "./ui.mjs";
import { sliceColors } from "./space-colors.mjs";
import { hemisphere } from "./hemisphere.mjs";
import { coneContrast, scaleLine } from "./charts.mjs";
import { timeBracket } from "./lightcone-field.mjs";
import { recombinationShells, recombinationRates, recombinationStokes } from "./recombination-field.mjs";

function historyPlots(hosts, data, setTime) {
  const { tau, opacity, visibility } = data;
  const path = opacity.map((v) => 1 / v);
  const logRange = [Math.floor(Math.log10(Math.min(...path))), Math.ceil(Math.log10(Math.max(...path)))];
  const line = (name, y, color, dash = "solid") => ({
    x: tau,
    y,
    name,
    mode: "lines",
    line: { color, width: 2, dash },
    hovertemplate: "%{y:.4g}<extra>%{fullData.name}</extra>",
  });
  const normalized = (y) => {
    const peak = Math.max(...y);
    return y.map((v) => (peak ? v / peak : 0));
  };
  let selected, lastTime;
  function render(mode, sample, time) {
    const key = mode + sample.k;
    if (key === selected) {
      if (time !== lastTime)
        hosts.forEach((h) => Plotly.relayout(h, { "shapes[0].x0": time, "shapes[0].x1": time }));
      lastTime = time;
      return;
    }
    selected = key;
    lastTime = time;
    const y = sample[mode];
    const traces = [
      [
        line("Mean free path", path, "#326a95"),
        { ...line("Scattering rate", opacity, "#326a95"), yaxis: "y2", line: { width: 0 } },
      ],
      [
        line(mode === "s" ? "Dipole streaming" : "Metric driving", y.drive, "#326a95"),
        line("Collisions", y.collision, "#b55331"),
        line("Octupole streaming", y.leakage, "#8774a5", "dot"),
        line("Net growth", y.total, "#272e32", "dash"),
      ],
      [
        line("Temperature quadrupole", normalized(y.quadrupole), "#326a95"),
        line("Visibility", normalized(visibility), "#888370", "dot"),
        line("Surviving polarization source", normalized(y.observed), "#aa492d"),
        { ...line("Local scattering source", normalized(y.local), "#64834b", "dash"), visible: "legendonly" },
      ],
    ];
    hosts.forEach((h, i) => {
      const layout = {
        margin: { l: 62, r: i === 0 ? 64 : 16, t: 9, b: 44 },
        showlegend: i !== 0,
        legend: { orientation: "h", x: 0, y: 1.02, yanchor: "bottom", font: { size: 10 } },
        dragmode: "pan",
        hovermode: "x",
        uirevision: mode,
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        xaxis: {
          range: [tau[0], tau.at(-1)],
          title: { text: "Conformal time [Mpc]" },
          fixedrange: true,
        },
        yaxis: {
          title: { text: ["Path [Mpc]", "Rate [1/Mpc]", "Fraction of peak"][i], font: { size: 12 } },
          fixedrange: true,
        },
        shapes: [
          {
            type: "line",
            x0: time,
            x1: time,
            y0: 0,
            y1: 1,
            yref: "paper",
            line: { dash: "dot", width: 1.4, color: "#534941" },
          },
        ],
      };
      if (i === 0) {
        Object.assign(layout.yaxis, { type: "log", range: logRange, dtick: 1 });
        layout.yaxis2 = {
          title: { text: "Rate [1/Mpc]", font: { size: 12 } },
          type: "log",
          range: logRange.map((v) => -v),
          overlaying: "y",
          side: "right",
          showgrid: false,
          dtick: 1,
          fixedrange: true,
        };
      }
      if (i === 2) layout.yaxis.range = [0, 1.06];
      Plotly.react(h, traces[i], layout, { responsive: true, displayModeBar: false }).then(() => {
        if (h.dataset.timeClick) return;
        h.dataset.timeClick = "true";
        h.on("plotly_click", (e) => {
          if (e.points?.length) setTime(e.points[0].x);
        });
      });
    });
  }
  return render;
}

export async function recombinationView(
  peak,
  { bg, bandLimits, sqrtAs, realization, spatialView, registerSphere },
) {
  const [data, tensor] = await Promise.all([
    load("data/recombination-grid.json"),
    load("data/recombination-tensor.bin"),
  ]);
  const tau = data.tau,
    start = tau[0],
    end = tau.at(-1);
  const today = bg.tau.at(-1);
  let shells, stokes;
  const section = el(
    "section",
    { id: "recombination" },
    el("h2", {}, tr("recPolarization")),
    note(tr("recIntro")),
  );
  $("figures").after(section);
  const controls = el("div", { class: "rec-controls" }),
    readout = el("div", { class: "rec-readout" });
  const panels = el("div", { class: "rec-panels" });
  section.append(controls, readout);
  let time = bounded("recTime", peak, start, end);
  const steps = 320,
    step = () => Math.round((steps * (time - start)) / (end - start));
  const move = (i) => setTime(start + ((end - start) * i) / steps);
  const slider = range("conformalTime", "recClock", 0, steps, 1, step(), move, controls);
  const play = animate(step, move, steps, undefined, "playShort", controls);
  function setting(label, values, def, options = choices(values)) {
    const input = select(
      label,
      label,
      options,
      fromList(label, values, def),
      (v) => {
        sync({ [label]: v });
        draw();
      },
      controls,
    );
    return input;
  }
  const epoch = setting("recContribution", ["recInstant", "recCumulative"], "recInstant");
  if (params.get("recInitial") === "recTensor") sync({ recInitial: "recTensorOnly" });
  const model = setting("recInitial", ["recScalar", "recTensorOnly"], "recScalar");
  const parity = setting("recComponent", ["recFull", "recB"], "recFull");
  const ks = data.diagnostics.map((row) => String(row.k));
  const nearest = data.diagnostics.reduce((best, row) =>
    Math.abs(row.k - 0.00187) < Math.abs(best.k - 0.00187) ? row : best,
  );
  const kChoice = setting(
    "recDiagnosticK",
    ks,
    String(nearest.k),
    data.diagnostics.map((row) => [String(row.k), row.k.toPrecision(3)]),
  );
  const plots = el("div", { class: "rec-plots" }),
    scene = el("div", { class: "rec-scene" });
  panels.append(plots, scene);
  const definitions = el(
    "div",
    { class: "rec-definitions" },
    math(String.raw`\Gamma_T=a n_e\sigma_T`),
    math(String.raw`\lambda_\gamma=1/\Gamma_T`),
    math(String.raw`g=\Gamma_T e^{-\kappa}`),
    note(tr("recDefinitionHint")),
  );
  section.append(definitions, panels);
  const clockHost = el("div");
  panels.before(clockHost);
  const clock = timeBar(slider, play, "\\eta", "Mpc", clockHost);
  const charts = ["recOpacity", "recGrowth", "recEscape"].map((key, i) => {
    const chart = figure(key, false, ["recBackgroundHint", "recGrowthHint", "recEscapeHint"][i], plots);
    chart.classList.add("rec-history");
    return chart;
  });
  const balances = [
    [String.raw`\Theta_2'=\tfrac{2k}{3}\Theta_1`, String.raw`-\tfrac{3k}{7}\Theta_3`],
    [String.raw`\Theta_2'=-h'`, String.raw`-\tfrac{\sqrt{5}k}{7}\Theta_3`],
  ].map((terms) => {
    const eq = el(
      "div",
      { class: "rec-balance" },
      ...[...terms, String.raw`+\Gamma_T(P-\Theta_2)`].map(math),
    );
    charts[1].after(eq);
    return eq;
  });
  const plot = historyPlots(charts, data, setTime);
  const graphs = ["recDipole", "recQuadrupole", "recObserver"];
  const hosts = graphs.map((key, i) =>
    figure(key, false, ["recDipoleHint", "recQuadrupoleHint", "recSkyHint"][i], scene),
  );
  const globes = hosts.map((host, i) =>
    hemisphere(host, graphs[i], -38, 15, {
      count: 65,
      stickDirections: i === 2 ? data.directions : null,
      onView: spatialView,
    }),
  );
  globes.forEach(registerSphere);
  const directions = globes[0].tiles.map((tile) => tile.n);
  const neutral = globes[2].tiles.map(() => [0, 0, 0]);
  const strengthColors = sliceColors("viridis");
  const legends = hosts.slice(0, 2).map(scaleLine);
  const stickKey = note("");
  hosts[2].append(stickKey);
  const gauge = el("div", { class: "rec-length" });
  const length = el("span", { class: "rec-length-value" }),
    reference = el("span", { class: "rec-length-band" });
  const low = Math.floor(Math.log10(Math.min(...data.opacity.map((v) => 1 / v))));
  const high = Math.ceil(Math.log10(Math.max(...data.opacity.map((v) => 1 / v))));
  const pos = (x) => (100 * (Math.log10(x) - low)) / (high - low) + "%";
  reference.style.left = pos(1 / bandLimits.high);
  reference.style.right = 100 - parseFloat(pos(1 / bandLimits.low)) + "%";
  const ticks = el("div", { class: "rec-ticks" });
  for (let j = low; j <= high; j++) {
    const tick = el("span", {}, (10 ** j).toString());
    tick.style.left = pos(10 ** j);
    ticks.append(tick);
  }
  gauge.append(
    math(String.raw`\lambda_\gamma\; (\mathrm{Mpc})`),
    el("div", { class: "rec-track" }, length, reference),
    ticks,
    note(tr("recRulerHint")),
  );
  const details = el("details", {}, el("summary", {}, tr("recMethod")), note(tr("recMethodText")));
  section.append(gauge, details);
  const outputs = [];
  for (const label of [
    String.raw`\eta\ (\mathrm{Mpc})`,
    "z",
    String.raw`\lambda_\gamma\ (\mathrm{Mpc})`,
    String.raw`\Gamma_T\ (\mathrm{Mpc}^{-1})`,
    String.raw`k\lambda_\gamma`,
    String.raw`\chi\ (\mathrm{Mpc})`,
    "r",
  ]) {
    const output = el("output");
    outputs.push(output);
    readout.append(el("span", {}, math(label), " ", output));
  }

  function setTime(t) {
    time = Math.max(start, Math.min(end, t));
    slider.value = step();
    sync({ recTime: +time.toFixed(4) });

    draw();
  }
  function draw() {
    const bracket = timeBracket(tau, time),
      { lo, hi, f } = bracket;
    const at = (row) => row[lo] + f * (row[hi] - row[lo]);
    const opacity = at(data.opacity),
      path = 1 / opacity;
    [time, 1 / at(data.a) - 1, path, opacity].forEach((v, i) => (outputs[i].value = num(v)));
    outputs[4].value = num(bandLimits.low * path) + " – " + num(bandLimits.high * path);
    outputs[5].value = num(today - time);
    outputs[6].value = model.value === "recScalar" ? "0" : "1";
    length.style.width = pos(path);
    clock.update(time);
    const tensorMode = model.value !== "recScalar";
    plot(tensorMode ? "t" : "s", data.diagnostics[kChoice.selectedIndex], time);
    balances[0].hidden = tensorMode;
    balances[1].hidden = !tensorMode;
    const driverTitle = tr(tensorMode ? "recStrain" : "recDipole");
    hosts[0].parentElement.querySelector("h3").textContent = driverTitle;
    hosts[0].querySelector("canvas").setAttribute("aria-label", driverTitle + ". " + tr("sphereGesture"));
    hosts[0].parentElement.lastElementChild.textContent = tr(tensorMode ? "recStrainHint" : "recDipoleHint");
    const moments = shells.sample(time, tensorMode);
    moments.forEach((values, i) => {
      const limit = (tensorMode ? shells.tensorLimits : shells.limits)[i];
      globes[i].draw(
        Array.from(values, (v) => [2 * coneContrast(v / (limit || 1)) - 1, 0, 0]),
        null,
        1,
        "T",
        false,
        null,
        {
          caption: i
            ? tensorMode
              ? "Tensor quadrupole strength"
              : "Scalar quadrupole strength"
            : tensorMode
              ? "Strain rate [1/Mpc]"
              : "Comoving dipole RMS",
          palette: strengthColors.palette,
          radiusFraction: (today - time) / today,
        },
      );
      legends[i](limit, false, strengthColors.gradient);
    });
    const sticks = stokes.sample(bracket, epoch.value, tensorMode, parity.value === "recB");
    const scale = stokes.limits[epoch.value];
    globes[2].draw(neutral, null, 1, "T", true, null, {
      stokes: sticks,
      stickScale: scale,
      caption: parity.value === "recB" ? "B polarization" : "Linear polarization",
    });
    stickKey.textContent =
      tr("stickLimit") + " " + num(scale) + (epoch.value === "recInstant" ? " μK/Mpc" : " μK");
  }
  function refreshRealization() {
    const { band, fields } = realization();
    shells = recombinationShells(band, fields, bg, tau, directions, data.tensorBand);
    const rates = recombinationRates(band, fields, bg, tau, data.directions, sqrtAs, tensor);
    stokes = recombinationStokes(tau, rates, data.directions.length);
    draw();
  }
  refreshRealization();
  if (location.hash === "#recombination") requestAnimationFrame(() => section.scrollIntoView());
  return refreshRealization;
}
