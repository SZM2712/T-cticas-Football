// Comparador de jugadores (radar estilo informe de scouting).
// - Compara hasta 2–4 jugadores (según el departamento de análisis), de la misma o distinta posición.
// - Cada eje va del percentil 5 al 95 de la referencia: los jugadores con minutos de las ligas de
//   los comparados (todos los de campo, o solo los de la misma línea si se pide).
// - El nivel del departamento decide qué medidas se ven: las nuevas aparecen al mejorarlo.
// - Solo se comparan jugadores conocidos: los propios (datos exactos) y los que han visto los
//   ojeadores del club. Sus cifras son la estimación del mejor ojeador: cuanto más hábil y más
//   informes, más cerca de la realidad. Minutos, partidos, goles y asistencias son públicos.
// Solo lectura: no cambia el mundo. El error sale de un hash de la última observación del
// ojeador (que a su vez salió de su stream), así es estable entre lecturas y cambia al reobservar.

import { POSITION_LINE, type Position } from "../config/attributes";
import { COMPARE_MAX, COMPARE_MIN_MINUTES, COMPARE_RANGE, COMPARE_SEARCH_LIMIT } from "../config/economy";
import { analyticsTier, tierRank } from "../economy/analytics";
import { SCOUT_INFO_LEVELS, SCOUT_STAT_ERROR } from "../config/development";
import { DETAIL_KEYS, emptyDetail } from "../match/stats";
import { fnv1a32 } from "../rng/hash";
import { ageOn } from "../time/calendar";
import type { PlayerDetail, World } from "../types/domain";
import type { AnalyticsTier } from "../types/economy";
import type { ClubId, PlayerId } from "../types/ids";
import { displayName } from "./player";

export const COMPARE_METRICS = [
  // Ataque
  "goals90", "assists90", "xg90", "shots90", "onTargetPct",
  // Creación
  "passes90", "passAcc", "keyPasses90", "crosses90", "crossAcc", "dribbles90", "fouled90",
  // Defensa
  "tackles90", "interceptions90", "aerialsWon90", "aerialPct", "clearances90", "blocks90", "fouls90",
  // Portería
  "saves90", "savePct", "conceded90", "cleanSheetPct",
  // Físico
  "distance90", "hsrDistance90", "hsrRuns90", "sprints90", "sprintDistance90", "topSpeed", "hsrPct", "sprintPct", "sprintDrop", "sprintDistDrop",
] as const;
export type CompareMetric = (typeof COMPARE_METRICS)[number];

/** Nivel mínimo del departamento para ver cada medida. */
const METRIC_TIER: Record<CompareMetric, AnalyticsTier> = {
  goals90: "basic", assists90: "basic", shots90: "basic", passes90: "basic", tackles90: "basic", distance90: "basic",
  saves90: "basic", conceded90: "basic", cleanSheetPct: "basic",
  passAcc: "standard", keyPasses90: "standard", dribbles90: "standard", interceptions90: "standard", crosses90: "standard",
  aerialsWon90: "standard", sprints90: "standard", savePct: "standard", fouls90: "standard",
  xg90: "advanced", onTargetPct: "advanced", crossAcc: "advanced", aerialPct: "advanced", clearances90: "advanced", blocks90: "advanced",
  fouled90: "advanced", hsrDistance90: "advanced", hsrRuns90: "advanced", sprintDistance90: "advanced", topSpeed: "advanced",
  hsrPct: "elite", sprintPct: "elite", sprintDrop: "elite", sprintDistDrop: "elite",
};

/** Medidas en las que menos es mejor (el borde del radar es el valor bajo). */
const LOWER_IS_BETTER: ReadonlySet<CompareMetric> = new Set(["conceded90", "fouls90", "sprintDrop", "sprintDistDrop"]);

