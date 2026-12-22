import { $, el, ja, link, load, math, note, params, syncLocale, tr, typeset } from "./ui.mjs";
import { background, modes, evolution } from "./views.mjs";
import { cmb } from "./cmb.mjs";
import { lightcone3d } from "./lightcone3d.mjs";
import { lightcone } from "./lightcone.mjs";
import { space } from "./space.mjs";
import { photonSky } from "./photon-sky.mjs";
import { geometry } from "./scattering.mjs";

const lang = ja ? 1 : 0;
let groups, entries, notes, equations;
function entryRoute(id) {
  const entry = entries[id],
    view = entry[3],
    preset = entry[4];
  const route = { entry: id, view, note: null };
  if (view === "sky") {
    route.mode = preset[0];
    route.field = preset[1];
    route.order = preset.slice(2);
    route.part = "one";
    route.skyPage = ["fourier", "streaming", "hierarchy"].includes(id) ? "freeFlight" : "angularDefinition";
  } else if (view === "geometry") {
    Object.assign(route, { monopole: 0, tempQuad: 1, eQuad: 0 });
  } else if (view === "cmb") {
    route.sector = preset.startsWith("lensed_") ? "lensed" : "scalar";
    route.spec = preset.replace("lensed_", "");
    if (id === "sky-quadrupole") route.L = 2;
  } else {
    route.q = preset;
    if (id === "bao") route.setup = "gauss";
  }
  return route;
}
function entryLink(id) {
  return link(entries[id][lang], entryRoute(id));
}
function referenceLinks(host) {
  const sources = [
    ["Ma & Bertschinger (1995)", "https://arxiv.org/abs/astro-ph/9506072"],
    ["Hu & White (1997)", "https://arxiv.org/abs/astro-ph/9702170"],
    ["CLASS", "https://class-code.net/"],
    ["CAMB", "https://camb.info/"],
  ];
  host.append(el("p", { class: "related" }, ...sources.map(([name, href]) => el("a", { href }, name))));
}
function annotated(id) {
  const section = el("section", { class: "equation" }),
    line = el("div", { class: "equation-terms" });
  const detail = el("div", { class: "term-detail", "aria-live": "polite" });
  section.append(el("h4", {}, tr("equationTerms")), line, detail);
  for (const [tex, target] of equations[id]) {
    if (!target) {
      line.append(math(tex));
      continue;
    }
    const entry = entries[target],
      btn = el("button", { type: "button", title: entry[lang], "aria-label": entry[lang] }, math(tex));
    btn.onclick = () => {
      for (const b of line.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn));
      detail.replaceChildren(
        el("strong", {}, entry[lang]),
        note(entry[8 + lang]),
        link(tr("openEntry"), entryRoute(target)),
      );
    };
    line.append(btn);
  }
  return section;
}
function derivation(id) {
  const [title, ...steps] = notes[id];
  const box = el("div", { class: "steps" }, el("h3", {}, title[lang]));
  for (const [tex, en, jp] of steps)
    box.append(note(ja ? jp : en), el("div", { class: "display-equation" }, math(tex)));
  if (equations[id]) box.append(annotated(id));
  const related = Object.entries(entries).filter(([, entry]) => entry[5] === id);
  box.append(el("p", { class: "related" }, ...related.map(([key]) => entryLink(key))));
  box.id = "derivation-" + id;
  return box;
}
function entryPanel(id) {
  const e = entries[id],
    host = $("entry");
  host.hidden = false;
  const d = el(
    "details",
    {},
    el("summary", {}, tr("derivations") + " · " + notes[e[5]][0][lang]),
    derivation(e[5]),
    link(tr("permalink"), { view: "derivations", entry: null, note: e[5] }),
  );
  d.addEventListener("toggle", () => {
    if (d.open) typeset(d);
  });
  host.append(
    el("h2", {}, e[lang]),
    math(e[2]),
    el("p", { class: "definition" }, e[8 + lang]),
    el("div", { class: "related" }, tr("related"), ...e[6].map(entryLink)),
    d,
  );
  document.title = e[lang] + " — " + tr("title");
}
const normalize = (value) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\\_{}\s-]/g, "");
function dictionary() {
  const host = $("index");
  host.hidden = false;
  const input = el("input", { type: "search", placeholder: tr("placeholder") });
  const grid = el("div", { class: "index-grid" }),
    blank = note(tr("empty"));
  blank.hidden = true;
  host.append(note(tr("indexIntro")), el("label", { class: "search" }, tr("search"), input), grid, blank);
  const rows = [];
  Object.values(groups).forEach((group, i) => {
    const ul = el("ul", { class: "terms" }),
      box = el("section", { class: "group" }, el("h3", {}, tr("groups")[i]), ul);
    grid.append(box);
    for (const [id, e] of Object.entries(group)) {
      const a = entryLink(id);
      a.append(math(e[2]));
      const li = el("li", {}, a);
      ul.append(li);
      rows.push({ li, box, text: normalize([id, ...e.slice(0, 3), e[7]].join(" ")) });
    }
  });
  function filter() {
    const words = input.value.split(/\s+/).map(normalize);
    for (const row of rows) row.li.hidden = !words.every((word) => row.text.includes(word));
    for (const box of grid.children) box.hidden = !box.querySelector("li:not([hidden])");
    blank.hidden = rows.some((row) => !row.li.hidden);
  }
  input.oninput = filter;
}
function modelPanel(m, host) {
  const d = el("details", {}, el("summary", {}, tr("model")), note(tr("scope")));
  d.append(
    math(
      "h=" +
        m.params.h +
        ",\\quad \\omega_b=" +
        m.params.omega_b +
        ",\\quad \\omega_c=" +
        m.params.omega_cdm +
        ",\\quad N_{\\rm eff}=" +
        m.params.N_ur +
        ",\\quad n_s=" +
        m.params.n_s,
    ),
  );
  d.append(note(tr("checks")));
  const table = el(
    "table",
    {},
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        ...["k\\;(\\mathrm{Mpc}^{-1})", "\\Delta_c", "\\psi", "\\phi"].map((s) => el("th", {}, math(s))),
      ),
    ),
  );
  const body = el("tbody");
  for (const row of m.camb.rows)
    body.append(
      el("tr", {}, ...["k", "Delta_c", "psi", "phi"].map((v) => el("td", {}, row[v].toPrecision(3)))),
    );
  table.append(body);
  d.append(el("div", { class: "scroll" }, table), el("p", {}, m.code + " · CAMB " + m.camb.camb));
  referenceLinks(d);
  host.append(d);
  d.addEventListener("toggle", () => {
    if (d.open) typeset(d);
  });
}
async function main() {
  document.documentElement.lang = ja ? "ja" : "en";
  document.querySelector("h1").textContent = tr("title");
  syncLocale();
  const nav = $("navigation");
  nav.setAttribute("aria-label", tr("title"));
  let m;
  [groups, notes, equations, m] = await Promise.all(
    ["catalogue.json", "derivations.json", "equations.json", "data/model.json"].map(load),
  );
  entries = Object.assign({}, ...Object.values(groups));
  const id = params.get("entry");
  if (Object.hasOwn(entries, id)) {
    const preset = entryRoute(id);
    for (const [key, value] of Object.entries(preset))
      if (value != null && !params.has(key)) params.set(key, value);
  }
  const views = [
    "index",
    "background",
    "evolution",
    "modes",
    "space",
    "sky",
    "geometry",
    "lightcone",
    "lightcone3d",
    "cmb",
    "derivations",
  ];
  const candidate = params.get("view") || (Object.hasOwn(entries, id) ? entries[id][3] : "index");
  const view = views.includes(candidate) ? candidate : "index";
  for (const key of views) {
    const route = { view: key, entry: null, note: null };
    if (key === "space" && view !== "space")
      Object.assign(route, { setup: null, kmin: null, kmax: null, it: null });
    if (view === "lightcone" && key === "lightcone3d")
      Object.assign(route, { shellLon: null, shellLat: null, shellEta: null });
    const a = link(tr(key), route);
    if (key === view) a.setAttribute("aria-current", "page");
    nav.append(a);
  }
  if (Object.hasOwn(entries, id) && view !== "index" && view !== "derivations") entryPanel(id);
  if (view === "index") {
    dictionary();
    modelPanel(m, $("index"));
  } else if (view === "derivations") {
    const host = $("notes");
    host.hidden = false;
    host.append(el("h2", {}, tr(view)), note(tr("notesIntro")));
    host.append(
      el(
        "div",
        { class: "note-list" },
        ...Object.entries(notes).map(([id, v]) => link(v[0][lang], { note: id })),
      ),
    );
    const selected = params.get("note");
    if (Object.hasOwn(notes, selected)) host.append(derivation(selected));
    modelPanel(m, host);
  } else {
    $("workspace").hidden = false;
    $("view-title").textContent = tr(view);
    if (view === "geometry" && !Object.hasOwn(entries, id)) document.title = tr(view) + " — " + tr("title");
    if (view !== "sky") $("view-intro").textContent = tr(view + "Intro");
    const handlers = {
      evolution,
      modes,
      space,
      sky: photonSky,
      geometry,
      cmb,
      lightcone,
      lightcone3d,
      background,
    };
    await handlers[view](m, view);
    const context = $("context");
    if (view !== "evolution" && view !== "lightcone" && view !== "lightcone3d")
      context.append(
        el(
          "p",
          { class: "related" },
          tr("related"),
          ...Object.entries(entries)
            .filter(([, e]) => e[3] === view)
            .map(([id]) => entryLink(id)),
        ),
      );
    if (view !== "geometry") modelPanel(m, context);
  }
  await typeset(document.querySelector("main"));
  $("status").hidden = true;
}
$("status").textContent = tr("loading");
main().catch((e) => {
  console.error(e);
  $("status").hidden = false;
  $("status").replaceChildren(tr("fail") + " ", el("a", { href: location.href }, tr("retry")));
});
