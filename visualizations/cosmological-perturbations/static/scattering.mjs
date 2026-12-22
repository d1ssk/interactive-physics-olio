// Single-site Thomson gain. Both panels use the same propagation directions and camera.
import { hemisphere } from "./hemisphere.mjs";
import { scaleLine } from "./charts.mjs";
import {
  cross, dot, frame, localQuadrupole, localStokes, photonDirection, scatterMoments, thomsonContribution,
} from "./physics.mjs";
import { $, bounded, el, figure, fromList, groupControls, math, metrics, note, num, params, range, select, sync, tr } from "./ui.mjs";

const examples = {
  tempQuadrupole: [0, 1, 0],
  isotropicLight: [1, 0, 0],
  electricQuadrupole: [0, 0, 1],
  cancelQuadrupoles: [0, 1, 1 / Math.sqrt(6)],
};
const amplitudeIds = ["monopole", "tempQuad", "eQuad"];
const colorLabels = { T: "temp", P: "polarMagnitude", Q: null, U: null, CQ: "qContribution", CU: "uContribution" };

function colorSelector(host, key, label, fields, initial, onChange) {
  const options = fields.map(f => [f, colorLabels[f] ? tr(colorLabels[f]) : "Stokes " + f]);
  const input = select(label, key, options, initial, value => {
    sync({ [key]: value });
    onChange();
  });
  host.before(input.parentElement);
  return input;
}

function definitions() {
  const section = el("section", { class: "multipole-definition" });
  const tex = String.raw;
  function block(title, explanation, ...equations) {
    section.append(el("h3", {}, tr(title)), note(tr(explanation)),
      el("div", { class: "multipole-equations" }, ...equations.map(math)));
  }
  block("screenDefinition", "screenExplanation",
    tex`J=\tfrac12\begin{pmatrix}\Theta+Q&U\\U&\Theta-Q\end{pmatrix}`,
    tex`|P|=\sqrt{Q^2+U^2}`, tex`\psi=\tfrac12\operatorname{atan2}(U,Q)`);
  block("rayIntegral", "rayIntegralHint",
    tex`D_{ai}=\mathbf e_a^{\rm out}\cdot\mathbf e_i^{\rm in}`,
    tex`K=\tfrac32 D J_{\rm in}D^{\mathsf T}`,
    tex`C_Q=K_{11}-K_{22},\quad C_U=2K_{12}`,
    tex`(Q,U)_{\rm out}=\int (C_Q,C_U)\,\frac{d\Omega_{\rm in}}{4\pi}`);
  section.append(note(tr("unpolarizedRay")),
    math(tex`C_Q+i C_U=-\tfrac34\Theta_{\rm in}\sin^2\!\chi\,e^{2i\beta}`));
  block("localMoments", "localMomentsHint",
    tex`\Theta_{\rm in}=\Theta_0+\Theta_2 P_2(\hat{\mathbf n}\cdot\hat{\mathbf x})`,
    tex`\Pi=\frac{\Theta_2-\sqrt6 E_2}{10}`,
    tex`\Theta_{0,\rm out}=\Theta_0,\quad\Theta_{2,\rm out}=\Pi,\quad E_{2,\rm out}=-\sqrt6\,\Pi`);
  $("figures").append(section);
}

