import type { Env } from "./config";
import { addDays, dayOf } from "./time";

/** Short French notes explaining why a figure may be incomplete. */
export async function notes(env: Env, game: string, view: "yesterday" | "today", now: number): Promise<string[]> {
  const today = dayOf(now);
  const day = view === "today" ? today : addDays(today, -1);
  const out: string[] = [];
  if (view === "today") {
    out.push(`Journée en cours : chiffres jusqu'à ${new Date(now * 1000).getUTCHours()} h UTC, cohortes récentes encore en calcul.`);
  }
  const stats = await env.DB.prepare("SELECT dropped, orphans FROM ingest_stats WHERE game_id = ? AND day = ?").bind(game, day)
    .first<{ dropped: number; orphans: number }>();
  if (stats?.orphans) out.push(`${stats.orphans} session(s) coupée(s) sans signal de fin (serveur arrêté brutalement) : fermée(s) au dernier signal de vie.`);
  if (stats?.dropped) out.push(`${stats.dropped} événements perdus (envoi impossible depuis le jeu).`);
  const first = await env.DB.prepare("SELECT MIN(start_ts) AS ts FROM sessions WHERE game_id = ?").bind(game).first<{ ts: number | null }>();
  if (first?.ts) {
    const start = dayOf(first.ts);
    if (addDays(start, 7) > day) out.push(`Suivi commencé le ${start} : le D7 n'est complet qu'à partir du ${addDays(start, 7)}.`);
  } else {
    out.push("Aucune session reçue pour l'instant.");
  }
  const rb = await env.DB.prepare("SELECT MAX(fetched_at) AS ts FROM roblox_daily WHERE game_id = ?").bind(game).first<{ ts: number | null }>();
  if (!rb?.ts) out.push("Chiffres Roblox pas encore récupérés.");
  else if (rb.ts < now - 86400) out.push(`Chiffres Roblox plus mis à jour depuis le ${dayOf(rb.ts)} : clé expirée, ou jeu passé à un autre propriétaire (il faut alors une clé de ce propriétaire).`);
  return out;
}
