import { benchBar, lineChart } from "./charts.js";
import { renderGrid } from "./grid.js";
import { BADGES, dayLabel, fmt, fmtDelta, fmtInt, GRID_TITLES, longDay, METRICS, ORDER, shortDay } from "./texts.js";

const $ = (id) => document.getElementById(id);
const state = {
  games: [], game: localStorage.getItem("pouls.game"), period: "day", view: "yesterday",
  summary: null, metric: null, detail: null,
  gridMode: {}, filter: { device: "", country: "" }, filters: null,
};

// ---------- API ----------
async function api(path, init) {
  const res = await fetch(`/api${path}`, init);
  if (res.status === 401) { showLogin(); throw new Error("login"); }
  if (res.status === 503) $("computed").textContent = "Limite gratuite Cloudflare atteinte : retour à minuit UTC.";
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}
const gq = () => `game=${encodeURIComponent(state.game)}`;

// ---------- Login ----------
function showLogin() { $("login").hidden = false; $("login-pw").focus(); }
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await fetch("/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: $("login-pw").value }) });
  if (!res.ok) { $("login-error").textContent = "Mot de passe incorrect."; return; }
  $("login").hidden = true; $("login-error").textContent = ""; $("login-pw").value = "";
  boot();
});
$("logout").addEventListener("click", async () => { await fetch("/logout", { method: "POST" }); showLogin(); });

