import { slicePoint } from "./band-field.mjs";
import { dot } from "./physics.mjs";
import { bindPlot } from "./ui.mjs";
import { sampleGrid } from "./charts.mjs";

// The reference cube and the draggable camera stay fixed in world coordinates.
export function drawBox(
  host,
  { basis, half, offset, u, v, values, size, colors, normalize, selectPoint, selectDepth },
) {
  const grid = (f, n) => Array.from({ length: n }, (_, i) => f((2 * i) / (n - 1) - 1));
  const count = Math.min(size, 129);
  const rows = grid((b) => grid((a) => slicePoint(basis, a * half, b * half, offset), count), count);
  const coord = (j) => rows.map((row) => row.map((p) => p[j]));
  const field = grid(
    (b) =>
      grid(
        (a) => sampleGrid(values, size, size, ((a + 1) * (size - 1)) / 2, ((b + 1) * (size - 1)) / 2),
        count,
      ),
    count,
  );
  const trace = (points, name, line) => ({
    type: "scatter3d",
    mode: "lines",
    name,
    line,
    x: points.map((p) => p?.[0]),
    y: points.map((p) => p?.[1]),
    z: points.map((p) => p?.[2]),
  });
  const edges = [];
  for (let axis = 0; axis < 3; axis++)
    for (const a of [-half, half])
      for (const b of [-half, half]) {
        for (const c of [-half, half]) {
          const p = [0, 0, 0];
          p[axis] = c;
          p[(axis + 1) % 3] = a;
          p[(axis + 2) % 3] = b;
          edges.push(p);
        }
        edges.push(null);
      }
  const pos = slicePoint(basis, u, v, offset);
  const data = [
    {
      type: "surface",
      x: coord(0),
      y: coord(1),
      z: coord(2),
      surfacecolor: field.map((row) => row.map(normalize)),
      customdata: field,
      cmin: -1,
      cmax: 1,
      colorscale: colors.stops3d,
      showscale: false,
      hovertemplate: "x=%{x:.3g}, y=%{y:.3g}, z=%{z:.3g} Mpc<br>%{customdata:.4g}<extra></extra>",
    },
    { ...trace(edges, "Box", { color: "#7b756d", width: 2 }), hoverinfo: "skip" },
    {
      ...trace(
        grid((t) => basis.n.map((n) => n * t * half), 101),
        "Slice offset",
        { color: "#43494c", width: 6 },
      ),
      hovertemplate: "x=%{x:.3g}, y=%{y:.3g}, z=%{z:.3g} Mpc<extra>Slice offset</extra>",
    },
    {
      type: "scatter3d",
      mode: "markers",
      x: [pos[0]],
      y: [pos[1]],
      z: [pos[2]],
      marker: { size: 4, color: "#282828" },
      hoverinfo: "skip",
    },
  ];
  const radius = half * Math.sqrt(3);
  const axis = (name) => ({
    range: [-radius, radius],
    tickvals: [-half, 0, half],
    tickfont: { size: 10 },
    title: { text: name + " [Mpc]", font: { size: 11 } },
  });
  return Plotly.react(
    host,
    data,
    {
      margin: { l: 4, r: 4, t: 1, b: 14 },
      showlegend: false,
      uirevision: "slice-box",
      paper_bgcolor: "rgba(0,0,0,0)",
      scene: {
        dragmode: "turntable",
        aspectmode: "cube",
        camera: { eye: { x: 1.45, y: 1.45, z: 1.45 } },
        xaxis: axis("x"),
        yaxis: axis("y"),
        zaxis: axis("z"),
      },
    },
    { responsive: true, scrollZoom: true, displaylogo: false },
  ).then(() =>
    bindPlot(host, (p) => {
      const point = [p.x, p.y, p.z];
      // Finish WebGL picking before updating the scene that supplied the pick.
      const trace = p.curveNumber;
      requestAnimationFrame(() => {
        if (trace === 2) selectDepth(dot(point, basis.n) / half);
        if (trace === 0) selectPoint(dot(point, basis.u) / half, dot(point, basis.v) / half);
      });
    }),
  );
}