/** Radares disponibles y sus ejes, en el orden en que se dibujan. */
export const COMPARE_TEMPLATES = {
  general: ["goals90", "xg90", "shots90", "assists90", "keyPasses90", "passes90", "passAcc", "dribbles90", "tackles90", "interceptions90", "aerialsWon90", "distance90"],
  attack: ["goals90", "xg90", "shots90", "onTargetPct", "assists90", "keyPasses90", "dribbles90", "fouled90"],
  passing: ["passes90", "passAcc", "keyPasses90", "assists90", "crosses90", "crossAcc", "dribbles90"],
  defense: ["tackles90", "interceptions90", "aerialsWon90", "aerialPct", "clearances90", "blocks90", "fouls90"],
  physical: ["distance90", "hsrRuns90", "hsrDistance90", "sprints90", "sprintDistance90", "sprintDistDrop", "sprintDrop", "hsrPct", "sprintPct", "topSpeed"],
  goalkeeper: ["saves90", "savePct", "conceded90", "cleanSheetPct", "passes90", "passAcc", "aerialsWon90", "distance90"],
} as const satisfies Record<string, readonly CompareMetric[]>;
export type CompareTemplate = keyof typeof COMPARE_TEMPLATES;

export interface CompareAxis {
  metric: CompareMetric;
  /** Valor en el centro y en el borde (percentiles 5 y 95; invertidos si menos es mejor). */
  lo: number;
  hi: number;
  lowerIsBetter: boolean;
}

/** Qué sabe el club de un jugador: exacto (propio) o la estimación de su mejor ojeador. */
export interface PlayerKnowledge {
  level: "exact" | "high" | "medium" | "low";
  /** Error relativo de las estadísticas (0 si es exacto). */
  error: number;
  scout?: string;
  reports: number;
  /** Día del último informe. */
  day?: number;
  /** Semilla del error (de la última observación). */
  seed: string;
}

/** Lo que sabe un club de un jugador, o nada si nadie del club lo ha visto. */
export function playerKnowledge(world: World, clubId: ClubId, pid: PlayerId): PlayerKnowledge | null {
  const club = world.clubs[clubId];
  if (!club) return null;
  if (club.squad.includes(pid)) return { level: "exact", error: 0, reports: 0, seed: "" };
  let best: PlayerKnowledge | null = null;
  for (const sid of Object.keys(world.staff).sort()) {
    const s = world.staff[sid]!;
    if (s.role !== "scout" || s.clubId !== clubId) continue;
    const b = world.scouting[sid]?.[pid];
    if (!b || b.n < 1) continue;
    const e = SCOUT_STAT_ERROR;
    const error = Math.max(e.min, Math.min(e.max, e.base - e.perPoint * (s.attributes.judgingAbility - 10))) / Math.sqrt(b.n);
    if (best && best.error <= error) continue;
    const level = error <= SCOUT_INFO_LEVELS.high ? "high" : error <= SCOUT_INFO_LEVELS.medium ? "medium" : "low";
    best = { level, error: Math.round(error * 1000) / 1000, scout: `${s.firstName} ${s.lastName}`, reports: b.n, day: b.day, seed: `${sid}|${b.n}|${b.ca}` };
  }
  return best;
}

/** Desviación aproximadamente normal (media 0, desviación ~1) a partir de un texto. */
function hashNormal(key: string): number {
  let sum = 0;
  for (let i = 0; i < 3; i++) sum += fnv1a32(`${key}#${i}`) / 0x100000000;
  return (sum - 1.5) * 2;
}

export interface ComparePlayer {
  id: PlayerId;
  name: string;
  age: number;
  position: Position;
  club?: { id: ClubId; name: string };
  /** Clave del nombre de su liga en la temporada. */
  league?: string;
  minutes: number;
  apps: number;
  goals: number;
  assists: number;
  values: Partial<Record<CompareMetric, number | null>>;
  info: PlayerKnowledge;
  /** Solo élite: percentil (0–100) de cada medida dentro de la referencia. */
  pct?: Partial<Record<CompareMetric, number>>;
}

export interface CompareView {
  tier: AnalyticsTier;
  max: number;
  season: number;
  seasons: number[];
  scope: "all" | "line";
  /** Se puede filtrar la referencia por línea (avanzado o más). */
  canFilterLine: boolean;
  poolSize: number;
  /** Medidas que se ven con este nivel (para la tabla). */
  metrics: CompareMetric[];
  templates: { id: CompareTemplate; axes: CompareAxis[] }[];
  players: ComparePlayer[];
  /** Elegidos de los que el club no tiene informes (no se pueden comparar). */
  unknown: PlayerId[];
}

