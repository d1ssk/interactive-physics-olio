import { labels } from "./strings.mjs";
export const params = new URLSearchParams(location.search);
export const ja = location.pathname.split("/").includes("ja") || params.get("lang") === "ja";
export const tr = (key) => labels[key][ja ? 1 : 0];
export const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) if (val != null) node.setAttribute(key, val);
  node.append(...children);
  return node;
};
export const $ = (id) => document.getElementById(id);
export function showLoadError() {
  const status = $("status");
  status.replaceChildren(tr("fail") + " ", el("a", { href: location.href }, tr("retry")));
  status.hidden = false;
}
export function math(tex) {
  const chunks = tex
    .replace(/,\\q?quad\s*/g, ",\\allowbreak")
    .split("\\allowbreak")
    .flatMap((part) => (part.length > 40 ? part.split(/(?<=[^=])(?==)/) : [part]));
  return el(
    "span",
    { class: "formula" },
    ...chunks.map((part) => el("span", {}, "\\(" + (/^[=+-]/.test(part) ? "{}" : "") + part + "\\)")),
  );
}
export const nearest = (arr, x) =>
  arr.reduce((best, y, i) => (Math.abs(y - x) < Math.abs(arr[best] - x) ? i : best), 0);
export const bounded = (key, def, min, max) => {
  const str = params.get(key),
    v = Number(str);
  return str !== null && str.trim() && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
};
export const integer = (key, def, min, max) => Math.round(bounded(key, def, min, max));
export const fromList = (key, values, def) => (values.includes(params.get(key)) ? params.get(key) : def);
const routes = new WeakMap();
export function link(text, values) {
  const a = el("a", {}, text);
  a.dataset.route = "";
  routes.set(a, values);
  refreshLink(a);
  return a;
}
function refreshLink(a) {
  const url = new URL(location.href);
  const route = routes.get(a);
  for (const [key, value] of Object.entries(typeof route === "function" ? route() : route)) {
    if (value == null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  a.href = url;
}
export function sync(values) {
  for (const [k, v] of Object.entries(values)) params.set(k, String(v));
  const current = new URL(location.href);
  current.search = params;
  history.replaceState(null, "", current);
  for (const a of document.querySelectorAll("[data-route]")) refreshLink(a);
  syncLocale();
}
export function syncLocale() {
  const url = new URL(location.href);
  const slash = url.pathname.lastIndexOf("/cosmology/");
  if (slash !== -1) {
    const prefix = url.pathname.slice(0, slash).replace(/\/ja$/, "");
    url.pathname = prefix + (ja ? "" : "/ja") + url.pathname.slice(slash);
    $("brand-home").href = prefix + (ja ? "/ja/" : "/");
    url.searchParams.delete("lang");
  } else url.searchParams.set("lang", ja ? "en" : "ja");
  const a = $("locale-link");
  a.href = url;
  a.textContent = ja ? "English" : "日本語";
  a.hreflang = ja ? "en" : "ja";
}
let queue = Promise.resolve();
export function typeset(target) {
  const run = async () => {
    await window.MathJax.startup.promise;
    window.MathJax.typesetClear([target]);
    await window.MathJax.typesetPromise([target]);
  };
  queue = queue.then(run, run);
  return queue;
}
const cache = new Map();
const manifest = document.getElementById("figure-data-manifest");
const chunks = JSON.parse(manifest.textContent);
export function load(path) {
  const url = path.startsWith("data/") ? manifest.dataset.base + chunks[path.slice(5)] : path;
  if (!cache.has(path))
    cache.set(
      path,
      fetch(url)
        .then((r) => {
          if (!r.ok) throw Error(String(r.status));
          return path.endsWith(".bin") ? r.arrayBuffer().then((a) => new Float32Array(a)) : r.json();
        })
        .catch((e) => {
          cache.delete(path);
          throw e;
        }),
    );
  return cache.get(path);
}
export const num = (v) => (Number.isFinite(v) ? v.toPrecision(4) : "—");
export function note(text) {
  return el("p", {}, text);
}
export function select(label, id, choices, value, onChange, host = $("controls")) {
  const input = el("select", { id });
  for (const [key, text] of choices) input.append(el("option", { value: key }, text));
  input.value = value;
  input.onchange = () => onChange(input.value);
  host.append(el("label", {}, el("span", {}, tr(label)), input));
  return input;
}
export function range(label, id, min, max, step, value, fn, host = $("controls")) {
  const inp = el("input", { type: "range", id, min, max, step, value });
  inp.oninput = () => fn(+inp.value);
  host.append(el("label", {}, el("span", {}, tr(label)), inp));
  return inp;
}
export const choices = (keys) => keys.map((k) => [k, tr(k)]);
export function figure(title, wide = false, hint = null, parent = $("figures")) {
  const heading = parent.tagName === "SECTION" ? "h4" : "h3";
  const div = el("div", { class: "figure" + (wide ? " wide" : "") }, el(heading, {}, tr(title)));
  const host = el("div");
  div.append(host);
  if (hint) div.append(note(tr(hint)));
  parent.append(div);
  return host;
}
function seriesColor(name) {
  const kind = [
    ["Photon", "photon"],
    ["Baryon", "baryon"],
    ["CDM", "cdm"],
    ["Neutrino", "neutrino"],
    ["potential", "potential"],
  ].find(([prefix]) => name.includes(prefix));
  return kind
    ? getComputedStyle(document.documentElement)
        .getPropertyValue("--" + kind[1])
        .trim()
    : null;
}
export function plot(host, lines, xTitle, yTitle, opts = {}) {
  host.classList.add("plot");
  const axis = {
    exponentformat: "power",
    showexponent: "all",
    showgrid: true,
    gridcolor: "#dfdcd6",
    zerolinecolor: "#b8b3ac",
    automargin: true,
  };
  const layout = {
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    dragmode: "pan",
    margin: { l: 55, r: 15, t: 12, b: 44 },
    font: { family: "Inter, Arial, sans-serif", size: 13, color: "#3c3b38" },
    xaxis: { ...axis, title: { text: xTitle }, type: opts.xlog ? "log" : "linear" },
    yaxis: { ...axis, title: { text: yTitle }, type: opts.ylog ? "log" : "linear" },
    legend: { orientation: "h", y: 1.14 },
    showlegend: lines.length > 1,
    hovermode: "closest",
    uirevision: opts.revision || yTitle,
    shapes:
      opts.marker != null
        ? [
            {
              type: "line",
              x0: opts.marker,
              x1: opts.marker,
              y0: 0,
              y1: 1,
              yref: "paper",
              line: { color: "#857568", dash: "dot", width: 1.5 },
            },
          ]
        : [],
  };
  const colors = ["#ae512f", "#32695d", "#365f91", "#79558f", "#97801b", "#595758"];
  return Plotly.react(
    host,
    lines.map(({ x, y, name, color, dash, width = 1.9 }, i) => ({
      type: "scatter",
      mode: "lines",
      x,
      y,
      name,
      line: {
        width,
        color: color || seriesColor(name) || colors[i % colors.length],
        dash: dash || "solid",
      },
      hovertemplate: "%{x:.4g}, %{y:.4g}<extra>%{fullData.name}</extra>",
    })),
    layout,
    {
      responsive: true,
      displaylogo: false,
      scrollZoom: true,
      modeBarButtonsToRemove: ["select2d", "lasso2d"],
    },
  );
}
export function bindPlot(host, fn) {
  host.removeAllListeners?.("plotly_click");
  host.on("plotly_click", (e) => {
    if (e.points.length) fn(e.points[0]);
  });
}
export function metrics(items) {
  const host = $("readout"),
    layout = items.map(([name, , unit]) => name + (unit || "")).join("|");
  if (host.dataset.layout !== layout) {
    host.dataset.layout = layout;
    host.replaceChildren(
      ...items.map(([name, , unit]) =>
        el("span", { class: "metric" }, math(name + "="), el("output"), ...(unit ? [math(unit)] : [])),
      ),
    );
    typeset(host);
  }
  const outputs = host.querySelectorAll("output");
  items.forEach(([, value], i) => {
    outputs[i].textContent = value;
  });
}
export function readout(m, ik, it, extra = []) {
  metrics([
    ["k", num(m.k[ik]), "\\mathrm{Mpc}^{-1}"],
    ["a", num(m.a[it])],
    ["z", num(1 / m.a[it] - 1)],
    ...extra,
  ]);
  if ($("ik")) $("ik").setAttribute("aria-valuetext", num(m.k[ik]) + " Mpc⁻¹");
  if ($("it")) $("it").setAttribute("aria-valuetext", "a = " + num(m.a[it]));
}
let panelEvents = new AbortController();
export function clearPanels() {
  panelEvents.abort();
  panelEvents = new AbortController();
  for (const plot of $("figures").querySelectorAll(".js-plotly-plot")) Plotly.purge(plot);
  $("controls").replaceChildren();
  $("time-controls").replaceChildren();
  $("figures").replaceChildren();
}
export function timeBar(slider, play, symbol, unit = "", host = $("time-controls")) {
  const label = slider.parentElement;
  label.htmlFor = slider.id;
  const value = el("output", { for: slider.id, "aria-live": "off" });
  const readout = el("span", { class: "time-value" }, math(symbol + "="), value);
  if (unit) readout.append(math("\\mathrm{" + unit + "}"));
  const options = el("div", { class: "time-options" });
  const transport = el("div", { class: "time-transport" }, play, slider);
  const caption = el("div", { class: "time-caption" }, label, readout);
  const bar = el("div", { class: "time-bar" }, caption, options, transport);
  host.append(bar);
  typeset(readout);
  return {
    options,
    update(number) {
      const text = num(number);
      value.value = text;
      slider.setAttribute("aria-valuetext", unit ? text + " " + unit : tr("redshift") + " " + text);
      const fraction = (slider.valueAsNumber - slider.min) / (slider.max - slider.min);
      slider.style.setProperty("--progress", 100 * fraction + "%");
    },
  };
}
export function animate(get, set, max, speed = () => 1, playLabel = "play", host = $("controls")) {
  const button = el("button", { type: "button" }, tr(playLabel));
  host.append(button);
  let running = false,
    last = 0;
  function stop() {
    running = false;
    delete button.dataset.playing;
    button.textContent = tr(playLabel);
  }
  function tick(t) {
    if (!running || !button.isConnected) return;
    if (!host.inert && t - last >= 85) {
      last = t;
      set(Math.min(max, get() + 4 * speed()));
      if (get() >= max) stop();
    }
    if (running) requestAnimationFrame(tick);
  }
  button.onclick = () => {
    if (running) {
      stop();
      return;
    }
    if (get() >= max) set(0);
    running = true;
    button.dataset.playing = "";
    button.textContent = tr("pause");
    requestAnimationFrame(tick);
  };
  window.addEventListener("pagehide", stop, { once: true, signal: panelEvents.signal });
  return button;
}
export function canvas(host, width, height, label) {
  const element = el("canvas", { role: "img", "aria-label": tr(label) });
  element.style.aspectRatio = width + " / " + height;
  host.append(element);
  let last;
  function paint(render = last) {
    if (!render) return;
    last = render;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pixels = window.devicePixelRatio || 1;
    const w = Math.round(rect.width * pixels),
      h = Math.round(rect.height * pixels);
    if (element.width !== w || element.height !== h) {
      element.width = w;
      element.height = h;
    }
    const g = element.getContext("2d");
    g.setTransform(w / rect.width, 0, 0, h / rect.height, 0, 0);
    return render(g, rect.width, rect.height);
  }
  // A resolution change can occur without changing the CSS box when moving between screens.
  const observer = new ResizeObserver(() => paint());
  observer.observe(element);
  panelEvents.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  window.addEventListener("resize", () => paint(), { signal: panelEvents.signal });
  function point(event) {
    const rect = element.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }
  return { element, paint, point };
}
export function heat(v, mid = [246, 243, 236]) {
  const t = Math.max(-1, Math.min(1, v)),
    end = t < 0 ? [40, 91, 139] : [173, 70, 44];
  return mid.map((x, i) => Math.round(x + (end[i] - x) * Math.abs(t)));
}
export function fieldChoices(names, meta) {
  return names.map((key) => [key, meta[key]?.[ja ? 1 : 0] ?? key]);
}

export function groupControls(label, ids, { collapsible = true } = {}) {
  const items = ids.map((id) => document.getElementById(id)?.closest("label")).filter(Boolean);
  const panel = el(
    collapsible ? "details" : "fieldset",
    { class: "advanced-controls" },
    el(collapsible ? "summary" : "legend", {}, tr(label)),
    el("div", {}, ...items),
  );
  $("controls").append(panel);
}
