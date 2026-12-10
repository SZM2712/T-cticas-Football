// Detalle de juego por jugador (pases, regates, entradas, ocasiones creadas, duelos, físico…).
// - Motor completo: las acciones se cuentan jugada a jugada (ver engine.ts) sin tirar dados de más.
// - Motor rápido: se estiman con sus atributos, calibrados contra el motor completo.
// - Físico (distancia, alta intensidad, sprints, velocidad punta, bajón en la 2.ª parte): mismo
//   modelo en los dos motores, a partir de los atributos, el puesto, los minutos y la táctica.
// Todo lo que se estima usa un stream propio (`fork`), así el marcador y los goleadores no cambian.

import { POSITION_LINE, type Position } from "../config/attributes";
import {
  AERIAL_DUELS, AERIAL_WIN, FULL_MATCH_MINUTES, HSR_RUN_M, PHYSICAL_BASE, PHYSICAL_K, PHYSICAL_TACTIC, QUICK_AERIAL_WON, QUICK_CROSS_OK, QUICK_DETAIL,
  QUICK_ON_TARGET, QUICK_PASS_OK, QUICK_SAVES_PER_XG, QUICK_WIDE_CROSSES, QUICK_XG_PER_SHOT, SECOND_HALF_DROP, SPRINT_RUN_M, TOP_SPEED,
} from "../config/match";
import type { Rng } from "../rng/rng";
import type { Player, PlayerDetail } from "../types/domain";
import { clamp } from "../util/math";

export const DETAIL_KEYS = [
  "passes", "passesOk", "keyPasses", "dribbles", "tackles", "interceptions", "shots", "onTarget", "xg", "saves", "conceded",
  "crosses", "crossesOk", "aerialsWon", "aerialsLost", "fouls", "fouled", "clearances", "blocks",
  "distance", "hsrDistance", "hsrRuns", "sprints", "sprintDistance", "topSpeed", "timed",
  "fullSprints1", "fullSprints2", "fullSprintDist1", "fullSprintDist2",
] as const satisfies readonly (keyof PlayerDetail)[];

export function emptyDetail(): PlayerDetail {
  const d = {} as PlayerDetail;
  for (const k of DETAIL_KEYS) d[k] = 0;
  return d;
}

export function addDetail(into: PlayerDetail, d: Partial<PlayerDetail>): void {
  for (const k of DETAIL_KEYS) into[k] += d[k] ?? 0;
}

/** Cantidad con algo de variación alrededor de su media (redondeada). */
function around(rng: Rng, mean: number): number {
  if (mean <= 0) return 0;
  return mean < 8 ? rng.poisson(mean) : Math.max(0, Math.round(mean * rng.range(0.8, 1.2)));
}

const WIDE: ReadonlySet<Position> = new Set(["LB", "RB", "LM", "RM", "LW", "RW"]);

/** Atributos físicos que usa el modelo (1–20); `aerial` combina cabeza y salto. */
export interface PhysicalInput {
  pace: number;
  agility: number;
  stamina: number;
  workRate: number;
  naturalFitness: number;
  aerial: number;
}

export const physicalOf = (p: Player): PhysicalInput => ({
  pace: p.physical.pace, agility: p.physical.agility, stamina: p.physical.stamina, workRate: p.mental.workRate, naturalFitness: p.physical.naturalFitness,
  aerial: (p.technical.heading + p.physical.jumping) / 2,
});

/**
 * Rendimiento físico de un partido. `intensity` = media de presión y ritmo de su equipo (0..1).
 * Escribe en `d` la distancia, la alta intensidad, los sprints, la velocidad punta y el bajón.
 */
