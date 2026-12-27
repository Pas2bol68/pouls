// Petits graphiques SVG sans dépendance.
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

/** Position (0-100 %) of a value on the median → top-10 % scale. */
export function benchPos(v, p50, p90) {
  if (v === null || v === undefined) return null;
  if (p50 <= 0) return v >= p90 ? 80 : 50;
  if (v <= p50) return Math.max(0, (v / p50) * 50);
  if (v <= p90) return 50 + ((v - p50) / Math.max(p90 - p50, 1e-9)) * 30;
  return Math.min(100, 80 + ((v - p90) / Math.max(p90, 1e-9)) * 20);
}

/** Bar median → top 10 % with the game's position. */
export function benchBar(container, { value, p50, p90, format, caption }) {
  const pos = benchPos(value, p50, p90);
  const good = value !== null && value >= p50;
  container.innerHTML = `
    <div class="bench">
      ${caption ? `<div class="bench-caption" style="left:${pos ?? 0}%;transform:translateX(${(pos ?? 0) > 80 ? -100 : (pos ?? 0) < 20 ? 0 : -50}%)">${caption}</div>` : ""}
      <div class="bench-track">
        <div class="bench-seg" style="left:0;width:50%"></div>
        <div class="bench-seg" style="left:50.6%;width:29%"></div>
        <div class="bench-seg" style="left:80.2%;width:19.8%"></div>
        ${pos === null ? "" : `<div class="bench-fill ${good ? "good" : ""}" style="width:${pos}%"></div>
        <div class="bench-dot ${good ? "good" : ""}" style="left:${pos}%"></div>`}
      </div>
      <div class="bench-labels">
        <span style="left:50%">médiane<b>${format(p50)}</b></span>
        <span style="left:80%">top 10 %<b>${format(p90)}</b></span>
      </div>
    </div>`;
}

/**
 * Line chart. points/ghost: [{x, y}], x = day string; band: [{x, lo, hi}];
 * markers: [{x, n, label}]. Null y values break the line.
 */
export function lineChart(container, { points, band = [], ghost = [], markers = [], format, height = 200, yZero = true }) {
  const W = 640, H = height, L = 52, R = 12, T = 14, B = 26;
  container.innerHTML = "";
  const xs = points.map((p) => p.x);
  const idx = new Map(xs.map((x, i) => [x, i]));
  const all = [...points.map((p) => p.y), ...ghost.map((p) => p.y), ...band.flatMap((b) => [b.lo, b.hi])].filter((v) => v !== null && v !== undefined);
  if (!all.length) {
    container.innerHTML = `<div class="empty">Pas encore de données.</div>`;
    return;
  }
  let lo = yZero ? 0 : Math.min(...all);
  let hi = Math.max(...all);
  if (hi === lo) hi = lo + (hi || 1);
  hi += (hi - lo) * 0.08;
  const sx = (i) => L + (xs.length > 1 ? (i / (xs.length - 1)) * (W - L - R) : (W - L - R) / 2);
  const sy = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img" }, container);

  for (let k = 0; k <= 4; k++) {
    const v = lo + ((hi - lo) * k) / 4;
    el("line", { x1: L, x2: W - R, y1: sy(v), y2: sy(v), class: "grid-line" }, svg);
    el("text", { x: L - 8, y: sy(v) + 4, class: "axis", "text-anchor": "end" }, svg).textContent = format(v);
  }
  const ticks = [0, Math.floor((xs.length - 1) / 2), xs.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  for (const i of ticks) {
    const [y, m, d] = xs[i].split("-");
    el("text", { x: sx(i), y: H - 6, class: "axis", "text-anchor": i === 0 ? "start" : i === xs.length - 1 ? "end" : "middle" }, svg).textContent = `${d}/${m}`;
  }

  const bandPts = band.filter((b) => idx.has(b.x) && b.lo !== null && b.hi !== null);
  if (bandPts.length > 1) {
    const top = bandPts.map((b) => `${sx(idx.get(b.x))},${sy(b.hi)}`);
    const bottom = bandPts.slice().reverse().map((b) => `${sx(idx.get(b.x))},${sy(b.lo)}`);
    el("polygon", { points: [...top, ...bottom].join(" "), class: "band" }, svg);
  }

  const path = (pts, cls) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (!idx.has(p.x) || p.y === null || p.y === undefined) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${sx(idx.get(p.x)).toFixed(1)},${sy(p.y).toFixed(1)}`;
      pen = true;
    }
    if (d) el("path", { d, class: cls }, svg);
  };
  path(ghost, "line ghost");
  path(points, "line main");

  for (const m of markers) {
    if (!idx.has(m.x)) continue;
    const x = sx(idx.get(m.x));
    el("line", { x1: x, x2: x, y1: T, y2: H - B, class: "marker-line" }, svg);
    const g = el("g", { class: "marker" }, svg);
    el("circle", { cx: x, cy: T + 8, r: 8 }, g);
    el("text", { x, y: T + 12, "text-anchor": "middle" }, g).textContent = m.n;
    el("title", {}, g).textContent = m.label;
  }

  const last = [...points].reverse().find((p) => p.y !== null && p.y !== undefined);
  for (const p of points) {
    if (p.y === null || p.y === undefined) continue;
    const c = el("circle", { cx: sx(idx.get(p.x)), cy: sy(p.y), r: p === last ? 4 : 2.2, class: p === last ? "dot last" : "dot" }, svg);
    el("title", {}, c).textContent = `${p.x} : ${format(p.y)}`;
  }
}
