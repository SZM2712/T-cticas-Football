// Representantes (Fase 6A, DISEÑO §11.8): personalidad, comisión y memoria de su trato con cada
// club. Se crean al primer uso (no cambian el mundo de referencia) y cada jugador tiene el suyo,
// asignado de forma estable por su id (preferiblemente uno de su país).
// También la adaptación del recién llegado: idioma, país y carácter.

import {
  AGENT_COMMISSION, AGENT_SWAY, AGENTS_POOL, SETTLE_DAYS, SETTLE_FIT,
} from "../config/economy";
import { generateName, pickCulture } from "../gen/names";
import { fnv1a32 } from "../rng/hash";
import type { Player, World } from "../types/domain";
import type { Agent } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";

const STYLES = ["aggressive", "cooperative", "opportunist"] as const;

const cache = new WeakMap<World, { all: Agent[]; byNation: Map<string, Agent[]> }>();

/** Crea la bolsa de representantes la primera vez que hace falta. */
function ensureAgents(world: World): Agent[] {
  const ids = Object.keys(world.economy.agents);
  if (ids.length) return ids.sort().map((id) => world.economy.agents[id]!);
  const rng = worldRng(world).fork("economy/agents");
  // Repartidos según la cantidad de jugadores de cada nación (los países grandes tienen más).
  const counts = new Map<string, number>();
  for (const p of Object.values(world.players)) counts.set(p.nationality, (counts.get(p.nationality) ?? 0) + 1);
  const nations = [...counts.keys()].sort();
  for (let i = 0; i < AGENTS_POOL; i++) {
    const nation = rng.weighted(nations, (n) => counts.get(n) ?? 0);
    const nat = world.nations[nation as never];
    const name = generateName(rng, pickCulture(rng, nat?.cultures ?? { es: 1 }));
    const a: Agent = {
      id: nextId<string>(world, "ag", 4), firstName: name.firstName, lastName: name.lastName, nation,
      greed: round(rng.range(0.1, 0.95), 3), style: rng.pick(STYLES),
    };
    world.economy.agents[a.id] = a;
  }
  return Object.keys(world.economy.agents).sort().map((id) => world.economy.agents[id]!);
}

/** Representante de un jugador (estable: mismo jugador, mismo representante). */
export function agentOf(world: World, p: Player): Agent {
  let c = cache.get(world);
  if (!c || c.all.length !== Object.keys(world.economy.agents).length || !c.all.length) {
    const all = ensureAgents(world);
    const byNation = new Map<string, Agent[]>();
    for (const a of all) byNation.set(a.nation, [...(byNation.get(a.nation) ?? []), a]);
    cache.set(world, (c = { all, byNation }));
  }
  const pool = c.byNation.get(p.nationality) ?? c.all;
  return pool[fnv1a32(p.id) % pool.length]!;
}

/** Comisión del representante sobre un traspaso (la paga el club comprador). */
export function commissionFor(world: World, p: Player, fee: number): number {
  const a = agentOf(world, p);
  return Math.round(fee * (AGENT_COMMISSION[0] + (AGENT_COMMISSION[1] - AGENT_COMMISSION[0]) * a.greed));
}

export function agentRelation(world: World, agent: string, club: ClubId): number {
  return world.economy.agentRelations[`${agent}|${club}`] ?? 0;
}

/** El representante recuerda cómo le trató un club. */
export function rememberAgent(world: World, p: Player, club: ClubId, delta: number): void {
  const a = agentOf(world, p);
  const key = `${a.id}|${club}`;
  world.economy.agentRelations[key] = round(clamp((world.economy.agentRelations[key] ?? 0) + delta, -1, 1), 3);
}

/** Lo que aconseja el representante: a favor de los clubes con los que se lleva bien. */
export function agentSway(world: World, p: Player, club: ClubId): number {
  return AGENT_SWAY * agentRelation(world, agentOf(world, p).id, club);
}

/** Días que tarda en adaptarse a su club actual. */
export function settleDays(world: World, p: Player): number {
  const club = p.clubId ? world.clubs[p.clubId] : undefined;
  if (!club) return SETTLE_DAYS.base;
  const langs = world.nations[club.nation]?.languages ?? [];
  const speaks = p.languages.some((l) => langs.includes(l.lang) && l.fluency >= 0.5);
  return SETTLE_DAYS.base + SETTLE_DAYS.adaptability * (1 - p.hidden.adaptability / 20)
    + (speaks ? 0 : SETTLE_DAYS.language) + (p.nationality === club.nation ? 0 : SETTLE_DAYS.country);
}

/** Adaptación 0..1 al club actual (1 = adaptado). */
export function settled(world: World, p: Player, day: GameDay): number {
  if (p.state.arrived === undefined) return 1;
  return clamp((day - p.state.arrived) / settleDays(world, p), 0, 1);
}

/** Penalización de encaje de un recién llegado (para el partido). */
export function settlePenalty(world: World, p: Player, day: GameDay): number {
  return SETTLE_FIT * (1 - settled(world, p, day));
}
