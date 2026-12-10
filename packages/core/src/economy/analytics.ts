// Departamento de análisis (decisión del usuario, Fase 6A): su nivel decide la profundidad de los
// tableros (equipo, jugadores, partido, economía, ventas y administración). Parte del tamaño del
// club y se puede mejorar invirtiendo: cuesta dinero y tarda en estar listo. Deja evento y correo.

import { ANALYTICS_TIERS, ANALYTICS_UPGRADE } from "../config/economy";
import { notify } from "../social/store";
import type { World } from "../types/domain";
import { ANALYTICS_LEVELS, type AnalyticsTier } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { book } from "./state";

export const tierRank = (t: AnalyticsTier): number => ANALYTICS_LEVELS.indexOf(t);

/** Nivel que da el tamaño del club (sus ingresos anuales). */
export function sizeTier(world: World, club: ClubId): AnalyticsTier {
  const revenue = world.clubs[club]?.finances.revenue ?? 0;
  let tier: AnalyticsTier = "basic";
  for (const t of ANALYTICS_LEVELS) if (revenue >= ANALYTICS_TIERS[t]) tier = t;
  return tier;
}

/** Nivel efectivo: el mayor entre el del tamaño y el conseguido invirtiendo. */
export function analyticsTier(world: World, club: ClubId): AnalyticsTier {
  const size = sizeTier(world, club);
  const invested = world.economy.analytics[club]?.invested ?? "basic";
  return tierRank(invested) > tierRank(size) ? invested : size;
}

/** Siguiente nivel al que se puede subir (o nada si ya es élite o hay una obra en curso). */
export function nextAnalyticsTier(world: World, club: ClubId): Exclude<AnalyticsTier, "basic"> | undefined {
  if (world.economy.analytics[club]?.building) return undefined;
  const next = ANALYTICS_LEVELS[tierRank(analyticsTier(world, club)) + 1];
  return next && next !== "basic" ? next : undefined;
}

/** Encarga la mejora del departamento: se paga de la caja y estará lista en unas semanas. */
export function upgradeAnalytics(world: World, club: ClubId, day: GameDay): string | undefined {
  const c = world.clubs[club];
  if (!c) return "error.unknownTeam";
  if (world.economy.analytics[club]?.building) return "error.alreadyBuilding";
  const next = nextAnalyticsTier(world, club);
  if (!next) return "error.maxLevel";
  const { cost, days } = ANALYTICS_UPGRADE[next];
  const eur = Math.round(cost * 1e6);
  if (c.finances.balance < eur) return "error.noMoney";
  book(world, club, day, "analytics", -eur);
  const dep = (world.economy.analytics[club] ??= { invested: "basic" });
  dep.building = { tier: next, ready: (day + days) as GameDay };
  world.events.push({ day, type: "club.analyticsOrdered", data: { club, tier: next, cost: eur } });
  return undefined;
}

/** Cada día: las mejoras que terminan pasan a estar en uso. */
export function dailyAnalytics(world: World, day: GameDay): void {
  for (const club of Object.keys(world.economy.analytics).sort() as ClubId[]) {
    const dep = world.economy.analytics[club]!;
    if (!dep.building || dep.building.ready > day) continue;
    dep.invested = dep.building.tier;
    delete dep.building;
    world.events.push({ day, type: "club.analyticsReady", data: { club, tier: dep.invested } });
    if (world.dressing[club]) notify(world, day, club, "analyticsReady");
  }
}
