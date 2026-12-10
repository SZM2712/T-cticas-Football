// Contratos a lo largo de la temporada (Fase 6): bonus, fin de cesiones (opción y obligación de
// compra), vencimientos con renovación o salida libre, subidas y rebajas por ascenso o descenso,
// y retirada de los agentes libres que nadie ficha.

import { AI_RELEASE_MULT, CLAUSE_SHIELD, EXPIRY_WARN_DAYS, FREE_AGENT_CAP_PER_CLUB, FREE_AGENT_FADE_AGE, FREE_AGENT_FADE_DAYS, FREE_AGENT_RETIRE_AGE, RENEW_P, RENEW_RAISE } from "../config/economy";
import { abilityAt } from "../match/lineup";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { notify } from "../social/store";
import { ageOn, dayOf } from "../time/calendar";
import type { Player, World } from "../types/domain";
import type { ClubId, GameDay } from "../types/ids";
import { worldRng } from "../world/rng";
import { wageRoom, wageScale } from "./finance";
import { book } from "./state";
import { executeTransfer, joinSquad, leaveSquad } from "./transfers";

/** Goles y partidos de un jugador en la temporada con su club (todas las competiciones). */
function seasonStats(world: World, p: Player, club: ClubId): { goals: number; apps: number } {
  let goals = 0;
  let apps = 0;
  for (const comp of Object.keys(world.stats).sort()) {
    const st = world.stats[comp]![p.id];
    if (!st || st.team !== club) continue;
    goals += st.goals;
    apps += st.apps;
  }
  return { goals, apps };
}

/** Campeón de la liga de un club en la temporada que acaba. */
function wonLeague(world: World, club: ClubId, season: number): boolean {
  return Object.values(world.competitions).some((c) => c.kind === "league" && c.season === season && c.winner === club);
}

/** Bonus por objetivos al acabar la temporada (antes de archivar las estadísticas). */
export function payBonuses(world: World, season: number, day: GameDay): void {
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    const c = p.contract;
    if (!c?.clauses?.bonuses?.length || !p.clubId) continue;
    const st = seasonStats(world, p, p.clubId);
    for (const b of c.clauses.bonuses) {
      const met = b.kind === "goals" ? st.goals >= b.threshold : b.kind === "apps" ? st.apps >= b.threshold : wonLeague(world, p.clubId, season);
      if (met) book(world, c.clubId, day, "bonus", -b.amount);
    }
  }
}

/** Partidos oficiales que jugó su club en la temporada (para la obligación de compra). */
function clubMatches(world: World, club: ClubId, season: number): number {
  let n = 0;
  for (const m of Object.values(world.matches)) {
    if (!m.result || (m.home !== club && m.away !== club)) continue;
    const comp = world.competitions[m.competitionId];
    if (comp && comp.season === season && comp.kind !== "friendly") n++;
  }
  return n;
}

/** Fin de las cesiones: obligación de compra si se cumple, opción si interesa, o vuelta a casa. */
/** Cedidos que han jugado al menos la mitad de los partidos (se calcula antes de archivar estadísticas). */
export function loanAppsMet(world: World, season: number): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    if (!p.contract?.loan || !p.clubId) continue;
    if (seasonStats(world, p, p.clubId).apps >= 0.5 * Math.max(1, clubMatches(world, p.clubId, season))) out.add(id);
  }
  return out;
}

