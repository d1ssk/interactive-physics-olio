import { bandTransfers, sampleBand } from "./band-field.mjs";
import { choices, fromList, load, select, sync } from "./ui.mjs";

const keys = ["delta_g", "v_g", "v_b", "phi", "psi", "shear_g", "pol0_g", "pol2_g"];
export async function coneData(m) {
  const bgKeys = ["tau", "visibility", "exp_m_kappa"];
  const [raw, bgRows] = await Promise.all([
    Promise.all(keys.map((q) => load("data/map-" + m.fields.indexOf(q) + ".bin"))),
    Promise.all(bgKeys.map((q) => load("data/background-" + m.background.indexOf(q) + ".bin"))),
  ]);
  const bg = Object.fromEntries(bgKeys.map((key, i) => [key, bgRows[i]]));
  function realization(seed) {
    const band = sampleBand({
      ...m.cone_band,
      seed,
      tilt: m.params.n_s - 1,
    });
    const fields = Object.fromEntries(
      keys.map((key, i) => [key, bandTransfers(band, m.field_k, raw[i], m.a.length)]),
    );
    return { band, fields };
  }
  return { bg, realization };
}

export function coneSkyControls(redraw) {
  const settings = {};
  for (const [key, values] of [
    ["swMode", ["swPath", "swEmission"]],
    ["skyReference", ["skyRelative", "skyAbsolute"]],
  ]) {
    settings[key] = fromList(key, values, values[0]);
    select(key, key, choices(values), settings[key], (value) => {
      settings[key] = value;
      sync({ [key]: value });
      redraw();
    });
  }
  return settings;
}
