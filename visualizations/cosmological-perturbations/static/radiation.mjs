import { hemisphere } from "./hemisphere.mjs";
import {
  angularKernel,
  dot,
  evaluate,
  phase,
  multipolePhase,
  photonDirection,
  planeWave,
} from "./physics.mjs";
import {
  $,
  bounded,
  el,
  figure,
  fromList,
  groupControls,
  integer,
  link,
  load,
  math,
  metrics,
  nearest,
  num,
  plot,
  range,
  select,
  sync,
  tr,
  typeset,
} from "./ui.mjs";
import { fieldMap, sampleGrid, scaleLine } from "./charts.mjs";

const orderList = (start, end) => Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i);
export async function radiation(model) {
  const validTypes = ["s", "v", "t"];
  let mode = fromList("mode", validTypes, "s");
  const minM = mode === "s" ? 0 : mode === "v" ? 1 : 2;
  // The transfer table uses positive tensor helicity. Parity reverses B for negative helicity.
  let m = minM * (fromList("sign", ["+", "-"], "+") === "-" ? -1 : 1);
  const kinds = ["T", "E", "B"];
  let kind = fromList("field", kinds, "T");
  let l = integer("order", 2, 0, 8);
  let ik = integer("ik", nearest(model.k, 0.025), 0, model.k.length - 1);
  let z = bounded("z", 0, -1, 1);
  let x = bounded("x", 0.125, -1, 1),
    y = bounded("y", 0.125, -1, 1);
  let az = bounded("az", 42, -180, 180),
    polar = bounded("polar", 63, 0, 180);
  let lon = bounded("camera", -56, -180, 180);
  let waveAz = bounded("waveAz", 0, -180, 180),
    waveElev = bounded("waveElev", 0, -90, 90);
  let cameraLat = bounded("cameraLat", 20, -90, 90);
  let wave = planeWave(ik, waveAz, waveElev);
  function commitSelection() {
    sync({ mode, field: kind, order: l, sign: m < 0 ? "-" : "+" });
    rebuild();
    updateHistory();
  }
  const fieldOptions = kinds.map(k => [k, tr(k === "T" ? "temp" : k)]);
  const orderOptions = min => orderList(min, 8).map(v => [v, String(v)]);
  {
    const order = select("order", "order", orderOptions(0), l, v => {
      l = +v;
      constrainToOrder();
      commitSelection();
    });
    order.previousElementSibling.append(" ", math("\\ell"));
    const sectors = el("fieldset", {}, el("legend", {}, tr("svtComponent")));
    $("controls").append(el("div", { class: "curve-controls harmonic-sectors" }, sectors));
    const radios = [0, 1, -1, 2, -2].map(value => {
      const sector = validTypes[Math.abs(value)];
      const input = el("input", { type: "radio", name: "helicityMode", value });
      input.onchange = () => {
        m = value;
        mode = sector;
        commitSelection();
      };
      sectors.append(el("label", {}, input, tr(sector), math("m=" + (value > 0 ? "+" : "") + value)));
      return input;
    });
    const field = select("field", "field", fieldOptions, kind, v => {
      kind = v;
      commitSelection();
    });
    function constrainToOrder() {
      if (Math.abs(m) > l) {
        mode = "s";
        m = 0;
      }
      if (l < 2) kind = "T";
      field.value = kind;
      for (const option of field.options) option.disabled = option.value !== "T" && l < 2;
      for (const input of radios) {
        input.disabled = Math.abs(+input.value) > l;
        input.checked = +input.value === m;
      }
    }
    constrainToOrder();
  }
  const xpos = range("positionX", "x", -1, 1, 0.005, x, (v) => position(v, y)),
    ypos = range("positionY", "y", -1, 1, 0.005, y, (v) => position(x, v));
  range("depth", "z", -1, 1, 0.01, z, (v) => {
    z = v;
    sync({ z });
    draw();
  });
  const azimuth = range("angle", "az", -180, 180, 1, az, (v) => setDirection(v, polar));
  const inclination = range("inclination", "polar", 0, 180, 1, polar, (v) => setDirection(az, v));
  const cameraLongitude = range("camera", "camera", -180, 180, 1, lon, (v) =>
    changeCamera(v, cameraLat, true),
  );
  const cameraLatitude = range("cameraLat", "cameraLat", -90, 90, 1, cameraLat, (v) =>
    changeCamera(lon, v, true),
  );
  function changeCamera(x, y, commit) {
    lon = x;
    cameraLat = y;
    cameraLongitude.value = x;
    cameraLatitude.value = y;
    sphere.setView(x, y);
    if (commit) sync({ camera: +x.toFixed(3), cameraLat: +y.toFixed(3) });
  }
  function rotateWave(az, elev) {
    waveAz = az;
    waveElev = elev;
    sync({ waveAz, waveElev });
    wave = planeWave(ik, waveAz, waveElev);
    rebuild();
  }
  range("waveAz", "waveAz", -180, 180, 1, waveAz, (v) => rotateWave(v, waveElev));
  range("waveElev", "waveElev", -90, 90, 1, waveElev, (v) => rotateWave(waveAz, v));
  range("wave", "ik", 0, model.k.length - 1, 1, ik, v => {
    ik = v;
    sync({ ik });
    draw();
    updateHistory();
  });
  function position(X, Y) {
    x = X;
    y = Y;
    xpos.value = x;
    ypos.value = y;
    sync({ x, y });
    draw();
  }
  function setDirection(a, p) {
    az = a;
    polar = p;
    azimuth.value = a;
    inclination.value = p;
    sync({ az, polar });
    draw();
  }
  const pick = (n) =>
    setDirection(
      (Math.atan2(n[1], n[0]) * 180) / Math.PI,
      (Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI,
    );
  groupControls("orientations", ["x", "y", "z", "waveAz", "waveElev", "az", "polar", "camera", "cameraLat"]);
  const mapHost = figure("harmonicPlane", false, "planePick"),
    map = fieldMap(mapHost, "slice", 452, 452, [-1, 1], [-1, 1], true),
    mapLegend = scaleLine(mapHost);
  mapHost.before(math(String.raw`\operatorname{Re} W_\ell
    =\cos(\mathbf k\cdot\mathbf x-\ell\pi/2)`));
  const skyHost = figure("local", false, "definitionPick");
  let polarColor = fromList("polarColor", ["P", "Q", "U"], "P");
  let colorControls;
  {
    const controls = el("fieldset", {}, el("legend", {}, tr("polarSphereColor")));
    for (const value of ["P", "Q", "U"]) {
      const input = el("input", { type: "radio", name: "polarColor", value });
      input.checked = value === polarColor;
      input.onchange = () => {
        polarColor = value;
        sync({ polarColor });
        draw();
      };
      const label = value === "P" ? [tr("polarMagnitude"), math("|P|")] : ["Stokes", math(value)];
      controls.append(el("label", {}, input, ...label));
    }
    colorControls = el("div", { class: "curve-controls" }, controls);
    skyHost.before(colorControls);
  }
  const sphere = hemisphere(skyHost, "local", lon, cameraLat, {
      waveArrow: true,
      onPick: pick,
      onView: changeCamera,
    }),
    skyLegend = scaleLine(skyHost);
  const curve = figure("selectedHistory", true, "modelMomentHint");
  const scalarBNote = el("p", {}, tr("scalarBHint"));
  curve.after(scalarBNote);
  const vectorNote = el("p", {}, tr("vectorHistory"));
  curve.after(vectorNote);
  const definition = el("section", { class: "multipole-definition" });
  curve.parentElement.before(definition);
  const historyHint = curve.parentElement.lastElementChild;
  let historyRequest = 0;
  async function updateHistory(initial = false) {
    const ticket = ++historyRequest;
    curve.style.visibility = "hidden";
    scalarBNote.hidden = !(mode === "s" && kind === "B");
    vectorNote.hidden = mode !== "v";
    curve.hidden = mode === "v";
    historyHint.hidden = mode === "v";
    if (mode === "v") {
      $("status").hidden = true;
      return;
    }
    try {
      const data = await load("data/sky-" + ik + ".bin");
      if (ticket !== historyRequest) return;
      const index = model.moments.indexOf(mode + kind + l);
      // A scalar Fourier mode has identically zero B polarization. Tensor
      // transfers are tabulated for positive helicity; only B changes sign.
      const nt = model.a.length;
      if (index < 0 && scalarBNote.hidden) throw Error("Missing multipole transfer");
      let values = index < 0 ? new Float32Array(nt) : data.subarray(index * nt, (index + 1) * nt);
      if (kind === "B" && m < 0) values = values.map(v => -v);
      const name = kind + " (ℓ=" + l + ", m=" + m + ")";
      await plot(curve, [{ x: model.a, y: values, name }], "Scale factor a", name + " · TAM amplitude", {
        xlog: true, revision: name + "/" + ik,
      });
      if (ticket === historyRequest) {
        curve.style.visibility = "";
        $("status").hidden = true;
      }
    } catch (error) {
      if (ticket === historyRequest) {
        if (initial) throw error;
        $("status").hidden = false;
        $("status").replaceChildren(tr("fail") + " ", el("a", { href: location.href }, tr("retry")));
        console.error(error);
      }
    }
  }
  const modeLink = link(tr("modeLink"), () => ({
    view: "modes", entry: null,
    q: mode === "t" ? "h" : l === 0 ? "delta_g" : l === 1 ? "v_g" : "shear_g",
  }));
  $("context").append(modeLink);
  let skyKernels;
  function harmonic(n, field) {
    return angularKernel(n, wave, m, [l], field)[0];
  }
  function rebuild() {
    modeLink.hidden = mode === "v";
    colorControls.hidden = kind === "T";
    showDefinition(definition, kind, l, m);
    skyKernels = sphere.tiles.map(({ n }) => harmonic(n, kind));
    draw();
  }
  function draw() {
    const direction = photonDirection(polar, az), phi = phase(wave, x, y, z);
    const values = skyKernels.map(kernel => evaluate(kernel, phi));
    const isPol = kind !== "T";
    const colorField = isPol ? polarColor : "T";
    sphere.draw(values, direction, 1, colorField, isPol, wave.axis);
    skyLegend(1, colorField !== "P");
    const directional = harmonic(direction, kind);
    const pixels = 96, raster = new Float32Array(pixels * pixels);
    for (let j = 0; j < pixels; j++)
      for (let i = 0; i < pixels; i++) {
        const xx = (2 * i) / (pixels - 1) - 1, yy = (2 * j) / (pixels - 1) - 1;
        const spatialPhase = phase(wave, xx, yy, z);
        raster[j * pixels + i] = Math.cos(multipolePhase(l, spatialPhase));
      }
    map.draw(
      (u, v) => sampleGrid(raster, pixels, pixels, u * (pixels - 1), v * (pixels - 1)),
      "x / λ", "y / λ", [[(x + 1) / 2, (y + 1) / 2]], [], v => v, 1,
    );
    mapLegend(1, true);
    const [localT, localQ, localU] = evaluate(directional, phi);
    const measured = isPol
      ? [["Q", num(localQ)], ["U", num(localU)]]
      : [["\\Theta", num(localT)]];
    metrics([
      ["\\ell", l], ["m", m],
      ["k", num(model.k[ik]), "\\mathrm{Mpc}^{-1}"],
      ["\\hat{\\mathbf k}\\cdot\\hat{\\mathbf n}", num(dot(direction, wave.axis))],
      ["\\operatorname{Re}W_\\ell", num(Math.cos(multipolePhase(l, phi)))],
      ...measured, ["x/\\lambda", num(x)], ["y/\\lambda", num(y)], ["z/\\lambda", num(z)],
    ]);
  }
  map.pick((a, b) => position(2 * a - 1, 2 * b - 1));
  rebuild();
  await updateHistory(true);
}

// Hu–White single-mode convention. Tildes retain the complex Fourier phase;
// the physical temperature and the two Stokes components are real individually.
function showDefinition(host, kind, l, m) {
  const tex = String.raw;
  const suffix = "_{" + l + "}^{(" + m + ")}";
  const selected = (kind === "T" ? "\\Theta" : kind) + suffix;
  const basis = math(tex`{}_sG_\ell^m=W_\ell\sqrt{\frac{4\pi}{2\ell+1}}\;{}_sY_\ell^m(\hat{\mathbf n})`);
  const spatial = math(tex`W_\ell(\mathbf x)=(-i)^\ell e^{i\mathbf k\cdot\mathbf x}`);
  const distribution = kind === "T"
    ? math(tex`\widetilde\Theta=\Theta_\ell^{(m)}(k,a)\,{}_0G_\ell^m`)
    : math(tex`\widetilde Q\pm i\widetilde U=(E_\ell^{(m)}(k,a)\pm iB_\ell^{(m)}(k,a))\,{}_{\pm2}G_\ell^m`);
  const projection = kind === "T"
    ? math(tex`\Theta=\operatorname{Re}\widetilde\Theta`)
    : math(tex`Q=\operatorname{Re}\widetilde Q,\quad U=\operatorname{Re}\widetilde U`);
  host.replaceChildren(
    el("h3", {}, tr("modeDefinition")),
    el("p", {}, tr("unitMode"), " ", math(selected + "=1")),
    el("div", { class: "multipole-equations" }, spatial, basis, distribution, projection),
    el("p", {}, tr(kind === "T" ? "temperatureBasis" : "polarizationBasis")),
  );
  if (m === 0 && kind === "T") {
    host.append(math(tex`{}_0G_\ell^0=W_\ell P_\ell(\hat{\mathbf k}\cdot\hat{\mathbf n})`));
  }
  typeset(host);
}
