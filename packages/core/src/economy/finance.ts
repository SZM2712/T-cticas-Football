// Finanzas de los clubes (Fase 6): ingresos y gastos mensuales, pagos aplazados de traspasos,
// presupuestos de cada temporada y fair play financiero. Solo clubes de las ligas jugables:
// los clubes en sombra no tienen contabilidad.

import {
  BUDGET_FROM_BALANCE, BUDGET_FROM_REVENUE, FFP_DEBT_SHARE, FFP_WAGE_SHARE, INCOME_MOOD, OPEX_FIXED, OPEX_VARIABLE, COST_BASE_ADJUST, SPENDING_PROFILES, REVENUE_PER_POSITION, REVENUE_PROMOTION,
  REVENUE_RELEGATION, WAGE_BASE, WAGE_MIN, WAGE_PER_LEVEL, WAGE_REVENUE_EXP,
} from "../config/economy";
import type { Club, Player, World } from "../types/domain";
import type { SpendingProfile } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { fnv1a32 } from "../rng/hash";
import { clamp, round } from "../util/math";
import { commercialIncome, COMMERCIAL_SHARE } from "./commercial";
import { book } from "./state";

/** Escala salarial de un club para un jugador de ese nivel (salario semanal, €). */
export function wageScale(level: number, club: Club): number {
  const factor = Math.pow(Math.max(1, club.finances.revenue) / 100, WAGE_REVENUE_EXP);
  return Math.max(WAGE_MIN, Math.round((WAGE_BASE * Math.exp((level - 8) * WAGE_PER_LEVEL) * factor) / 50) * 50);
}

/** Parte del salario semanal de un jugador que paga cada club (cesiones incluidas). */
export function wageShareOf(p: Player, club: ClubId): number {
  const c = p.contract;
  if (!c) return 0;
  if (c.loan) {
    if (p.clubId === club) return c.wage * c.loan.wageShare;
    if (c.clubId === club) return c.wage * (1 - c.loan.wageShare);
    return 0;
  }
  return c.clubId === club ? c.wage : 0;
}

/** Masa salarial semanal de un club (sus contratos y los cedidos que tiene). */
export function wageBill(world: World, club: ClubId): number {
  let sum = 0;
  const seen = new Set<string>();
  for (const id of world.clubs[club]?.squad ?? []) {
    const p = world.players[id];
    if (!p) continue;
    seen.add(id);
    sum += wageShareOf(p, club);
  }
  // Cedidos a otros clubes: el propietario sigue pagando su parte.
  for (const p of loanedOut(world, club)) if (!seen.has(p.id)) sum += wageShareOf(p, club);
  return Math.round(sum);
}

const loanIndex = new WeakMap<World, { day: number; size: number; byOwner: Map<string, Player[]> }>();

/** Jugadores con contrato de este club cedidos en otro (índice del día). */
export function loanedOut(world: World, club: ClubId): Player[] {
  let idx = loanIndex.get(world);
  const size = world.economy.transfers.length;
  if (!idx || idx.day !== world.meta.today || idx.size !== size) {
    const byOwner = new Map<string, Player[]>();
    for (const t of world.economy.transfers) {
      if (t.kind !== "loan" || !t.from) continue;
      const p = world.players[t.player];
      if (!p?.contract?.loan || p.contract.clubId !== t.from || p.clubId === t.from) continue;
      const list = byOwner.get(t.from) ?? [];
      if (!list.includes(p)) list.push(p);
      byOwner.set(t.from, list);
    }
    loanIndex.set(world, (idx = { day: world.meta.today, size, byOwner }));
  }
  return idx.byOwner.get(club) ?? [];
}

/** Ánimo medio de la afición (ponderado por tamaño de cada segmento), −1..1. */
export function fanMood(club: Club): number {
  let w = 0;
  let m = 0;
  for (const seg of Object.values(club.fanBase)) {
    w += seg.size;
    m += seg.size * seg.mood;
  }
  return w ? m / w : 0;
}

/** Clubes con contabilidad: los de las ligas jugables. */
export function accountedClubs(world: World): Club[] {
  return Object.keys(world.clubs).sort().map((id) => world.clubs[id]!).filter((c) => c.leagueId);
}

/** Perfil de gasto estable de un club del juego (un club humano no tiene: decide su técnico). */
export function spendingProfile(world: World, club: ClubId): SpendingProfile {
  if (world.dressing[club]) return "normal";
  const roll = (fnv1a32(`spend/${club}`) % 1000) / 1000;
  return roll < SPENDING_PROFILES.prudent.weight ? "prudent" : roll < SPENDING_PROFILES.prudent.weight + SPENDING_PROFILES.normal.weight ? "normal" : "reckless";
}

/** Estructura de costes del club (M€): al principio, sus ingresos. */
export function costBaseOf(world: World, c: Club): number {
  const a = world.economy.accounts[c.id];
  return a?.costBase ?? c.finances.revenue;
}