export function endLoans(world: World, season: number, day: GameDay, relegated: ReadonlySet<string>, appsMet: ReadonlySet<string>): void {
  const rng = worldRng(world).fork(`market/loans/${season}`);
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    const loan = p.contract?.loan;
    if (!loan || loan.until > day || !p.clubId) continue;
    const borrower = p.clubId;
    const owner = loan.owner;
    let buy: number | undefined;
    if (loan.obligation) {
      const met = loan.obligation.condition === "survive" ? !relegated.has(borrower) : appsMet.has(p.id);
      if (met) buy = loan.obligation.amount;
    }
    // Opción de compra: la IA la ejecuta si el jugador le sirve; un humano decide con un comando.
    if (buy === undefined && loan.option !== undefined && !world.dressing[borrower]) {
      const club = world.clubs[borrower]!;
      if (abilityAt(p, p.position) >= club.quality - 0.3 && loan.option <= club.finances.transferBudget && rng.chance(0.7)) buy = loan.option;
    }
    delete p.contract!.loan;
    if (buy !== undefined) {
      const wage = Math.max(p.contract!.wage, wageScale(currentAbility(p), world.clubs[borrower]!));
      executeTransfer(world, {
        player: p, from: owner, to: borrower, kind: "loanPurchase", day,
        terms: { fee: buy, installments: 1, sellOnPct: 0 },
        personal: { wage, years: 3, role: p.contract!.squadStatus, clauses: {} },
      });
    } else {
      leaveSquad(world, p);
      joinSquad(world, p, owner, day);
      world.events.push({ day, type: "market.loanReturn", data: { player: p.id, from: borrower, to: owner } });
    }
  }
}

/** Utilidad de un jugador para su club de la IA: núcleo, útil o de relleno. */
function usefulness(world: World, p: Player, club: ClubId): keyof typeof RENEW_P {
  const squad = world.clubs[club]!.squad.map((id) => world.players[id]!).filter(Boolean);
  const rank = squad.filter((q) => currentAbility(q) > currentAbility(p)).length;
  const age = ageOn(p.birthDay, world.meta.today);
  if (rank < 14) return "core";
  if (rank < 22 || age <= 21) return "useful";
  return "fringe";
}

/**
 * Vencimientos del 30 de junio: la IA renueva a quien le sirve y deja libres a los demás; en un
 * club dirigido por un humano, quien no ha renovado se va libre.
 */
export function expireContracts(world: World, season: number, day: GameDay): void {
  const rng = worldRng(world).fork(`market/expiry/${season}`);
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    const c = p.contract;
    if (!c || c.loan || c.expires > day || !p.clubId) continue;
    const club = world.clubs[c.clubId];
    if (!club) continue;
    const age = ageOn(p.birthDay, day);
    const managed = !!world.dressing[c.clubId];
    let renew = false;
    // Con las cuentas tensas solo se renueva al núcleo, y sin subida: no hay con qué pagarla.
    const strained = (world.economy.accounts[club.id]?.stress ?? "ok") !== "ok";
    if (!managed) {
      const u = usefulness(world, p, c.clubId);
      renew = rng.chance(age >= 34 ? 0.1 : RENEW_P[u]) && (!strained || u === "core");
    }
    if (renew) {
      const years = age >= 31 ? 1 : age >= 27 ? 2 : 3;
      const raised = Math.round(Math.max(c.wage * (1 + RENEW_RAISE), wageScale(currentAbility(p), club) * 0.9));
      if (!strained && raised - c.wage <= wageRoom(world, club.id)) c.wage = raised;
      c.expires = dayOf(season + years, 6, 30);
      c.signed = day;
    } else {
      leaveSquad(world, p);
      p.contract = null;
      world.events.push({ day, type: "market.freeAgent", data: { player: p.id, from: club.id } });
      if (managed) notify(world, day, club.id, "contractEnded", { player: p.id });
    }
  }
}

/**
 * Blindaje (30 de junio, antes de abrir el mercado): la IA renueva a quien ha crecido tanto que su
 * cláusula se ha quedado por debajo de su valor, como hacen los clubes con sus revelaciones. Sube
 * la cláusula, el sueldo y, si es joven, alarga el contrato, siempre que pueda pagarlo. En un club
 * humano decide el humano.
 */