/** Medidas públicas (no pasan por el ojeador). */
const PUBLIC: ReadonlySet<CompareMetric> = new Set(["goals90", "assists90"]);
const PERCENT_METRICS: ReadonlySet<CompareMetric> = new Set([
  "onTargetPct", "passAcc", "crossAcc", "aerialPct", "savePct", "cleanSheetPct", "hsrPct", "sprintPct",
]);

/** Valor visto a través del ojeador: el real con su error (estable mientras no vuelva a observar). */
function estimate(m: CompareMetric, v: number | null, k: PlayerKnowledge, pid: string): number | null {
  if (v === null || k.error === 0 || PUBLIC.has(m)) return v;
  const e = hashNormal(`${pid}|${k.seed}|${m}`) * k.error;
  // Los bajones entre partes pueden ser negativos: su error es absoluto (en puntos).
  if (m === "sprintDrop" || m === "sprintDistDrop") return Math.round((v + e * 100) * 10) / 10;
  let x = v * (1 + e);
  if (PERCENT_METRICS.has(m)) x = Math.min(100, x);
  x = Math.max(0, x);
  return Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100;
}

interface Totals {
  team: string;
  minutes: number;
  apps: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  detail: PlayerDetail;
  league?: string;
}

/** Totales de la temporada de cada jugador (todas las competiciones oficiales). */
function seasonTotals(world: World, season: number): Map<PlayerId, Totals> {
  const out = new Map<PlayerId, Totals>();
  for (const compId of Object.keys(world.stats).sort()) {
    const comp = world.competitions[compId];
    if (!comp || comp.season !== season || comp.teamType !== "club") continue;
    const table = world.stats[compId]!;
    for (const pid of Object.keys(table).sort() as PlayerId[]) {
      const st = table[pid]!;
      let t = out.get(pid);
      if (!t) {
        t = { team: st.team, minutes: 0, apps: 0, goals: 0, assists: 0, cleanSheets: 0, detail: emptyDetail() };
        out.set(pid, t);
      }
      t.minutes += st.minutes;
      t.apps += st.apps;
      t.goals += st.goals;
      t.assists += st.assists;
      t.cleanSheets += st.cleanSheets ?? 0;
      if (st.detail) for (const k of DETAIL_KEYS) t.detail[k] += st.detail[k] ?? 0;
      if (comp.kind === "league") {
        t.league = compId;
        t.team = st.team;
      }
    }
  }
  return out;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Valor de una medida a partir de los totales (null si no hay datos para calcularla). */
function metricValue(m: CompareMetric, t: Totals): number | null {
  const d = t.detail;
  const per90 = (x: number) => (t.minutes > 0 ? r2((x * 90) / t.minutes) : null);
  const pct = (a: number, b: number) => (b > 0 ? r1((100 * a) / b) : null);
  const drop = (a: number, b: number) => (a > 0 ? r1((100 * (a - b)) / a) : null);
  switch (m) {
    case "goals90": return per90(t.goals);
    case "assists90": return per90(t.assists);
    case "xg90": return per90(d.xg / 100);
    case "shots90": return per90(d.shots);
    case "onTargetPct": return pct(d.onTarget, d.shots);
    case "passes90": return per90(d.passes);
    case "passAcc": return pct(d.passesOk, d.passes);
    case "keyPasses90": return per90(d.keyPasses);
    case "crosses90": return per90(d.crosses);
    case "crossAcc": return pct(d.crossesOk, d.crosses);
    case "dribbles90": return per90(d.dribbles);
    case "fouled90": return per90(d.fouled);
    case "tackles90": return per90(d.tackles);
    case "interceptions90": return per90(d.interceptions);
    case "aerialsWon90": return per90(d.aerialsWon);
    case "aerialPct": return pct(d.aerialsWon, d.aerialsWon + d.aerialsLost);
    case "clearances90": return per90(d.clearances);
    case "blocks90": return per90(d.blocks);
    case "fouls90": return per90(d.fouls);
    case "saves90": return per90(d.saves);
    case "savePct": return pct(d.saves, d.saves + d.conceded);
    case "conceded90": return per90(d.conceded);
    case "cleanSheetPct": return pct(t.cleanSheets, t.apps);
    case "distance90": return t.minutes > 0 ? r2(d.distance * 90 / t.minutes / 1000) : null;
    case "hsrDistance90": return per90(d.hsrDistance) === null ? null : Math.round((d.hsrDistance * 90) / t.minutes);
    case "hsrRuns90": return per90(d.hsrRuns);
    case "sprints90": return per90(d.sprints);
    case "sprintDistance90": return per90(d.sprintDistance) === null ? null : Math.round((d.sprintDistance * 90) / t.minutes);
    case "topSpeed": return d.timed > 0 ? r1(d.topSpeed / 10 / d.timed) : null;
    case "hsrPct": return pct(d.hsrDistance, d.distance);
    case "sprintPct": return pct(d.sprintDistance, d.distance);
    case "sprintDrop": return drop(d.fullSprints1, d.fullSprints2);
    case "sprintDistDrop": return drop(d.fullSprintDist1, d.fullSprintDist2);
  }
}

/** Percentil q (0..1) de una lista ordenada. */
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const a = Math.floor(i);
  const b = Math.min(sorted.length - 1, a + 1);
  return sorted[a]! + (sorted[b]! - sorted[a]!) * (i - a);
}