/** Cierre del mes: ingresos, salarios y gastos de funcionamiento de cada club. Devuelve el resultado operativo. */
export function monthlyFinances(world: World, day: GameDay): Map<ClubId, number> {
  const out = new Map<ClubId, number>();
  for (const c of accountedClubs(world)) {
    const before = c.finances.balance;
    const revenue = c.finances.revenue * 1e6;
    const managed = !!world.dressing[c.id];
    // El negocio de un club dirigido por un humano depende de su estrategia; el resto, de la base.
    const base = (revenue / 12) * (managed ? 1 - COMMERCIAL_SHARE : 1) * (1 + INCOME_MOOD * fanMood(c));
    book(world, c.id, day, "income", base);
    if (managed) book(world, c.id, day, "income", commercialIncome(world, c.id, day));
    book(world, c.id, day, "wages", -(wageBill(world, c.id) * 52) / 12);
    book(world, c.id, day, "operations", -(costBaseOf(world, c) * 1e6 * OPEX_FIXED + revenue * OPEX_VARIABLE) / 12);
    out.set(c.id, c.finances.balance - before);
  }
  return out;
}

/** Plazos de traspasos que vencen hoy: paga el comprador al vendedor. */
export function payInstallments(world: World, day: GameDay): void {
  for (const t of world.economy.transfers) {
    for (const i of t.installments) {
      if (i.paid || i.day > day) continue;
      i.paid = true;
      book(world, t.to, day, "installment", -i.amount);
      if (t.from) book(world, t.from, day, "installment", i.amount);
    }
  }
}

/** Deuda pendiente de pagos aplazados de un club. */
export function pendingDebt(world: World, club: ClubId): number {
  let sum = 0;
  for (const t of world.economy.transfers) if (t.to === club) for (const i of t.installments) if (!i.paid) sum += i.amount;
  return sum;
}

/** Margen salarial semanal que le deja el fair play financiero. */
export function wageRoom(world: World, club: ClubId): number {
  const c = world.clubs[club]!;
  const share = FFP_WAGE_SHARE + SPENDING_PROFILES[spendingProfile(world, club)].wage;
  return Math.max(0, Math.round((c.finances.revenue * 1e6 * share) / 52 - wageBill(world, club)));
}

/** ¿Puede gastar `fee` sin pasarse del presupuesto ni de la deuda máxima? */
export function canAfford(world: World, club: ClubId, fee: number, upfront: number): boolean {
  const c = world.clubs[club]!;
  const debtCap = -c.finances.revenue * 1e6 * FFP_DEBT_SHARE;
  return fee <= c.finances.transferBudget && c.finances.balance - upfront - pendingDebt(world, club) - (fee - upfront) >= debtCap;
}

/** Presupuestos de la temporada: fichajes (saldo y ingresos) y salarios (fair play). */
export function setBudgets(world: World): void {
  for (const c of accountedClubs(world)) {
    const revenue = c.finances.revenue * 1e6;
    const boost = world.economy.boards[c.id]?.project?.budgetBoost ?? 0;
    const free = Math.max(0, c.finances.balance - pendingDebt(world, c.id));
    const profile = SPENDING_PROFILES[spendingProfile(world, c.id)];
    c.finances.transferBudget = Math.round((free * BUDGET_FROM_BALANCE + revenue * BUDGET_FROM_REVENUE) * profile.budget + boost);
    c.finances.wageBudget = Math.round((revenue * (FFP_WAGE_SHARE + profile.wage)) / 52);
  }
}

/** Ingresos de la temporada siguiente: ascenso o descenso y puesto frente a lo esperado. */
export function updateRevenues(world: World, promoted: ReadonlySet<string>, relegated: ReadonlySet<string>, positions: ReadonlyMap<string, number>): void {
  for (const c of accountedClubs(world)) {
    let g = 0;
    if (promoted.has(c.id)) g += REVENUE_PROMOTION;
    if (relegated.has(c.id)) g += REVENUE_RELEGATION;
    const pos = positions.get(c.id);
    const exp = world.economy.expected[c.id];
    if (pos !== undefined && exp !== undefined) g += REVENUE_PER_POSITION * clamp(exp - pos, -10, 10);
    // La estructura de costes sigue a los ingresos con retraso (lo de este año aún no se ha recortado).
    const a = (world.economy.accounts[c.id] ??= { debt: 0, arrears: 0, cashFlow: 0, profit: 0, amortization: 0, interest: 0, stress: "ok", crisisMonths: 0 });
    const base = a.costBase ?? c.finances.revenue;
    a.costBase = round(base + COST_BASE_ADJUST * (c.finances.revenue - base), 2);
    c.finances.revenue = round(Math.max(0.5, c.finances.revenue * (1 + g)), 2);
  }
}
