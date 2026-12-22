import { bandSkyGeometry, skyOrder } from "./sky-field.mjs";
import { flightHalfHeight, flightHalfWidth, flightParticles } from "./flight-particles.mjs";
import { scaleLine } from "./charts.mjs";
import { hemisphere } from "./hemisphere.mjs";
import {
  initialPhotonBand, initialTemperature, photonOrigin, referenceWavelength, streamingRms,
} from "./photon-field.mjs";
import { radiation } from "./radiation.mjs";
import {
  $, animate, bounded, choices, el, figure, fromList, integer, link, math, metrics,
  note, num, params, range, select, sync, tr,
} from "./ui.mjs";

const sections = ["angularDefinition", "freeFlight"];
const orders = Array.from({ length: skyOrder + 1 }, (_, i) => i);

export async function photonSky(model) {
  const section = fromList("skyPage", sections, "angularDefinition");
  if (params.get("skyPage") === "modelMoments") sync({ skyPage: section });
  const nav = el("nav", { "aria-label": tr("sky") });
  for (const key of sections) {
    const a = link(tr(key), { view: "sky", entry: null, skyPage: key });
    if (key === section) a.setAttribute("aria-current", "page");
    nav.append(a);
  }
  $("controls").before(nav);
  $("view-intro").textContent = tr(section + "Intro");
  if (section === "freeFlight") freeFlight();
  else await radiation(model);
}

function directionSphere(host) {
  const sphere = hemisphere(host, "local", bounded("camera", -35, -180, 180), bounded("cameraLat", 20, -90, 90), {
    count: 49,
    onView(lon, lat, commit) {
      sphere.setView(lon, lat);
      if (commit) sync({ camera: +lon.toFixed(3), cameraLat: +lat.toFixed(3) });
    },
  });
  const legend = scaleLine(host);
  return {
    tiles: sphere.tiles,
    paint(values, limit) {
      sphere.draw(values, null, limit, "T", false, null, { showAxes: true });
      legend(limit);
    },
  };
}

function freeFlight() {
  const maxDistance = 125;
  let pattern = fromList("initialSky", ["planeSeed", "randomSeed"], "planeSeed");
  let seed = integer("flightSeed", 1, 1, 4);
  const depth = bounded("pz", 0, -10000, 10000);
  let point = [bounded("px", 12.5, -flightHalfWidth, flightHalfWidth),
    bounded("py", 0, -flightHalfHeight, flightHalfHeight), depth];
  let distance = integer("flight", 0, 0, maxDistance);
  let band, limit, geometry;
  select("initialPhotons", "initialSky", choices(["planeSeed", "randomSeed"]), pattern, v => {
    pattern = v;
    sync({ initialSky: v });
    rebuild();
  });
  const seedInput = select("realization", "flightSeed", [1, 2, 3, 4].map(v => [v, String(v)]), seed, v => {
    seed = +v;
    sync({ flightSeed: seed });
    rebuild();
  });
  const positionControl = select("observerPreset", "flightPoint", choices(["pickedPoint", "waveCrest", "waveSlope"]), "pickedPoint", v => {
    if (v !== "pickedPoint") setPoint(v === "waveCrest" ? 0 : referenceWavelength / 8, 0);
  });
  positionControl.querySelector('[value="pickedPoint"]').disabled = true;
  const slider = range("flightDistance", "flight", 0, maxDistance, 1, distance, setDistance);
  animate(() => distance, setDistance, maxDistance, () => 0.25, "playFlight");
  const skyHost = figure("local", false, "flightSphereHint");
  const sky = directionSphere(skyHost);
  const particleHost = figure("particleFlight", false, "particleHint");
  const particles = flightParticles(particleHost, setPoint);
  const particleLegend = scaleLine(particleHost);
  const bars = figure("orderRms", true, "orderRmsHint");
  bars.className = "photon-moments";
  const rows = orders.map(l => {
    const bar = el("span", { class: "photon-bar" }), output = el("output");
    bars.append(el("div", { class: "photon-order" }, math("\\ell=" + l),
      el("div", { class: "photon-track", "aria-hidden": "true" }, bar), output));
    return { bar, output };
  });
  $("context").prepend(math(String.raw`\Theta(\mathbf{x},\hat{\mathbf n},s)=\Theta_{\rm ini}(\mathbf{x}-s\hat{\mathbf n})`),
    note(tr("flightPhysics")), math(String.raw`\Theta_{\rm ini}=\delta_{\gamma,{\rm ini}}/4`));
  function setDistance(v) {
    distance = v;
    slider.value = v;
    sync({ flight: v });
    draw();
  }
  function setPoint(x, y) {
    point = [x, y, depth];
    sync({ px: point[0], py: point[1], pz: point[2] });
    rebuildPoint();
  }
  function rebuild() {
    band = initialPhotonBand(pattern === "randomSeed", seed);
    limit = band.reduce((total, shell) => total + shell.modes.reduce((s, w) => s + Math.abs(w.amplitude), 0), 0);
    seedInput.parentElement.hidden = pattern !== "randomSeed";
    positionControl.parentElement.hidden = pattern !== "planeSeed";
    particles.sample(band, limit, depth);
    particleLegend(limit);
    rebuildPoint();
  }
  function rebuildPoint() {
    const phase = point[0] / referenceWavelength;
    positionControl.value = Math.abs(phase - Math.round(phase)) < 1e-8 ? "waveCrest"
      : Math.abs(phase - 0.125 - Math.round(phase - 0.125)) < 1e-8 ? "waveSlope" : "pickedPoint";
    geometry = bandSkyGeometry(band, point);
    draw();
  }
  function draw() {
    const values = sky.tiles.map(({ n }) => [initialTemperature(band, photonOrigin(point, n, distance)), 0, 0]);
    sky.paint(values, limit);
    particles.draw(distance, point);
    const rms = streamingRms(band, geometry, distance);
    rows.forEach(({ bar, output }, l) => {
      bar.style.width = (100 * rms[l] / limit) + "%";
      output.value = num(rms[l] < 1e-14 * limit ? 0 : rms[l]);
    });
    metrics([
      ["s", String(distance), "\\mathrm{Mpc}"],
      ["\\mathbf{x}", "(" + point.map(num).join(", ") + ")", "\\mathrm{Mpc}"],
    ]);
    slider.setAttribute("aria-valuetext", distance + " Mpc");
  }
  rebuild();
}
