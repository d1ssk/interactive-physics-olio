import {
  $,
  animate,
  bounded,
  choices,
  el,
  figure,
  fromList,
  integer,
  heat,
  metrics,
  note,
  num,
  range,
  select,
  sync,
  timeBar,
  tr,
} from "./ui.mjs";
import { coneContrast, scaleLine } from "./charts.mjs";
import { hemisphere } from "./hemisphere.mjs";
import { coneData, coneSkyControls } from "./cone-data.mjs";
import { sphericalCone } from "./sphere-cone-field.mjs";
import { coneTerms, timeBracket } from "./lightcone-field.mjs";
import { recombinationView } from "./recombination.mjs";
import { photonDirection } from "./physics.mjs";

const rad = Math.PI / 180;
const white = [255, 255, 255];
const shellPalette = Array.from({ length: 2049 }, (_, i) => heat(i / 1024 - 1, white));
const shellGradient = "linear-gradient(to right,#285b8b,#fff,#ad462c)";
const captions = ["Intrinsic source per Mpc", "Gravitational source per Mpc", "Baryon Doppler source per Mpc"];

export async function lightcone3d(m) {
  const { bg, realization } = await coneData(m);
  let seed = integer("coneSeed", 1, 0, 2147483647);
  let { band, fields } = realization(seed);
  const rec = m.epochs.find((e) => e.id === "rec").tau,
    reio = m.epochs.find((e) => e.id === "reio").tau;
  const today = bg.tau.at(-1),
    steps = 1600;
  const windows = {
    allTimes: [bg.tau[0], today],
    recWindow: [rec - 115, rec + 190],
    reioWindow: [reio - 1900, reio + 2600],
  };
  let windowKey = fromList("coneWindow", Object.keys(windows), "allTimes");
  let [start, end] = windows[windowKey];
  let time = bounded(
    "eta",
    bounded("shellEta", windowKey === "reioWindow" ? reio : rec, start, end),
    start,
    end,
  );
  let lon = bounded("shellLon", integer("ray", 0, 0, 239) * 1.5, -180, 360);
  if (lon > 180) lon -= 360;
  let lat = bounded("shellLat", 0, -90, 90);
  const terms = ["total", "primarySum", ...coneTerms];
  let term = fromList("effect", terms, "total");
  let gain = Number(fromList("coneGain", ["1", "2", "4", "8"], "2"));

  const step = () => Math.round((steps * (time - start)) / (end - start));
  function setTime(t) {
    time = Math.max(start, Math.min(end, t));
    slider.value = step();
    sync({ eta: +time.toFixed(5) });
    draw();
  }
  const stepToTime = (s) => setTime(start + ((end - start) * s) / steps);
  const settings = coneSkyControls(draw);
  const period = select("conePeriod", "coneWindow", choices(Object.keys(windows)), windowKey, (v) => {
    windowKey = v;
    [start, end] = windows[v];
    sync({ coneWindow: v });
    setTime(v === "allTimes" ? time : v === "recWindow" ? rec : reio);
  });
  const slider = range("conformalTime", "shellTime", 0, steps, 1, step(), stepToTime);
  const play = animate(step, stepToTime, steps, undefined, "playShort");
  const clock = timeBar(slider, play, "\\eta", "Mpc");
  clock.options.append(period.parentElement);
  for (const [key, t] of [
    ["shellRec", rec],
    ["shellReio", reio],
    ["shellToday", today],
  ]) {
    const jump = el("button", { type: "button" }, tr(key));
    jump.onclick = () => {
      if (t < start || t > end) {
        period.value = windowKey = "allTimes";
        [start, end] = windows.allTimes;
        sync({ coneWindow: windowKey });
      }
      setTime(t);
    };
    clock.options.append(jump);
  }
  const lonInput = range("shellLongitude", "shellLon", -180, 180, 0.1, lon, (v) => pick(v, lat));
  const latInput = range("shellLatitude", "shellLat", -90, 90, 0.1, lat, (v) => pick(lon, v));
  select("coneEffect", "effect", choices(terms), term, (v) => {
    term = v;
    sync({ effect: v });
    draw();
  });
  select(
    "colorGain",
    "coneGain",
    [1, 2, 4, 8].map((v) => [v, "×" + v]),
    gain,
    (v) => {
      gain = +v;
      sync({ coneGain: gain });
      draw();
    },
  );
  const reroll = el("button", { type: "button" }, tr("newRealization"));
  $("controls").append(reroll);
  $("figures").classList.add("shell-layout");
  const fieldNames = ["coneTemperature", "conePotential", "shellVelocity"];
  const fieldHosts = fieldNames.map((key, i) =>
    figure(key, false, ["shellTempHint", "shellPsiHint", "shellFlowHint"][i]),
  );
  const skyHost = figure("observerMap", false, "observerMapHint");
  const spatialGlobes = [];
  const pickDirection = (n) =>
    pick(Math.atan2(n[1], n[0]) / rad, Math.asin(Math.max(-1, Math.min(1, n[2]))) / rad);
  let camera = [-38, 15];
  function spatialView(x, y) {
    camera = [x, y];
    spatialGlobes.forEach(s => s.setView(x, y));
  }
  function registerSphere(sphere) {
    spatialGlobes.push(sphere);
    sphere.setView(...camera);
  }
  function globe(host, label) {
    const sphere = hemisphere(host, label, -38, 15, {
      count: 65,
      onView: spatialView,
      onPick: pickDirection,
    });
    registerSphere(sphere);
    return sphere;
  }
  const fieldGlobes = fieldHosts.map((host, i) => globe(host, fieldNames[i]));
  const sky = hemisphere(skyHost, "observerMap", -38, 15, {
    count: 65,
    onView: (x, y) => sky.setView(x, y),
    onPick: pickDirection,
  });
  const directions = sky.tiles.map((tile) => tile.n);
  let model = sphericalCone(band, fields, bg, directions),
    cached,
    cacheKey;
  let refreshRecombination;
  reroll.onclick = () => {
    seed = (seed + 1) % 2147483648;
    ({ band, fields } = realization(seed));
    model = sphericalCone(band, fields, bg, directions);
    refreshRecombination?.();
    sync({ coneSeed: seed });
    draw();
  };
  const fieldLegends = fieldHosts.map((host) => scaleLine(host));
  const skyScale = scaleLine(skyHost);
  const stickKey = note("");
  skyHost.append(stickKey);
  $("context").prepend(note(tr("rayGravityHint")), note(tr("shellScope")));
  function pick(x, y) {
    lon = +x.toFixed(1);
    lat = +y.toFixed(1);
    lonInput.value = lon;
    latInput.value = lat;
    sync({ shellLon: lon, shellLat: lat, ray: Math.round(((lon + 360) % 360) / 1.5) % 240 });
    draw();
  }
  function draw() {
    const n = photonDirection(90 - lat, lon);
    const key = [seed, term, time, settings.swMode, settings.skyReference].join("/");
    if (cacheKey !== key) {
      cached = model.sample(time, term, settings.swMode, settings.skyReference);
      cacheKey = key;
    }
    const radius = today - time;
    const limit = model.rateLimit / gain;
    fieldGlobes.forEach((sphere, i) => {
      const showPotential = i === 1 && settings.swMode === "swPath";
      const scale = showPotential ? model.potentialLimit / gain : limit;
      const values = cached.parts.map((row, j) => [
        showPotential ? cached.potential[j] / (scale || 1) : coneContrast(row[i] / (scale || 1)), 0, 0,
      ]);
      sphere.draw(values, n, 1, "T", false, null, {
        caption: showPotential ? "Gravitational potential" : captions[i], palette: shellPalette,
        pointColor: showPotential && radius === 0 ? "rgb(" + heat(values[0][0], white).join(",") + ")" : undefined,
        radiusFraction: radius / today,
      });
      fieldLegends[i](scale, true, shellGradient);
    });
    const tScale = cached.limits.temperature / gain,
      pScale = cached.limits.polarization / gain;
    sky.draw(cached.sky, n, tScale || 1, "T", true, null, {
      stickScale: pScale || 1,
      caption: "Observer-bound temperature and polarization",
    });
    skyScale(tScale);
    stickKey.textContent = tr("stickLimit") + " " + num(pScale);
    const { lo, hi, f } = timeBracket(bg.tau, time);
    const visibility = bg.visibility[lo] + f * (bg.visibility[hi] - bg.visibility[lo]);
    clock.update(time);
    metrics([
      ["\\eta", num(time), "\\mathrm{Mpc}"],
      ["\\chi", num(radius), "\\mathrm{Mpc}"],
      ["(\\lambda,b)", lon + "°, " + lat + "°"],
      ["\\langle\\Theta\\rangle_{\\Omega}", num(cached.mean)],
      ["g(\\eta)", num(visibility), "\\mathrm{Mpc}^{-1}"],
    ]);
  }
  draw();
  refreshRecombination = await recombinationView(rec, {
    bg, bandLimits: m.cone_band, sqrtAs: Math.sqrt(Math.exp(m.params.ln_A_s_1e10) * 1e-10),
    realization: () => ({ band, fields }), spatialView, registerSphere,
  });
}
