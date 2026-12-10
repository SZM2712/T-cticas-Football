// Modelo rápido de resultado (Poisson por fuerza del once). Es el motor del LOD ligero
// (partidos entre clubes en sombra) y está calibrado contra el motor completo: mismas
// medias de goles, victorias locales y empates (ver tools/sim y docs/balance/fase2.md).

import { matchSeedPath } from "../world/rng";
import { POSITION_LINE, type Position } from "../config/attributes";
import { QUICK, QUICK_PENALTY_GOAL_SHARE, QUICK_SCORE_FINISHING, QUICK_SCORE_MAX_SHARE, QUICK_SCORE_STAR, QUICK_SCORE_STAR_MAX_GAP, QUICK_SCORE_WEIGHT } from "../config/match";
import type { Rng } from "../rng/rng";
import type { Match, Player, World } from "../types/domain";
import { isNationalTeamId, type TeamId } from "../types/ids";
import { abilityAt, isInjured, pickLineup, type Lineup } from "./lineup";
import { quickDetail } from "./stats";
import { aiTactics, teamStyle } from "./tactics";
import type { MatchEvent, MatchReport, PlayerLine, Side, TeamStats } from "./types";

const XI: Record<string, number> = { GK: 1, DEF: 4, MID: 3, FWD: 3 };

/** Media de CA del mejor once (1-4-3-3 por líneas) de una lista de jugadores. */
export function squadRating(world: World, squad: readonly string[]): number {
  const byLine: Record<string, number[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const id of squad) {
    const p = world.players[id];
    if (!p || p.retired || isInjured(p, world.meta.today)) continue;
    byLine[POSITION_LINE[p.position as Position]]!.push(abilityAt(p, p.position));
  }
  let sum = 0;
  let n = 0;
  for (const [line, count] of Object.entries(XI)) {
    const best = byLine[line]!.sort((a, b) => b - a).slice(0, count);
    sum += best.reduce((a, b) => a + b, 0);
    n += best.length;
  }
  return n ? sum / n : 8;
}

/** Nivel de un equipo: su mejor once (club: plantilla; selección: última convocatoria). */
export function teamRating(world: World, team: TeamId): number {
  const squad = isNationalTeamId(team) ? world.nationalTeams[team]?.squad : world.clubs[team]?.squad;
  return squad ? squadRating(world, squad) : 8;
}

/**
 * Diferencia de nivel en escala de goles. Las selecciones también se miden por la calidad
 * de su convocatoria (no por su Elo): si no, Elo y resultados se alimentarían entre sí
 * y el Elo sería un paseo aleatorio sin ancla.
 */
function strengthDiff(world: World, home: TeamId, away: TeamId, ratings: Map<string, number>): number {
  const r = (id: TeamId) => {
    let v = ratings.get(id);
    if (v === undefined) ratings.set(id, (v = teamRating(world, id)));
    return v;
  };
  return (r(home) - r(away)) * QUICK.k;
}

/** Tipo de gol en el motor rápido (peso base × atributo/12); el resto, jugada. */
const QUICK_GOAL_KIND = { header: 0.18, longShot: 0.1, freeKick: 0.035 } as const;

/** Tipo de gol según el autor (stream propio: no cambia el resto del partido). */
function goalKind(rng: Rng, p: Player): string {
  const t = p.technical;
  const r = rng.float();
  const header = QUICK_GOAL_KIND.header * (t.heading / 12);
  const long = QUICK_GOAL_KIND.longShot * (t.longShots / 12);
  const fk = QUICK_GOAL_KIND.freeKick * (t.freeKicks / 12);
  return r < header ? "header" : r < header + long ? "longShot" : r < header + long + fk ? "freeKick" : "open";
}

function emptyStats(): TeamStats {
  return { shots: 0, onTarget: 0, xg: 0, possession: 0, passes: 0, passesCompleted: 0, tackles: 0, fouls: 0, corners: 0, yellow: 0, red: 0 };
}

/**
 * Partido con el modelo rápido. Devuelve un informe con la misma forma que el del motor
 * completo (marcador, goleadores, asistentes y once), sin estadísticas de juego ni fotogramas.
 * `aggregate`: goles previos de la eliminatoria [local de este partido, visitante].
 */