export function shieldClauses(world: World, season: number, day: GameDay): void {
  const rng = worldRng(world).fork(`market/shield/${season}`);
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    const c = p.contract;
    const clause = c?.clauses?.releaseClause;
    if (!c || c.loan || !clause || !p.clubId || world.dressing[c.clubId]) continue;
    const club = world.clubs[c.clubId];
    if (!club) continue;
    const value = marketValue(p, day);
    if (clause.amount >= value * CLAUSE_SHIELD.below) continue;
    // Solo blinda quien puede pagarlo: con las cuentas tensas, o si el aumento no cabe en su margen
    // salarial, el club no renueva y se arriesga a perderlo por la cláusula.
    const wage = Math.round(Math.max(c.wage * (1 + RENEW_RAISE), wageScale(currentAbility(p), club) * 0.9));
    if ((world.economy.accounts[club.id]?.stress ?? "ok") !== "ok" || wage - c.wage > wageRoom(world, club.id)) continue;
    clause.amount = Math.round((value * rng.range(AI_RELEASE_MULT[0], AI_RELEASE_MULT[1])) / 100_000) * 100_000;
    c.wage = wage;
    if (ageOn(p.birthDay, day) <= CLAUSE_SHIELD.extendUpToAge) c.expires = Math.max(c.expires, dayOf(season + 1 + CLAUSE_SHIELD.years, 6, 30)) as GameDay;
    c.signed = day;
    world.events.push({ day, type: "market.renewal", data: { player: p.id, club: club.id, clause: clause.amount } });
  }
}

/** Subidas anuales y por ascenso, rebajas por descenso (al empezar la temporada). */
export function applyRaises(world: World, promoted: ReadonlySet<string>, relegated: ReadonlySet<string>): void {
  for (const id of Object.keys(world.players).sort()) {
    const c = world.players[id]!.contract;
    const r = c?.clauses?.raises;
    if (!c || !r) continue;
    let k = 1 + (r.yearly ?? 0);
    if (promoted.has(c.clubId)) k *= 1 + (r.promotion ?? 0);
    if (relegated.has(c.clubId)) k *= 1 - (r.relegationCut ?? 0);
    c.wage = Math.round(c.wage * k);
  }
}

/**
 * Agentes libres al cerrar la ventana de verano (cuando el mercado ya ha tenido ocasión de
 * ficharlos): los mayores se retiran y quien lleva una temporada entera
 * sin club (desde FREE_AGENT_FADE_AGE) se va al fútbol de categorías que el juego no simula.
 */
export function retireFreeAgents(world: World, day: GameDay): void {
  const since = world.economy.freeSince;
  for (const id of Object.keys(since).sort()) if (world.players[id]?.contract || world.players[id]?.retired) delete since[id];
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    if (p.retired || p.clubId || p.contract) continue;
    const age = ageOn(p.birthDay, day);
    const first = since[id];
    const faded = first !== undefined && day - first >= FREE_AGENT_FADE_DAYS && age >= FREE_AGENT_FADE_AGE;
    if (age >= FREE_AGENT_RETIRE_AGE || currentAbility(p) < 6 || faded) {
      p.retired = true;
      delete since[id];
      world.events.push({ day, type: "player.retired", data: { player: p.id, age, reason: faded ? "lowerLeague" : "noClub" } });
    } else since[id] ??= day;
  }
  // Tope de la bolsa: lo que sobra (primero los mayores y peores) deja el fútbol profesional.
  const cap = Math.round(FREE_AGENT_CAP_PER_CLUB * Object.values(world.clubs).filter((c) => c.leagueId).length);
  const pool = Object.keys(world.players).sort().map((id) => world.players[id]!).filter((p) => !p.retired && !p.clubId && !p.contract);
  if (pool.length <= cap) return;
  const keep = (p: Player) => currentAbility(p) - 0.4 * Math.max(0, ageOn(p.birthDay, day) - 22);
  pool.sort((a, b) => keep(a) - keep(b) || a.id.localeCompare(b.id));
  for (const p of pool.slice(0, pool.length - cap)) {
    p.retired = true;
    delete since[p.id];
    world.events.push({ day, type: "player.retired", data: { player: p.id, age: ageOn(p.birthDay, day), reason: "lowerLeague" } });
  }
}

/** Avisos de fin de contrato a los clubes dirigidos por humanos (a 6 meses y a 1 mes). */
export function warnExpiries(world: World, day: GameDay): void {
  for (const club of Object.keys(world.dressing).sort() as ClubId[]) {
    for (const id of world.clubs[club]?.squad ?? []) {
      const c = world.players[id]?.contract;
      if (!c || c.clubId !== club) continue;
      if (EXPIRY_WARN_DAYS.includes(c.expires - day)) notify(world, day, club, "contractExpiring", { player: id as never });
    }
  }
}
