// Tableaux de cohortes (et carte de chaleur) avec couleurs, « En calcul » et infobulles.
import { fmtInt, longDay } from "./texts.js";

const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * grid: {columns, rows:[{label,size,cells:[{rate,count,partial}|null]}], average}
 * opts: {mode:'rate'|'count', highlight, format(rate), formatCount(count), unitLabel, heat:boolean}
 */
export function renderGrid(container, grid, opts) {
  const { mode = "rate", highlight, format, formatCount = fmtInt, sizeLabel = "joueurs", heat = false } = opts;
  if (!grid.rows.length) {
    container.innerHTML = `<div class="empty">Pas encore de cohorte : les premières lignes apparaissent le lendemain de l'installation.</div>`;
    return;
  }
  const values = grid.rows.flatMap((r) => r.cells).filter((c) => c && !c.partial && c.rate !== null).map((c) => (mode === "count" ? c.count : c.rate)).filter((v) => v !== null);
  const max = Math.max(...values, 0) || 1;
  const shade = (v) => {
    const t = Math.max(0, Math.min(1, v / max));
    return `background: color-mix(in oklab, var(--cell-hi) ${Math.round(18 + t * 82)}%, var(--cell-lo));color:${t > 0.32 ? "var(--cell-ink-dark)" : "var(--cell-ink)"}`;
  };
  const cellHtml = (c, row, col) => {
    if (!c) return `<td class="cell none">·</td>`;
    const v = mode === "count" ? c.count : c.rate;
    const txt = v === null ? "—" : mode === "count" ? formatCount(v) : format(v);
    const tip = `${isDay(row.label) ? longDay(row.label) : row.label} · ${grid.columns[col]}\n${txt}${row.size ? ` · ${fmtInt(row.size)} ${sizeLabel}` : ""}${c.partial ? "\nEn calcul : journée en cours" : ""}`;
    if (c.partial) return `<td class="cell partial ${col === highlight ? "hl" : ""}" title="${tip}"><span>${txt}</span><small>En calcul</small></td>`;
    return `<td class="cell ${col === highlight ? "hl" : ""}" style="${v === null ? "" : shade(v)}" title="${tip}">${txt}</td>`;
  };
  const avg = grid.average.map((a) => `<td class="cell avg">${a === null ? "—" : mode === "count" ? "—" : format(a)}</td>`).join("");
  container.innerHTML = `
    <div class="grid-scroll"><table class="cohorts ${heat ? "heat" : ""}">
      <thead><tr><th>${heat ? "" : "Première visite"}</th>${grid.columns.map((c, i) => `<th class="${i === highlight ? "hl" : ""}">${c}</th>`).join("")}</tr></thead>
      <tbody>
        ${heat ? "" : `<tr class="avg-row"><th>Moyenne<small>journées terminées</small></th>${avg}</tr>`}
        ${grid.rows.map((r) => `<tr><th>${isDay(r.label) ? longDay(r.label) : r.label}${r.size ? `<small>${fmtInt(r.size)} ${sizeLabel}</small>` : ""}</th>${r.cells.map((c, i) => cellHtml(c, r, i)).join("")}</tr>`).join("")}
      </tbody>
    </table></div>`;
}