// ---------- Helpers ----------
const deltaClass = (d) => (d === null || d === undefined ? "flat" : d > 0.0001 ? "up" : d < -0.0001 ? "down" : "flat");
const deltaHtml = (d, kind, suffix = "") => (d === null || d === undefined ? "" : `<span class="delta ${deltaClass(d)}">${fmtDelta(d, kind)}${suffix ? `<small>${suffix}</small>` : ""}</span>`);
const badgeHtml = (b) => (b ? `<div class="badge ${b}">${BADGES[b]}</div>` : "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hhmmss = (ts) => new Date(ts * 1000).toISOString().slice(11, 19);
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// ---------- Summary ----------
async function loadSummary() {
  const s = await api(`/summary?${gq()}&period=${state.period}&view=${state.view}`);
  state.summary = s;
  renderSummary();
}

function renderSummary() {
  const s = state.summary;
  const game = state.games.find((g) => g.id === state.game);
  $("title").textContent = game?.name ?? "—";
  $("game-name").textContent = game?.name ?? "—";
  $("game-icon").textContent = initials(game?.name ?? "?");
  $("computed").textContent = `Calculé à ${hhmmss(s.computedAt)} UTC`;
  $("live-online").textContent = fmtInt(s.live.online);
  $("dau-yesterday").textContent = fmtInt(s.live.dauYesterday ?? 0);

  const nb = $("notes-badge");
  nb.hidden = !s.notes.length;
  nb.textContent = `Mesure partielle · ${s.notes.length} note${s.notes.length > 1 ? "s" : ""}`;
  $("notes-pop").innerHTML = `<ul>${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;

  $("view-tabs").hidden = state.period !== "day";
  const today = new Date(s.computedAt * 1000).toISOString().slice(0, 10);
  const yest = new Date((s.computedAt - 86400) * 1000).toISOString().slice(0, 10);
  $("tab-yesterday").textContent = dayLabel(yest);
  $("tab-today").textContent = `en cours, jusqu'à ${new Date(s.computedAt * 1000).getUTCHours()} h`;
  for (const b of $("view-tabs").querySelectorAll("button")) b.classList.toggle("on", b.dataset.view === state.view);
  for (const b of $("period").querySelectorAll("button")) b.classList.toggle("on", b.dataset.period === state.period);

  const against = state.period !== "day" ? `Écarts contre les ${state.period === "7d" ? "7" : "30"} jours précédents`
    : state.view === "today" ? "Écarts contre hier à la même heure" : "Écarts contre avant-hier";
  const bench = s.benchRange ? `Repères Roblox du ${shortDay(s.benchRange.from)} au ${shortDay(s.benchRange.to)}${s.benchRange.genre ? `, jeux ${esc(s.benchRange.genre.toLowerCase())}` : ""}` : "Repères Roblox pas encore récupérés";
  $("context").textContent = `${against} · ${bench} · Journées UTC`;
  void today;

  $("cards").innerHTML = "";
  for (const c of s.cards) {
    const m = METRICS[c.metric];
    const card = document.createElement("button");
    card.className = "card";
    card.innerHTML = `
      <div class="card-head"><span>${m.label}</span><span>›</span></div>
      <div class="card-value"><strong>${fmt(c.metric, c.value)}</strong>${deltaHtml(c.delta, c.deltaKind, c.asOf ? `au ${shortDay(c.asOf)}` : "")}</div>
      ${badgeHtml(c.badge)}
      <div class="bench-slot"></div>`;
    const slot = card.querySelector(".bench-slot");
    if (c.bench) benchBar(slot, { value: c.value, p50: c.bench.p50, p90: c.bench.p90, format: (v) => fmt(c.metric, v) });
    else slot.innerHTML = `<div class="note">${c.metric === "ptr" && c.value !== null ? "Pas de repère Roblox pour cette mesure" : c.value === null && c.metric === "ptr" ? "Chiffre Roblox pas encore récupéré" : "Repères Roblox pas encore récupérés"}</div>`;
    card.addEventListener("click", () => openMetric(c.metric));
    $("cards").appendChild(card);
  }
}

$("period").addEventListener("click", (e) => {
  const p = e.target.closest("button")?.dataset.period;
  if (!p) return;
  state.period = p;
  if (p !== "day") state.view = "yesterday";
  loadSummary();
});
$("view-tabs").addEventListener("click", (e) => {
  const v = e.target.closest("button")?.dataset.view;
  if (!v) return;
  state.view = v;
  loadSummary();
});
$("notes-badge").addEventListener("click", () => { $("notes-pop").hidden = !$("notes-pop").hidden; });
$("game-select").addEventListener("change", (e) => {
  state.game = e.target.value;
  localStorage.setItem("pouls.game", state.game);
  state.filters = null;
  loadSummary();
});
$("dau-link").addEventListener("click", () => openMetric("dau"));

// ---------- Metric sheet ----------
const GROUP = { d1: "Rétention", d7: "Rétention", playtime: "Engagement", dau: "Engagement", conversion: "Monétisation", arppu: "Monétisation", ptr: "Acquisition" };

async function openMetric(metric) {
  state.metric = metric;
  $("modal").hidden = false;
  $("m-title").textContent = METRICS[metric].label;
  $("m-group").textContent = GROUP[metric];
  renderList();
  $("m-center").innerHTML = `<div class="muted">Chargement…</div>`;
  $("m-right").innerHTML = "";
  const detail = await api(`/metric?${gq()}&metric=${metric}`);
  if (state.metric !== metric) return;
  state.detail = detail;
  renderCenter(detail);
  renderRight(detail);
}

function renderList() {
  const cards = new Map((state.summary?.cards ?? []).map((c) => [c.metric, c]));
  $("m-list").innerHTML = `<div class="label">L'essentiel</div>` + ORDER.map((id) => {
    const c = cards.get(id);
    const v = id === "dau" ? state.summary?.live.dauYesterday : c?.value;
    const b = c?.badge ? `<span class="b ${c.badge}">${c.badge === "top10" ? "● Top 10 %" : c.badge === "above" ? "● Au-dessus" : "● Sous"}</span>` : c?.delta ? `<span class="b">${fmtDelta(c.delta, c.deltaKind)}</span>` : "<span></span>";
    return `<button class="m-item ${id === state.metric ? "on" : ""}" data-metric="${id}"><span class="n">${METRICS[id].label}</span><span class="v">${fmt(id, v ?? null)}</span>${b}</button>`;
  }).join("");
}
$("m-list").addEventListener("click", (e) => { const m = e.target.closest("[data-metric]")?.dataset.metric; if (m) openMetric(m); });

function renderCenter(d) {
  const m = METRICS[d.metric];
  const f = (v) => fmt(d.metric, v);
  const yDay = d.daily.at(-1)?.day;
  const when = d.metric === "ptr" ? (d.robloxCheck ? `Chiffre Roblox · ${dayLabel(d.robloxCheck.day)}` : "Chiffre Roblox") : `Hier · ${yDay ? dayLabel(yDay) : ""}`;
  let html = `
    <div class="when">${when}</div>
    <div class="card-value"><span class="big">${f(d.yesterday.value)}</span>${deltaHtml(d.yesterday.delta, d.deltaKind, d.metric === "ptr" ? "contre la veille" : "contre avant-hier")}</div>`;
  if (d.today) {
    html += `<div class="today-box"><div class="muted">Aujourd'hui · jusqu'à ${d.today.cutoffHour} h</div>
      <div class="card-value"><span class="v">${f(d.today.value)}</span>${deltaHtml(d.today.delta, d.deltaKind, `contre hier à ${d.today.cutoffHour} h`)}</div></div>`;
  }
  if (d.bench) {
    html += `<div class="sec"><h3>Face aux autres jeux</h3>${badgeHtml(d.badge)}<div id="m-bench" style="margin-top:34px"></div>
      ${d.benchRange ? `<p class="muted" style="font-size:13px;margin-top:6px">Repères Roblox du ${shortDay(d.benchRange.from)} au ${shortDay(d.benchRange.to)}${d.benchRange.genre ? `, jeux ${esc(d.benchRange.genre.toLowerCase())}` : ""}. Les définitions de Roblox peuvent différer un peu des nôtres.</p>` : ""}</div>`;
  } else if (d.metric !== "dau") {
    html += `<div class="sec"><h3>Face aux autres jeux</h3><p class="muted">Pas de repère Roblox pour cette mesure pour l'instant.</p></div>`;
  }
  if (d.robloxCheck && d.metric !== "ptr") {
    html += `<p class="check">Le ${longDay(d.robloxCheck.day)}, Roblox mesurait <b>${f(d.robloxCheck.value)}</b> pour ton jeu (chiffre Roblox, affiché à part, jamais mélangé aux nôtres).</p>`;
  }
  html += `<div class="sec"><h3>Ce que ça compte</h3><h4>Compte</h4><p>${m.counts}</p><h4>Se lit</h4><p>${m.reads}</p><h4>Bouge avec</h4><p>${m.moves}</p><h4>Sens</h4><p>Plus haut, c'est mieux</p></div>`;
  $("m-center").innerHTML = html;
  if (d.bench) benchBar($("m-bench"), { value: d.yesterday.value, p50: d.bench.p50, p90: d.bench.p90, format: f, caption: `${d.metric === "ptr" ? "" : "Hier · "}${f(d.yesterday.value)}` });
}

async function renderRight(d) {
  const f = (v) => fmt(d.metric, v, { short: true });
  const right = $("m-right");
  right.innerHTML = `
    <div class="panel"><h3>Jour par jour, face aux repères Roblox</h3><div id="c-bench"></div>
      <div class="legend"><span><i style="background:var(--blue)"></i>${d.metric === "ptr" ? "Chiffre Roblox" : "Ton jeu"}</span><span><i style="background:rgba(149,138,126,.45)"></i>de la médiane au top 10 %</span>${d.metric === "ptr" ? "" : `<span><i style="background:#cfc6bb"></i>chiffre Roblox</span>`}</div></div>
    <div class="panel"><h3>30 derniers jours <span class="sub">les numéros marquent les mises à jour du jeu</span></h3><div id="c-30"></div></div>
    <div id="m-grids"></div>`;
  const pts = d.daily.map((x) => ({ x: x.day, y: x.value }));
  lineChart($("c-bench"), {
    points: pts,
    band: d.daily.map((x) => ({ x: x.day, lo: x.p50, hi: x.p90 })),
    ghost: d.metric === "ptr" ? [] : d.daily.map((x) => ({ x: x.day, y: x.roblox })),
    format: f,
  });
  lineChart($("c-30"), { points: pts, markers: d.markers.map((m) => ({ x: m.day, n: m.n, label: `${longDay(m.day)} · version ${m.version}` })), format: f });

  const box = $("m-grids");
  if (d.ptrTable) {
    const byDay = new Map();
    for (const s of d.ptrTable) for (const r of s.series) (byDay.get(r.day) ?? byDay.set(r.day, {}).get(r.day))[s.metric] = r.value;
    const days = [...byDay.keys()].sort().reverse();
    box.innerHTML = `<div class="panel"><h3>Jour par jour (chiffres Roblox)</h3>${days.length ? `<table class="days"><thead><tr><th>Jour</th><th>Utilisateurs avec impressions</th><th>Play Through Rate accueil</th><th>Passage qualifié, toutes sources</th></tr></thead><tbody>${
      days.map((day) => { const r = byDay.get(day); return `<tr><td>${dayLabel(day)}</td><td>${r.impressions === undefined ? "—" : fmtInt(r.impressions)}</td><td>${fmt("ptr", r.ptr ?? null)}</td><td>${fmt("ptr", r.qptr ?? null)}</td></tr>`; }).join("")
    }</tbody></table>` : `<div class="empty">Chiffres Roblox pas encore récupérés.</div>`}</div>`;
    return;
  }
  if (!state.filters) state.filters = await api(`/filters?${gq()}`);
  for (const kind of d.grids) {
    const panel = document.createElement("div");
    panel.className = "panel";
    box.appendChild(panel);
    renderGridPanel(panel, kind, d.metric);
  }
}

const DEVICE_LABEL = { phone: "Téléphone", tablet: "Tablette", desktop: "PC", console: "Console", unknown: "Inconnu" };

async function renderGridPanel(panel, kind, metric) {
  const mode = state.gridMode[kind] ?? "rate";
  const heat = kind === "heatmap";
  const filterUi = heat ? "" : `
    <select data-f="device"><option value="">Tous appareils</option>${(state.filters?.devices ?? []).map((x) => `<option value="${esc(x.v)}" ${state.filter.device === x.v ? "selected" : ""}>${DEVICE_LABEL[x.v] ?? esc(x.v)}</option>`).join("")}</select>
    <select data-f="country"><option value="">Tous pays</option>${(state.filters?.countries ?? []).map((x) => `<option value="${esc(x.v)}" ${state.filter.country === x.v ? "selected" : ""}>${x.v === "??" ? "Inconnu" : esc(x.v)}</option>`).join("")}</select>
    <div class="seg"><button data-mode="rate" class="${mode === "rate" ? "on" : ""}">${kind === "revenue" || kind === "playtime" ? "moyenne" : "taux"}</button><button data-mode="count" class="${mode === "count" ? "on" : ""}">effectifs</button></div>`;
  panel.innerHTML = `<h3>${GRID_TITLES[kind]}<span class="sub" data-sub></span><span class="tools">${filterUi}</span></h3><div data-grid><div class="muted">Chargement…</div></div>`;
  panel.querySelectorAll("select").forEach((s) => s.addEventListener("change", () => {
    state.filter[s.dataset.f] = s.value;
    document.querySelectorAll("#m-grids .panel").forEach((p) => p.remove());
    for (const k of state.detail.grids) { const p = document.createElement("div"); p.className = "panel"; $("m-grids").appendChild(p); renderGridPanel(p, k, metric); }
  }));
  panel.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => { state.gridMode[kind] = b.dataset.mode; renderGridPanel(panel, kind, metric); }));
  const params = new URLSearchParams({ game: state.game, kind });
  if (!heat && state.filter.device) params.set("device", state.filter.device);
  if (!heat && state.filter.country) params.set("country", state.filter.country);
  const g = await api(`/grid?${params}`);
  const total = g.rows.reduce((a, r) => a + r.size, 0);
  if (!heat) panel.querySelector("[data-sub]").textContent = `${g.rows.length} ${kind === "version" ? "versions" : "cohortes"} · ${fmtInt(total)} joueurs`;
  const pct = (v) => fmt("d1", v);
  const formats = {
    retention: [pct, fmtInt], version: [pct, fmtInt], conversion: [pct, fmtInt], survival: [pct, fmtInt],
    playtime: [(v) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(v)} min`, fmtInt],
    revenue: [(v) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(v)} R$`, (v) => `${fmtInt(v)} R$`],
    heatmap: [(v) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(v), fmtInt],
  };
  const highlight = kind === "retention" || kind === "version" ? (metric === "d7" ? 6 : metric === "d1" ? 0 : undefined) : undefined;
  renderGrid(panel.querySelector("[data-grid]"), g, {
    mode: heat ? "rate" : mode, highlight, format: formats[kind][0], formatCount: formats[kind][1], heat,
    sizeLabel: kind === "playtime" ? "nouveaux" : "joueurs",
  });
}