export function addPhysical(rng: Rng, d: PlayerDetail, role: Position, a: PhysicalInput, minutes: number, intensity: number): void {
  const base = PHYSICAL_BASE[role];
  const f = minutes / 90;
  const t = intensity - 0.5;
  const k = PHYSICAL_K;
  const dist = base.distance * f * (1 + k.distance.workRate * (a.workRate - 12) + k.distance.stamina * (a.stamina - 12) + k.distance.naturalFitness * (a.naturalFitness - 12) + PHYSICAL_TACTIC.distance * t);
  d.distance += Math.round(dist * rng.range(0.96, 1.04));
  const hsr = base.hsr * f * Math.max(0.3, 1 + k.hsr.pace * (a.pace - 12) + k.hsr.workRate * (a.workRate - 12) + PHYSICAL_TACTIC.hsr * t);
  const hsrM = Math.round(hsr * rng.range(0.88, 1.12));
  d.hsrDistance += hsrM;
  d.hsrRuns += Math.round(hsrM / HSR_RUN_M);
  const sprint = base.sprint * f * Math.max(0.2, 1 + k.sprint.pace * (a.pace - 12) + k.sprint.workRate * (a.workRate - 12));
  const sprints = around(rng, sprint / SPRINT_RUN_M);
  const sprintM = Math.round(sprints * SPRINT_RUN_M * rng.range(0.85, 1.15));
  d.sprints += sprints;
  d.sprintDistance += sprintM;
  const top = TOP_SPEED.base + TOP_SPEED.pace * a.pace + TOP_SPEED.agility * a.agility + (role === "GK" ? TOP_SPEED.gk : 0) + rng.range(-TOP_SPEED.noise, TOP_SPEED.noise);
  d.topSpeed += Math.round(top * 10);
  // Duelos aéreos de balones largos y saques.
  const duels = around(rng, AERIAL_DUELS[role] * f * (0.7 + a.aerial / 40));
  const won = Math.round(duels * Math.max(AERIAL_WIN.min, Math.min(AERIAL_WIN.max, AERIAL_WIN.base + AERIAL_WIN.perPoint * (a.aerial - 12))));
  d.aerialsWon += won;
  d.aerialsLost += duels - won;
  d.timed++;
  if (minutes >= FULL_MATCH_MINUTES) {
    // Bajón: los que tienen menos resistencia sprintan menos tras el descanso (puede ser negativo).
    const drop = SECOND_HALF_DROP.base - SECOND_HALF_DROP.stamina * (a.stamina - 12) - SECOND_HALF_DROP.naturalFitness * (a.naturalFitness - 12)
      + rng.range(-SECOND_HALF_DROP.noise, SECOND_HALF_DROP.noise);
    const s1 = Math.round(sprints / (2 - drop));
    const m1 = Math.round(sprintM / (2 - drop));
    d.fullSprints1 += s1;
    d.fullSprints2 += sprints - s1;
    d.fullSprintDist1 += m1;
    d.fullSprintDist2 += sprintM - m1;
  }
}

/**
 * Estima el detalle de un partido del motor rápido.
 * @param oppGoals goles que encajó su equipo (para el portero).
 * @param oppXg goles esperados del rival (para las paradas del portero).
 */
export function quickDetail(
  rng: Rng, p: Player, minutes: number, goals: number, assists: number, oppGoals: number, oppXg: number, intensity: number,
): PlayerDetail {
  const line = POSITION_LINE[p.position];
  const base = QUICK_DETAIL[line];
  const t = p.technical;
  const m = p.mental;
  const ph = p.physical;
  const f = minutes / 90;
  const d = emptyDetail();
  d.passes = around(rng, base.passes * f * Math.sqrt(t.shortPassing / 12));
  const ok = clamp(QUICK_PASS_OK.base + QUICK_PASS_OK.perPoint * (t.shortPassing - 12), QUICK_PASS_OK.min, QUICK_PASS_OK.max);
  d.passesOk = Math.min(d.passes, Math.round(d.passes * ok));
  d.keyPasses = Math.max(assists, around(rng, base.keyPasses * f * Math.pow((m.vision + t.shortPassing) / 24, 1.5)));
  d.dribbles = around(rng, base.dribbles * f * Math.pow(t.dribbling / 12, 1.6));
  d.tackles = around(rng, base.tackles * f * (t.tackling / 12));
  d.interceptions = around(rng, base.interceptions * f * ((m.anticipation + m.positioning) / 24));
  d.shots = Math.max(goals, around(rng, base.shots * f * Math.pow((t.finishing + m.offTheBall) / 24, 1.2)));
  const onTarget = clamp(QUICK_ON_TARGET.base + QUICK_ON_TARGET.perPoint * (t.finishing - 12), 0.2, 0.6);
  d.onTarget = clamp(Math.round(d.shots * onTarget), goals, d.shots);
  d.xg = Math.round(d.shots * QUICK_XG_PER_SHOT * Math.sqrt(t.finishing / 12) * 100);
  d.crosses = around(rng, base.crosses * f * (WIDE.has(p.position) ? QUICK_WIDE_CROSSES : 1) * (t.crossing / 12));
  d.crossesOk = Math.min(d.crosses, Math.round(d.crosses * clamp(QUICK_CROSS_OK.base + QUICK_CROSS_OK.perPoint * (t.crossing - 12), 0.1, 0.5)));
  const aerials = around(rng, base.aerials * f * ((t.heading + ph.jumping) / 24));
  const won = clamp(QUICK_AERIAL_WON.base + QUICK_AERIAL_WON.perPoint * ((t.heading + ph.jumping) / 2 - 12), 0.15, 0.85);
  d.aerialsWon = Math.round(aerials * won);
  d.aerialsLost = aerials - d.aerialsWon;
  d.fouls = around(rng, base.fouls * f * (0.6 + m.aggression / 20));
  d.fouled = around(rng, base.fouled * f * (0.6 + t.dribbling / 20));
  d.clearances = around(rng, base.clearances * f * ((m.positioning + t.heading) / 24));
  d.blocks = around(rng, base.blocks * f * (m.bravery / 12));
  if (line === "GK") {
    d.conceded = oppGoals;
    d.saves = around(rng, oppXg * QUICK_SAVES_PER_XG * f);
  }
  addPhysical(rng, d, p.position, physicalOf(p), minutes, intensity);
  return d;
}
