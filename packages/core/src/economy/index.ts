// Ciclo de la economía (Fase 6A): cada día (plazos, mercado, negociaciones, directiva), cada mes
// (finanzas, cuentas, inversiones, patrocinio) y en el cambio de temporada (bonus, contratos,
// cesiones, subidas, ingresos, objetivos y presupuestos).

import { expireRenewals } from "./renewal";
import { dateOf } from "../time/calendar";
import type { SeasonRecord, World } from "../types/domain";
import type { ClubId, GameDay } from "../types/ids";
import { monthlyAccounts } from "./accounts";
import { monthlyInvestments, reviewBoards, seasonObjectives, seasonReview, setExpectations } from "./board";
import { careerSeasonEnd, dailyCareers } from "./career";
import { weeklyClimate } from "./climate";
import { dailyAnalytics } from "./analytics";
import { refreshSponsorOffers } from "./commercial";
import { applyRaises, endLoans, expireContracts, loanAppsMet, payBonuses, retireFreeAgents, shieldClauses, warnExpiries } from "./contracts";
import { accountedClubs, monthlyFinances, payInstallments, setBudgets, updateRevenues } from "./finance";
import { dailyMarket, windowEnd, windowOf } from "./market";
import { fillSquadGaps } from "../development/season";
import { processNegotiations } from "./negotiation";
import { dailyAssistants } from "./delegation";
import { seasonReputations } from "./reputation";

/** Día de la economía. */
export function dailyEconomy(world: World, day: GameDay): void {
  if (!Object.keys(world.economy.expected).length) setExpectations(world);
  if (!world.economy.population) world.economy.population = Object.values(world.players).filter((p) => !p.retired).length;
  payInstallments(world, day);
  if (dateOf(day).d === 1) {
    const opening = new Map(accountedClubs(world).map((c) => [c.id, c.finances.balance] as const));
    const operating = monthlyFinances(world, day);
    monthlyAccounts(world, day, operating, opening);
    monthlyInvestments(world);
    for (const club of Object.keys(world.dressing).sort() as ClubId[]) refreshSponsorOffers(world, club, day);
  }
  warnExpiries(world, day);
  dailyMarket(world, day);
  // Cierre de la ventana de verano: los huecos que quedan se tapan con libres y, solo entonces,
  // los libres que nadie ha querido dejan el fútbol profesional (cuentan como bajas del relevo).
  if (windowOf(day) === 0 && windowEnd(day) === day) {
    fillSquadGaps(world, day);
    retireFreeAgents(world, day);
  }
  dailyAssistants(world, day);
  processNegotiations(world, day);
  expireRenewals(world, day);
  if (day % 7 === 3) weeklyClimate(world, day);
  reviewBoards(world, day);
  dailyCareers(world, day);
  dailyAnalytics(world, day);
}

/** Antes de cerrar la temporada (con las estadísticas aún vivas): bonus, cedidos y vencimientos. */
export function economyBeforeClose(world: World, season: number, day: GameDay): Set<string> {
  payBonuses(world, season, day);
  const appsMet = loanAppsMet(world, season);
  expireContracts(world, season, day);
  shieldClauses(world, season, day);
  return appsMet;
}

/** Puestos finales de liga de la temporada que acaba (1 = campeón). */
function finalPositions(world: World, season: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const comp of Object.values(world.competitions)) {
    if (comp.kind !== "league" || comp.season !== season || !comp.ranking) continue;
    comp.ranking.forEach((team, i) => out.set(team, i + 1));
  }
  return out;
}

/** Después de cerrar la temporada: cesiones, subidas, ingresos y balance de la directiva. */
export function economyAfterClose(world: World, season: number, record: SeasonRecord, day: GameDay, appsMet: ReadonlySet<string>): void {
  const promoted = new Set<string>(Object.values(record.promoted).flat() as string[]);
  const relegated = new Set<string>(Object.values(record.relegated).flat() as string[]);
  const positions = finalPositions(world, season);
  const champions = new Set<string>([...positions].filter(([, p]) => p === 1).map(([c]) => c));
  endLoans(world, season, day, relegated, appsMet);
  applyRaises(world, promoted, relegated);
  updateRevenues(world, promoted, relegated, positions);
  seasonReview(world, positions, champions, day);
  seasonReputations(world, positions, champions, promoted, relegated, day);
  careerSeasonEnd(world, relegated, day);
}

/** Temporada nueva: puestos esperados, objetivos de las directivas y presupuestos. */
export function economySeasonStart(world: World): void {
  setExpectations(world);
  seasonObjectives(world);
  setBudgets(world);
}