function closeModal() { $("modal").hidden = true; state.metric = null; state.detail = null; }
$("m-close").addEventListener("click", closeModal);
$("modal").addEventListener("click", (e) => { if (e.target === $("modal")) closeModal(); });
document.addEventListener("keydown", (e) => {
  if ($("modal").hidden) return;
  if (e.key === "Escape") closeModal();
  if (e.target.closest("select, input")) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    const i = ORDER.indexOf(state.metric);
    openMetric(ORDER[(i + (e.key === "ArrowRight" ? 1 : ORDER.length - 1)) % ORDER.length]);
  }
});

// ---------- Right to be forgotten ----------
$("forget-open").addEventListener("click", () => { $("forget").hidden = false; $("forget-result").textContent = ""; $("forget-id").focus(); });
$("forget-cancel").addEventListener("click", () => { $("forget").hidden = true; });
$("forget-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = $("forget-id").value.trim();
  if (!confirm(`Supprimer définitivement les données du joueur ${id} ?`)) return;
  const r = await api(`/player?${gq()}&userId=${encodeURIComponent(id)}`, { method: "DELETE" });
  $("forget-result").textContent = `${r.deleted} ligne(s) supprimée(s).`;
  $("forget-id").value = "";
});

// ---------- Boot ----------
async function boot() {
  state.games = await api("/games");
  if (!state.games.some((g) => g.id === state.game)) state.game = state.games[0]?.id;
  $("game-select").innerHTML = state.games.map((g) => `<option value="${g.id}" ${g.id === state.game ? "selected" : ""}>${esc(g.name)}</option>`).join("");
  await loadSummary();
}

// Players online every minute, all figures every 5 minutes (15 for "today",
// which costs the most database reads), nothing while the tab is hidden.
async function refresh() {
  if (document.hidden || !state.game || !$("login").hidden) return;
  try {
    const every = state.period === "day" && state.view === "today" ? 900 : 300;
    if (Date.now() / 1000 - (state.summary?.computedAt ?? 0) < every - 10) {
      $("live-online").textContent = fmtInt((await api(`/live?${gq()}`)).online);
      return;
    }
    await loadSummary();
    if (!$("modal").hidden) renderList();
  } catch { /* next tick */ }
}
setInterval(refresh, 60_000);
document.addEventListener("visibilitychange", refresh);

boot().catch(() => {});