export function quickMatch(world: World, m: Match, rng: Rng, ratings: Map<string, number>, aggregate?: [number, number]): MatchReport {
  const d = strengthDiff(world, m.home, m.away, ratings);
  const lh = (m.neutral ? QUICK.neutral : QUICK.baseHome) * Math.exp(d / 2);
  const la = (m.neutral ? QUICK.neutral : QUICK.baseAway) * Math.exp(-d / 2);
  // Poisson bivariante (Karlis y Ntzoufras): un componente común a ambos equipos sube los empates
  // sin cambiar los goles esperados de cada uno.
  const shared = Math.min(QUICK.shared, lh * 0.5, la * 0.5);
  const common = rng.poisson(shared);
  const score: [number, number] = [rng.poisson(lh - shared) + common, rng.poisson(la - shared) + common];
  let extraTime = false;
  let pens: [number, number] | undefined;
  if (m.decisive) {
    const [ph, pa] = aggregate ?? [0, 0];
    if (score[0] + ph === score[1] + pa) {
      // Prórroga y, si persiste el empate, penaltis con ligera ventaja del mejor.
      extraTime = true;
      const extraH = rng.poisson(lh / 3);
      const extraA = rng.poisson(la / 3);
      score[0] += extraH;
      score[1] += extraA;
      if (extraH === extraA) {
        const homeWins = rng.chance(0.5 + Math.max(-0.1, Math.min(0.1, d * 0.1)));
        const loser = rng.int(2, 4);
        pens = homeWins ? [loser + 1, loser] : [loser, loser + 1];
      }
    }
  }
  // El once solo sirve para repartir goles y minutos: basta con la formación de la casa (probar
  // todas, como hace el motor completo, multiplicaba el coste de cada jornada del resto del mundo).
  const lineupOf = (team: TeamId) => pickLineup(world, team, m.day, m.competitionId, world.tactics[team] ?? { formation: teamStyle(team).preferred });
  const lineups = [lineupOf(m.home), lineupOf(m.away)] as const;
  const events: MatchEvent[] = [];
  const krng = rng.fork("goalKind");
  // Penaltis: una parte de los goles son de penalti y los marca el lanzador designado (o el mejor del once).
  const prng = rng.fork("penalty");
  const takerOf = (team: TeamId, xi: Player[]): Player | undefined => {
    for (const id of world.tactics[team]?.setPieces?.penaltyTakers ?? []) {
      const p = xi.find((x) => x.id === id);
      if (p) return p;
    }
    return xi.filter((p) => p.position !== "GK").sort((a, b) => b.technical.penalties - a.technical.penalties || a.id.localeCompare(b.id))[0];
  };
  const goals: Map<string, number>[] = [new Map(), new Map()];
  const assists: Map<string, number>[] = [new Map(), new Map()];
  for (const side of [0, 1] as Side[]) {
    const xi = lineups[side].xi;
    if (!xi.length) continue;
    const taker = takerOf(side === 0 ? m.home : m.away, xi);
    // El equipo juega para su estrella: cuanto más destaca sobre su once, más remates suyos.
    const lvl = xi.map((p) => abilityAt(p, p.position));
    const mean = lvl.reduce((a, b) => a + b, 0) / lvl.length;
    const scoreWeight = xi.map((p, i) => QUICK_SCORE_WEIGHT[p.position] * (QUICK_SCORE_FINISHING.base + p.technical.finishing * QUICK_SCORE_FINISHING.perPoint)
      * Math.exp(QUICK_SCORE_STAR * Math.min(QUICK_SCORE_STAR_MAX_GAP, Math.max(0, lvl[i]! - mean))));
    // Nadie se lleva más de QUICK_SCORE_MAX_SHARE de las ocasiones: se recorta al que más pesa.
    const total = scoreWeight.reduce((a, b) => a + b, 0);
    const top = scoreWeight.indexOf(Math.max(...scoreWeight));
    const rest = total - scoreWeight[top]!;
    if (top >= 0 && rest > 0 && scoreWeight[top]! > QUICK_SCORE_MAX_SHARE * total) scoreWeight[top] = (QUICK_SCORE_MAX_SHARE * rest) / (1 - QUICK_SCORE_MAX_SHARE);
    for (let g = 0; g < score[side]; g++) {
      const minute = rng.int(1, extraTime ? 120 : 90);
      const penalty = taker !== undefined && prng.chance(QUICK_PENALTY_GOAL_SHARE);
      const scorer = penalty ? taker : rng.weighted(xi, (_p, i) => scoreWeight[i]!);
      const ev: MatchEvent = { t: (minute - 1) * 60 + 30, minute, added: 0, side, type: "goal", player: scorer.id, detail: penalty ? "penalty" : goalKind(krng, scorer) };
      goals[side]!.set(scorer.id, (goals[side]!.get(scorer.id) ?? 0) + 1);
      if (rng.chance(0.72)) {
        const assist = rng.weighted(xi, (p) => (p === scorer || p.position === "GK" ? 0 : (p.technical.shortPassing + p.mental.vision + p.technical.crossing) / 30));
        if (assist !== scorer) {
          ev.other = assist.id;
          assists[side]!.set(assist.id, (assists[side]!.get(assist.id) ?? 0) + 1);
        }
      }
      events.push(ev);
    }
  }
  events.sort((a, b) => a.t - b.t || a.side - b.side);
  const players: PlayerLine[] = [];
  // Stream propio: estimar el detalle no cambia el marcador ni los goleadores.
  const drng = rng.fork("detail");
  const lambdas = [lh, la];
  const tactics: MatchReport["tactics"] = [
    aiTactics(m.home, lineups[0].formation, lineups[0].level, lineups[1].level, !m.neutral),
    aiTactics(m.away, lineups[1].formation, lineups[1].level, lineups[0].level, false),
  ];
  lineups.forEach((l: Lineup, side) => {
    for (const p of l.xi) {
      const gl = goals[side]!.get(p.id) ?? 0;
      const as = assists[side]!.get(p.id) ?? 0;
      const diff = score[side]! - score[1 - side]!;
      players.push({
        id: p.id, side: side as Side, started: true, minutes: extraTime ? 120 : 90,
        rating: Math.round(Math.min(10, 6.5 + gl + 0.5 * as + (diff > 0 ? 0.3 : diff < 0 ? -0.3 : 0)) * 10) / 10,
        goals: gl, assists: as, yellow: 0, red: false, condition: 0.75,
        detail: quickDetail(drng, p, extraTime ? 120 : 90, gl, as, score[1 - side]!, lambdas[1 - side]!, (tactics[side]!.pressing + tactics[side]!.tempo) / 2),
      });
    }
  });
  const report: MatchReport = {
    seedPath: matchSeedPath(world, m),
    score,
    extraTime,
    events,
    stats: [emptyStats(), emptyStats()],
    players,
    lineups: [lineups[0].xi.map((p) => p.id), lineups[1].xi.map((p) => p.id)],
    tactics,
    instructions: [],
  };
  if (pens) report.pens = pens;
  return report;
}

/** Actualización Elo de selecciones (fórmula World Football Elo simplificada). */
export function updateElo(world: World, m: Match): void {
  if (!m.result || !isNationalTeamId(m.home)) return;
  const h = world.nationalTeams[m.home];
  const a = world.nationalTeams[m.away];
  if (!h || !a) return;
  const comp = world.competitions[m.competitionId];
  const k = comp?.kind === "friendly" ? 20 : comp?.kind === "worldCup" ? 60 : comp?.kind === "continentalCup" ? 50 : 40;
  const adv = m.neutral ? 0 : 100;
  const expected = 1 / (1 + Math.pow(10, -(h.elo + adv - a.elo) / 400));
  const diff = m.result.home - m.result.away;
  const score = diff > 0 ? 1 : diff < 0 ? 0 : 0.5;
  const g = Math.abs(diff) <= 1 ? 1 : Math.abs(diff) === 2 ? 1.5 : (11 + Math.abs(diff)) / 8;
  const delta = Math.round(k * g * (score - expected) * 10) / 10;
  h.elo = Math.round((h.elo + delta) * 10) / 10;
  a.elo = Math.round((a.elo - delta) * 10) / 10;
}
