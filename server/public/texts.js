// Libellés, formats et explications de chaque indicateur.
export const METRICS = {
  playtime: {
    label: "Average playtime", unit: "min", rate: false,
    counts: "Le temps de jeu total de la journée divisé par le nombre de joueurs actifs ce jour-là. Les minutes AFK comptent, comme chez Roblox.",
    reads: "Combien de temps un joueur moyen passe dans ton jeu sur une journée.",
    moves: "La boucle de jeu, la progression, les récompenses de retour et le mode AFK.",
  },
  d1: {
    label: "D1 retention", unit: "%", rate: true,
    counts: "La part des nouveaux joueurs d'un jour qui rejouent le lendemain. Une visite ce jour-là suffit.",
    reads: "Elle porte sur les joueurs arrivés la veille : une mise à jour s'y voit dès le lendemain. Aujourd'hui, elle se construit jusqu'à ce soir.",
    moves: "La première minute, le tutoriel, la première session et ce qui donne envie de revenir.",
  },
  d7: {
    label: "D7 retention", unit: "%", rate: true,
    counts: "La part des nouveaux joueurs d'un jour qui rejouent sept jours après. Une visite ce jour-là suffit.",
    reads: "Elle porte sur des joueurs arrivés une semaine avant : une mise à jour s'y voit sept jours plus tard. Aujourd'hui, elle se construit jusqu'à ce soir.",
    moves: "Ce qui reste à faire après le premier jour : progression, mises à jour, événements.",
  },
  conversion: {
    label: "Payer conversion", unit: "%", rate: true,
    counts: "La part des joueurs actifs de la journée qui ont fait au moins un achat (produit ou pass).",
    reads: "Combien de joueurs sur cent sortent des Robux un jour donné.",
    moves: "Les offres visibles au bon moment, le prix d'entrée, les pass utiles.",
  },
  arppu: {
    label: "ARPPU", unit: "R$", rate: false,
    counts: "Les Robux dépensés dans la journée divisés par le nombre de joueurs payeurs. Prix payé par le joueur, pas la part reversée.",
    reads: "Combien dépense en moyenne un joueur qui paie.",
    moves: "La gamme de prix, les offres groupées, les achats répétables.",
  },
  ptr: {
    label: "Play Through Rate", unit: "%", rate: true, roblox: true,
    counts: "Chiffre Roblox : la part des joueurs qui lancent le jeu après l'avoir vu dans les recommandations de l'accueil.",
    reads: "Mesuré par Roblox seulement, avec environ un jour de retard.",
    moves: "La miniature, le titre, l'icône et la pertinence pour le public touché.",
  },
  dau: {
    label: "Joueurs actifs", unit: "", rate: false,
    counts: "Le nombre de joueurs distincts qui ont joué au moins une seconde dans la journée.",
    reads: "La taille de ton audience du jour.",
    moves: "Les recommandations Roblox, les publicités, les mises à jour et les événements.",
  },
};

export const ORDER = ["playtime", "d1", "d7", "conversion", "arppu", "ptr", "dau"];

export const GRID_TITLES = {
  retention: "Cohortes, D1 à D30",
  version: "Rétention par version du jeu",
  playtime: "Temps de jeu par cohorte (minutes par joueur actif)",
  survival: "Première session : part des nouveaux encore là",
  conversion: "Conversion cumulée par cohorte",
  revenue: "Robux cumulés par nouveau joueur",
  heatmap: "Joueurs en ligne, heure × jour (UTC, 4 dernières semaines)",
};

export const BADGES = { top10: "Top 10 %", above: "Au-dessus de la médiane", below: "Sous la médiane" };

const nf = (d) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d, minimumFractionDigits: d });

export function fmt(metric, v, opts = {}) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const m = METRICS[metric] ?? {};
  if (m.rate) {
    const p = v * 100;
    return `${nf(p < 10 ? 1 : 0).format(p)} %`;
  }
  if (metric === "playtime") {
    if (v >= 10 || opts.short) return `${nf(0).format(v)} min`;
    const min = Math.floor(v);
    const sec = Math.round((v - min) * 60);
    return `${min} min ${String(sec).padStart(2, "0")}`;
  }
  if (metric === "arppu") return `${nf(1).format(v)} R$`;
  return nf(0).format(v);
}

export function fmtDelta(delta, kind) {
  if (delta === null || delta === undefined) return "";
  const arrow = delta > 0.0001 ? "▲" : delta < -0.0001 ? "▼" : "=";
  const abs = Math.abs(delta);
  return kind === "pt" ? `${arrow} ${nf(1).format(abs)} pt` : `${arrow} ${nf(0).format(abs)} %`;
}

const dayFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
const d = (day) => new Date(`${day}T00:00:00Z`);
export const dayLabel = (day) => dayFmt.format(d(day));
export const shortDay = (day) => shortFmt.format(d(day));
export const longDay = (day) => longFmt.format(d(day));
export const fmtInt = (n) => nf(0).format(n);