/**
 * Compara jugadores. `clubId` es el club del técnico (su departamento decide la profundidad).
 * Si se piden más jugadores de los que permite el nivel, se toman los primeros.
 */
export function compareView(
  world: World, clubId: ClubId, ids: PlayerId[], opts: { season?: number; scope?: "all" | "line" } = {},
): CompareView {
  const tier = analyticsTier(world, clubId);
  const max = COMPARE_MAX[tier];
  const canFilterLine = tierRank(tier) >= tierRank("advanced");
  const scope = canFilterLine && opts.scope === "line" ? "line" : "all";
  const season = opts.season ?? world.meta.season;
  // Solo temporadas con estadísticas guardadas (al cerrar una temporada se resumen y se borran).
  const seasons = [...new Set(Object.values(world.competitions)
    .filter((c) => c.teamType === "club" && Object.keys(world.stats[c.id] ?? {}).length > 0).map((c) => c.season))]
    .filter((s) => s <= world.meta.season).sort((a, b) => b - a);
  if (!seasons.includes(world.meta.season)) seasons.unshift(world.meta.season);
  const totals = seasonTotals(world, season);
  const known = new Map<PlayerId, PlayerKnowledge>();
  const unknown: PlayerId[] = [];
  for (const id of new Set(ids)) {
    if (!world.players[id]) continue;
    const k = playerKnowledge(world, clubId, id);
    if (k) known.set(id, k);
    else unknown.push(id);
  }
  const chosen = [...known.keys()].slice(0, max);
  const metrics = COMPARE_METRICS.filter((m) => tierRank(tier) >= tierRank(METRIC_TIER[m]));

  // Referencia: jugadores con minutos en las ligas de los comparados (o en todas, si no tienen liga).
  const leagues = new Set(chosen.map((id) => totals.get(id)?.league).filter((x): x is string => !!x));
  const firstLine = chosen[0] ? POSITION_LINE[world.players[chosen[0]]!.position] : undefined;
  const allGk = chosen.length > 0 && chosen.every((id) => world.players[id]!.position === "GK");
  const pool: Totals[] = [];
  for (const [pid, t] of totals) {
    if (t.minutes < COMPARE_MIN_MINUTES) continue;
    if (leagues.size && (!t.league || !leagues.has(t.league))) continue;
    const p = world.players[pid];
    if (!p) continue;
    const isGk = p.position === "GK";
    if (allGk ? !isGk : isGk) continue;
    if (scope === "line" && firstLine && POSITION_LINE[p.position] !== firstLine) continue;
    pool.push(t);
  }

  const players: ComparePlayer[] = chosen.map((id) => {
    const p = world.players[id]!;
    const t = totals.get(id) ?? { team: "", minutes: 0, apps: 0, goals: 0, assists: 0, cleanSheets: 0, detail: emptyDetail() };
    const row: ComparePlayer = {
      id, name: displayName(p), age: ageOn(p.birthDay, world.meta.today), position: p.position,
      minutes: t.minutes, apps: t.apps, goals: t.goals, assists: t.assists, values: {}, info: known.get(id)!,
    };
    const club = world.clubs[t.team as ClubId] ?? (p.clubId ? world.clubs[p.clubId] : undefined);
    if (club) row.club = { id: club.id, name: club.name };
    const league = t.league ? world.competitions[t.league] : undefined;
    if (league) row.league = league.nameKey;
    for (const m of metrics) row.values[m] = estimate(m, metricValue(m, t), row.info, id);
    return row;
  });

  // Escalas: percentiles de la referencia, ampliadas para que los comparados quepan.
  const axisOf = new Map<CompareMetric, CompareAxis>();
  const sortedOf = new Map<CompareMetric, number[]>();
  for (const m of metrics) {
    const vals = pool.map((t) => metricValue(m, t)).filter((x): x is number => x !== null).sort((a, b) => a - b);
    sortedOf.set(m, vals);
    let lo = quantile(vals, COMPARE_RANGE.lo);
    let hi = quantile(vals, COMPARE_RANGE.hi);
    for (const pl of players) {
      const v = pl.values[m];
      if (v === null || v === undefined) continue;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (hi - lo < 1e-6) hi = lo + 1;
    const lowerIsBetter = LOWER_IS_BETTER.has(m);
    axisOf.set(m, lowerIsBetter ? { metric: m, lo: hi, hi: lo, lowerIsBetter } : { metric: m, lo, hi, lowerIsBetter });
  }
  if (tier === "elite") {
    for (const pl of players) {
      pl.pct = {};
      for (const m of metrics) {
        const v = pl.values[m];
        const vals = sortedOf.get(m)!;
        if (v === null || v === undefined || !vals.length) continue;
        const below = vals.filter((x) => x < v).length + vals.filter((x) => x === v).length / 2;
        const p = (100 * below) / vals.length;
        pl.pct[m] = Math.round(LOWER_IS_BETTER.has(m) ? 100 - p : p);
      }
    }
  }

  const templates: CompareView["templates"] = [];
  for (const id of Object.keys(COMPARE_TEMPLATES) as CompareTemplate[]) {
    if ((id === "goalkeeper") !== allGk) continue;
    const axes = COMPARE_TEMPLATES[id].filter((m) => axisOf.has(m)).map((m) => axisOf.get(m)!);
    if (axes.length >= 3) templates.push({ id, axes });
  }
  return { tier, max, season, seasons, scope, canFilterLine, poolSize: pool.length, metrics, templates, players, unknown };
}

export interface PlayerSearchRow {
  id: PlayerId;
  name: string;
  age: number;
  position: Position;
  club?: string;
  info: PlayerKnowledge["level"];
}

/**
 * Buscador del comparador: jugadores propios u ojeados por el club, por nombre (sin acentos ni
 * mayúsculas), los más conocidos primero.
 */
export function playerSearch(world: World, clubId: ClubId, query: string): PlayerSearchRow[] {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const q = norm(query.trim());
  if (q.length < 2) return [];
  const rows: { p: World["players"][string]; name: string; k: PlayerKnowledge }[] = [];
  const candidates = new Set<string>(world.clubs[clubId]?.squad ?? []);
  for (const sid of Object.keys(world.staff).sort()) {
    const s = world.staff[sid]!;
    if (s.role === "scout" && s.clubId === clubId) for (const pid of Object.keys(world.scouting[sid] ?? {})) candidates.add(pid);
  }
  for (const id of [...candidates].sort()) {
    const p = world.players[id];
    if (!p || p.retired) continue;
    const name = displayName(p);
    if (!norm(name).includes(q) && !norm(`${p.firstName} ${p.lastName}`).includes(q)) continue;
    const k = playerKnowledge(world, clubId, p.id);
    if (k) rows.push({ p, name, k });
  }
  rows.sort((a, b) => b.p.reputation - a.p.reputation || a.p.id.localeCompare(b.p.id));
  return rows.slice(0, COMPARE_SEARCH_LIMIT).map(({ p, name, k }) => {
    const row: PlayerSearchRow = { id: p.id, name, age: ageOn(p.birthDay, world.meta.today), position: p.position, info: k.level };
    const club = p.clubId ? world.clubs[p.clubId] : undefined;
    if (club) row.club = club.name;
    return row;
  });
}