export function geometry() {
  const moments = amplitudeIds.map((key, i) => bounded(key, examples.tempQuadrupole[i], -1, 1));
  const preset = select("scatterExample", "scatterExample",
    [...Object.keys(examples), "mixedSky"].map(key => [key, tr(key)]), "tempQuadrupole", key => {
      examples[key].forEach((v, i) => moments[i] = v);
      if (["T", "P"].includes(leftColor.value)) {
        leftColor.value = key === "electricQuadrupole" ? "P" : "T";
        sync({ scatterIn: leftColor.value });
      }
      updateAmplitudes();
    });
  preset.lastElementChild.disabled = true;
  const sliders = ["tempMonopole", "tempQuadrupole", "electricQuadrupole"].map((label, i) =>
    range(label, amplitudeIds[i], -1, 1, 0.01, moments[i], value => {
      moments[i] = value;
      updateAmplitudes();
    }));
  const numbers = sliders.map(input => {
    const value = el("output", { for: input.id });
    input.previousElementSibling.append(" ", value);
    return value;
  });

  const leftHost = figure("incoming", false, "incomingRayHint");
  const rightHost = figure("outgoing", false, "outgoingRayHint");
  const fields = ["T", "P", "Q", "U"];
  const leftFields = [...fields, "CQ", "CU"];
  const leftColor = colorSelector(leftHost, "scatterIn", "incidentColor", leftFields,
    fromList("scatterIn", leftFields, "T"), draw);
  const rightColor = colorSelector(rightHost, "scatterOut", "scatteredColor", fields,
    fromList("scatterOut", fields, "P"), draw);

  const longitude = bounded("scatterLon", -45, -180, 180), latitude = bounded("scatterLat", 23, -90, 90);
  const incoming = hemisphere(leftHost, "incoming", longitude, latitude, {
    count: 65, onView: rotate, onPick: n => pick("In", n),
  });
  const outgoing = hemisphere(rightHost, "outgoing", longitude, latitude, {
    count: 65, onView: rotate, onPick: n => pick("Out", n),
  });
  function rotate(lon, lat, commit) {
    incoming.setView(lon, lat);
    outgoing.setView(lon, lat);
    if (commit) sync({ scatterLon: +lon.toFixed(3), scatterLat: +lat.toFixed(3) });
  }
  const leftLegend = scaleLine(leftHost), rightLegend = scaleLine(rightHost);
  let hasIncident = params.has("rayInPolar") || params.has("rayInAz");
  const angles = {}, rayControls = {};
  for (const side of ["In", "Out"]) {
    for (const coord of ["Az", "Polar"]) {
      const key = "ray" + side + coord;
      const azimuth = coord === "Az";
      angles[key] = bounded(key, azimuth ? (side === "In" ? 0 : -90) : 90, azimuth ? -180 : 0, 180);
      rayControls[key] = range(key, key, azimuth ? -180 : 0, 180, 0.1, angles[key], value => {
        angles[key] = value;
        updateRay(side);
      });
    }
  }
  groupControls("rayDirections", Object.keys(angles));
  function updateRay(side) {
    if (side === "In") hasIncident = true;
    const changes = {};
    for (const key of ["ray" + side + "Az", "ray" + side + "Polar"]) {
      rayControls[key].value = angles[key];
      changes[key] = angles[key];
    }
    sync(changes);
    draw();
  }
  function pick(side, n) {
    angles["ray" + side + "Az"] = Math.atan2(n[1], n[0]) * 180 / Math.PI;
    angles["ray" + side + "Polar"] = Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180 / Math.PI;
    updateRay(side);
  }
  const directions = el("div", { class: "scatter-directions" });
  for (const [key, n] of [["alongAxis", [1, 0, 0]], ["atEquator", [0, -1, 0]]]) {
    const button = el("button", { type: "button" }, tr(key));
    button.onclick = () => pick("Out", n);
    directions.append(button);
  }
  rightHost.append(directions);
  const collinear = note(tr("parallelRays"));
  leftHost.append(collinear);
  definitions();

  const bases = incoming.tiles.map(({ n }) => frame(n));
  const shapes = incoming.tiles.map(({ n }, i) => localQuadrupole(n, bases[i]));
  let incidentValues, outgoingValues, gain;
  function updateAmplitudes(commit = true) {
    preset.value = Object.keys(examples).find(k => examples[k].every((v, i) => v === moments[i])) ?? "mixedSky";
    for (const [i, value] of moments.entries()) {
      sliders[i].value = value;
      numbers[i].textContent = num(value);
      sliders[i].setAttribute("aria-valuetext", num(value));
    }
    if (commit) sync(Object.fromEntries(amplitudeIds.map((key, i) => [key, moments[i]])));
    gain = scatterMoments(...moments);
    incidentValues = shapes.map(shape => localStokes(shape, moments));
    outgoingValues = shapes.map(shape => localStokes(shape, gain));
    draw();
  }

  function draw() {
    const ray = side => photonDirection(angles["ray" + side + "Polar"], angles["ray" + side + "Az"]);
    const out = ray("Out"), screen = frame(out), inc = hasIncident ? ray("In") : null;
    const normal = inc && cross(inc, out);
    const norm = normal && Math.hypot(...normal);
    const planeNormal = norm > 1e-9 ? normal.map(v => v / norm) : null;
    collinear.hidden = !inc || Boolean(planeNormal);

    const channel = leftColor.value, right = rightColor.value;
    const contribution = channel === "CQ" || channel === "CU";
    const values = contribution
      ? incidentValues.map((v, i) => thomsonContribution(v, bases[i], screen))
      : incidentValues;
    const field = contribution ? channel.slice(1) : channel;
    const leftScale = contribution ? Math.max(1, moments.reduce((sum, v) => sum + Math.abs(v), 0))
      : field === "T" ? 1 + Math.abs(moments[0]) : 0.62;
    incoming.draw(values, inc, leftScale, field, !contribution, null, {
      stickScale: 0.62, planeNormal, caption: contribution ? "Contribution to outgoing " + field : undefined,
    });
    leftLegend(leftScale, field !== "P");
    const rightScale = right === "T" ? Math.abs(moments[0]) + 0.35 : 0.53;
    outgoing.draw(outgoingValues, out, rightScale, right, true, null, { stickScale: 0.53, showBasis: true, planeNormal });
    rightLegend(rightScale, right !== "P");

    const [t, q, u] = localStokes(localQuadrupole(out, screen), gain);
    const value = v => Math.abs(v) < 1e-14 ? "0" : num(v);
    const rows = [["\\Theta_{\\rm out}", value(t)], ["Q_{\\rm out}", value(q)], ["U_{\\rm out}", value(u)],
      ["|P|_{\\rm out}", value(Math.hypot(q, u))]];
    if (inc) {
      const incident = frame(inc);
      const [, cq, cu] = thomsonContribution(localStokes(localQuadrupole(inc, incident), moments), incident, screen);
      rows.push(["\\chi", value(Math.atan2(norm, dot(inc, out)) * 180 / Math.PI), "{}^\\circ"],
        ["C_Q", value(cq)], ["C_U", value(cu)]);
    }
    metrics(rows);
  }
  updateAmplitudes(false);
}
