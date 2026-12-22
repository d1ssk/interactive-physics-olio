import { $, bindPlot, bounded, choices, el, figure, fromList, integer, link, load, math,
  metrics, nearest, note, num, params, plot, range, select, sync, tr } from "./ui.mjs";
import { initial } from "./views.mjs";

export async function cmb(m) {
  const { scalar, tensor, lensing } = await load("data/spectra.json");
  const st = initial(m);
  let sector = fromList("sector", ["scalar", "tensor", "lensed"], "scalar");
  const powers = { scalar: scalar.D, tensor: tensor.D_r1, lensed: lensing.lensed };
  let spec = fromList("spec", Object.keys(powers[sector]), "tt");
  let ell = integer("L", 220, 2, 2200), r = bounded("r", 0.1, 0.001, 1);
  let channel = params.get("transfer") || "match";
  let showTerms = params.get("contributions") === "1" || channel === "terms";
  if (channel === "terms") channel = "T";
  async function projection(family) {
    if (family === "tensor") {
      const [grid, values] = await Promise.all([load("data/tensor-grid.json"), load("data/tensor-transfer.bin")]);
      return { orders: grid.ell, k: grid.k, keys: grid.components, values };
    }
    return {
      orders: scalar.sel_ell, k: scalar.k_fine, keys: scalar.proj_comps,
      values: await load("data/scalar-transfer.bin"),
    };
  }
  let table = await projection(sector);
  function equation(primordial, channels) {
    return el("div", { class: "cmb-equations cmb-spectrum-equation" },
      math("C_\\ell^{XY}=4\\pi\\!\\int\\mathrm d\\ln k\\," + primordial + "(k)\\,\\Delta_\\ell^X(k)\\Delta_\\ell^Y(k)"),
      math("X,Y\\in\\{" + channels + "\\}"),
      math("\\mathcal D_\\ell^{XY}=T_0^2\\,\\frac{\\ell(\\ell+1)}{2\\pi}\\,C_\\ell^{XY}"));
  }
  const scalarEquation = equation("\\mathcal P_{\\mathcal R}", "T,E"),
    tensorEquation = equation("\\mathcal P_t", "T,E,B");
  $("view-intro").after(scalarEquation, tensorEquation, note(tr("cmbEquationGuide")));
  const specLabel = (s) => s.replace("tt_", "TT · ").replace("ee_", "EE · ").toUpperCase();
  function options(input, items, value) {
    input.replaceChildren(...items.map(([key, label]) => el("option", { value: key }, label)));
    input.value = value;
  }
  const sectorInput = select("sector", "sector", choices(["scalar", "tensor", "lensed"]), sector, async (v) => {
    try {
      const next = await projection(v);
      if (sectorInput.value !== v) return;
      table = next;
      sector = v;
      configure();
      sync({ sector, spec, L: ell, transfer: channel, contributions: Number(showTerms) });
      $("status").hidden = true;
      draw();
    } catch (error) {
      if (sectorInput.value !== v) return;
      sectorInput.value = sector;
      $("status").textContent = tr("fail");
      $("status").hidden = false;
      console.error(error);
    }
  });
  const specInput = select("spec", "spec", [], spec, (v) => {
    spec = v;
    sync({ spec });
    draw();
  });
  const ratio = range("r", "r", 0.001, 1, 0.001, r, (v) => {
    r = v;
    sync({ r });
    draw();
  });
  function showOrder(index) {
    ell = table.orders[index];
    orderInput.value = index;
    orderInput.setAttribute("aria-valuetext", String(ell));
    orderOutput.value = ell;
  }
  function setOrder(index) {
    showOrder(index);
    sync({ L: ell });
    draw();
  }
  const orderInput = range("order", "L", 0, table.orders.length - 1, 1, nearest(table.orders, ell), setOrder);
  const orderOutput = el("output", { for: "L" });
  const orderControl = el("div", { class: "cmb-order" });
  orderInput.parentElement.after(orderControl);
  orderControl.append(orderInput.parentElement, orderOutput);
  const power = figure("spectrum", true, "compareHint");
  const lens = figure("pp", true);
  const transfer = figure("projTransfer", true);
  const channelInput = select("transferChannel", "transfer", [], channel, (v) => {
    channel = v;
    sync({ transfer: v, contributions: Number(showTerms) });
    draw();
  });
  const formulas = el("div", { class: "cmb-transfer-equations" });
  const termsInput = el("input", { id: "contributions", type: "checkbox" });
  termsInput.checked = showTerms;
  termsInput.onchange = () => {
    showTerms = termsInput.checked;
    sync({ transfer: channel, contributions: Number(showTerms) });
    draw();
  };
  transfer.before(el("div", { class: "cmb-transfer-controls" }, channelInput.parentElement,
    el("label", { class: "cmb-contributions" }, termsInput, tr("showContributions"))), formulas);
  const epochNote = note(tr("contributionEpochs"));
  const iswNote = el("span", {}, " ", tr("iswEpochs"));
  epochNote.append(iswNote);
  const explanation = note("");
  transfer.after(epochNote, explanation);
  function equations(...rows) {
    const group = el("div", { class: "cmb-equation-group" },
      ...rows.map((row) => el("div", { class: "cmb-equations" }, ...row.map(math))));
    formulas.append(group);
    return group;
  }
  equations(["x=k(\\tau_0-\\tau)", "g(\\tau)=\\partial_\\tau e^{-\\kappa(\\tau)}"]);
  const scalarLOS = {
    T: equations(
      ["\\Delta_\\ell^T(k)=\\int_0^{\\tau_0}\\!\\mathrm d\\tau\\,S_\\ell^T(k,\\tau)"],
      ["S_\\ell^T=(S_{\\rm SW}+S_{\\rm ISW})j_\\ell(x)\\allowbreak+S_v j_\\ell'(x)\\allowbreak+S_q[j_\\ell(x)+3j_\\ell''(x)]"],
      ["S_{\\rm SW}=g(\\delta_\\gamma/4+\\psi)", "S_{\\rm ISW}=e^{-\\kappa}\\partial_\\tau(\\phi+\\psi)"],
      ["S_v=g\\theta_b/k", "S_q=g\\Pi/16"]),
    E: equations(
      ["\\Delta_\\ell^E(k)=\\sqrt{\\frac{(\\ell+2)!}{(\\ell-2)!}}\\,\\allowbreak\\int_0^{\\tau_0}\\!\\mathrm d\\tau\\,S_E\\frac{j_\\ell(x)}{x^2}"],
      ["S_E=3g\\Pi/16"]),
  };
  const scalarScattering = equations(["\\Pi=2\\sigma_\\gamma+G_0+G_2"]);
  const tensorLOS = {
    T: equations(
      ["\\Delta_\\ell^T(k)=\\int_0^{\\tau_0}\\!\\mathrm d\\tau\\,S_T^{(t)} K_\\ell^T",
       "K_\\ell^T=\\sqrt{\\frac{3(\\ell+2)!}{8(\\ell-2)!}}\\frac{j_\\ell(x)}{x^2}"],
      ["S_T^{(t)}=-e^{-\\kappa}\\partial_\\tau h+gP"]),
    E: equations(
      ["\\Delta_\\ell^E(k)=\\int_0^{\\tau_0}\\!\\mathrm d\\tau\\,S_P^{(t)} K_\\ell^E",
       "K_\\ell^E=\\tfrac14\\big(-j_\\ell+j_\\ell''+2j_\\ell/x^2+4j_\\ell'/x\\big)"]),
    B: equations(
      ["\\Delta_\\ell^B(k)=\\int_0^{\\tau_0}\\!\\mathrm d\\tau\\,S_P^{(t)} K_\\ell^B",
       "K_\\ell^B=\\tfrac12\\big(j_\\ell'+2j_\\ell/x\\big)"]),
  };
  const tensorPol = equations(["S_P^{(t)}=\\sqrt{6}\\,gP"]);
  const tensorScattering = equations([
    "-\\sqrt{6}\\,P=\\frac{F_0}{10}+\\frac{F_2}{7}+\\frac{3F_4}{70}\\allowbreak-\\frac{3G_0}{5}+\\frac{6G_2}{7}-\\frac{3G_4}{70}",
  ]);
  const components = {
    total: ["sw", "dop", "quad", "isw_early", "isw_late", "reio"],
    T: ["metric", "scattering"], E: ["E_rec", "E_reio"], B: ["B_rec", "B_reio"],
  };
  const transferNames = {
    total: "Temperature", T: "Temperature", E: "E polarization", B: "B polarization",
    sw: "SW (recomb.)", dop: "Doppler (recomb.)", quad: "Quadrupole (recomb.)",
    isw_early: "Early ISW", isw_late: "Late ISW", reio: "Late scattering",
    metric: "Metric redshift", scattering: "Scattering",
    E_rec: "E (recomb.)", E_reio: "E (late scattering)",
    B_rec: "B (recomb.)", B_reio: "B (late scattering)",
  };
  function configure() {
    const isTensor = sector === "tensor";
    const keys = Object.keys(powers[sector]);
    if (!keys.includes(spec)) spec = "tt";
    options(specInput, keys.map((k) => [k, specLabel(k)]), spec);
    orderInput.max = table.orders.length - 1;
    showOrder(nearest(table.orders, ell));
    const channels = ["match", "T", "E", ...(isTensor ? ["B"] : []), "combined"];
    if (!channels.includes(channel)) channel = "match";
    const labels = { match: "matchSpectrum", T: "temp", E: "E", B: "B", combined: "compareTransfers" };
    options(channelInput, channels.map((v) => [v, tr(labels[v])]), channel);
    ratio.parentElement.hidden = !isTensor;
    lens.parentElement.hidden = sector !== "lensed";
    scalarEquation.hidden = isTensor;
    tensorEquation.hidden = !isTensor;
    explanation.textContent = tr(isTensor ? "tensorTransferHint" : sector === "lensed" ? "lensedTransferHint" : "scalarTransferHint");
  }
  function draw() {
    const isTensor = sector === "tensor", isLensed = sector === "lensed";
    const xx = isTensor ? tensor.ell : isLensed ? lensing.ell : scalar.ell;
    const scale = isTensor ? r : 1;
    const ref = isTensor ? tensor.D_class_r1 : isLensed ? lensing.lensed_class : scalar.D_class;
    const line = (values, name, dash) => ({ x: xx, y: values.map((v) => v * scale), name, dash });
    const lines = [line(powers[sector][spec], (isLensed ? "Lensed " : "LOS ") + specLabel(spec))];
    if (ref[spec]) lines.push(line(ref[spec], "CLASS", "dot"));
    if (isTensor) lines.push(line(tensor.D_camb_r1[spec], "CAMB", "dash"));
    plot(power, lines, "Multipole ℓ", "Dℓ [μK²]", { xlog: true, marker: ell, revision: sector + spec })
      .then(() => bindPlot(power, (p) => setOrder(nearest(table.orders, p.x))));
    const temperature = isTensor ? "T" : "total";
    const totals = isTensor ? ["T", "E", "B"] : ["total", "E"];
    const matching = spec === "te" ? [temperature, "E"]
      : spec.startsWith("ee") || (isLensed && spec === "bb") ? ["E"]
      : spec === "bb" ? ["B"] : [temperature];
    const keys = channel === "match" ? matching : channel === "combined" ? totals
      : [channel === "T" ? temperature : channel];
    for (const [kind, equations] of Object.entries(scalarLOS))
      equations.hidden = isTensor || !keys.includes(kind === "T" ? "total" : kind);
    for (const [kind, equations] of Object.entries(tensorLOS))
      equations.hidden = !isTensor || !keys.includes(kind);
    scalarScattering.hidden = isTensor;
    tensorScattering.hidden = !isTensor;
    tensorPol.hidden = tensorLOS.E.hidden && tensorLOS.B.hidden;
    const nk = table.k.length, l = table.orders.indexOf(ell);
    epochNote.hidden = !showTerms || (isTensor && !keys.some((key) => key !== "T"));
    iswNote.hidden = !keys.includes("total");
    const curves = showTerms ? keys.flatMap((key) => [key, ...components[key]]) : keys;
    plot(transfer, curves.map((key) => {
      const offset = (l * table.keys.length + table.keys.indexOf(key)) * nk;
      const total = keys.includes(key);
      return { x: table.k, y: table.values.subarray(offset, offset + nk), name: transferNames[key],
        width: showTerms && total ? 3 : 1.9, dash: showTerms && !total ? "dash" : "solid" };
    }), "k [Mpc⁻¹]", keys.length === 1 ? transferNames[keys[0]] + " transfer" : "Projection transfer",
    { xlog: true, marker: m.k[st.ik], revision: [sector, channel, showTerms, spec, ell].join("/") })
      .then(() => bindPlot(transfer, (p) => {
        st.ik = nearest(m.k, p.x);
        sync({ ik: st.ik });
        draw();
      }));
    if (isLensed)
      plot(lens, [
        { x: lensing.pp_ell, y: lensing.pp, name: "LOS + Limber" },
        { x: lensing.pp_ell, y: lensing.pp_class, name: "CLASS", dash: "dot" },
      ], "Multipole L", "[L(L+1)]² Cᴸ / (2π)", { xlog: true, ylog: true });
    metrics([["\\ell", ell], ["k", num(m.k[st.ik]), "\\mathrm{Mpc}^{-1}"]]);
  }
  configure();
  draw();
  $("context").append(link(tr("modeLink"), () => ({ view: "modes", entry: null, q: sector === "tensor" ? "h" : "Theta0psi" })));
}
