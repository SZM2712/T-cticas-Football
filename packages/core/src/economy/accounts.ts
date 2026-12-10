// Salud financiera (Fase 6A, DISEÑO §11.8): caja frente a resultado, deuda bancaria con
// intereses, amortización de fichajes, pagos atrasados, ventas forzadas e inyecciones de capital.
// Rentabilidad no es liquidez: un club puede ganar dinero en sus cuentas y no tener caja.

import {
  CAPITAL_INJECTION, CAPITAL_INJECTION_P, CASH_RESERVE, CRISIS_DEBT, DEBT_RATE, FFP_DEBT_SHARE, INCOME_MOOD, NORMAL_WAGE_SHARE, OPEX_FIXED, REPAY_SHARE, TIGHT_SALES,
} from "../config/economy";
import { currentAbility } from "../player/ability";
import { notify } from "../social/store";
import type { Player, World } from "../types/domain";
import type { ClubAccounts, CrisisCause } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { worldRng } from "../world/rng";
import { accountedClubs, costBaseOf, fanMood, spendingProfile, wageBill } from "./finance";
import { book } from "./state";

export function accountsOf(world: World, club: ClubId): ClubAccounts {
  return (world.economy.accounts[club] ??= { debt: 0, arrears: 0, cashFlow: 0, profit: 0, amortization: 0, interest: 0, stress: "ok", crisisMonths: 0 });
}

/** Amortización del mes de un club: lo que reparte el precio de cada fichaje que sigue en el club. */
export function monthlyAmortization(world: World, club: ClubId, day: GameDay): number {
  let sum = 0;
  for (const t of world.economy.transfers) {
    if (t.to !== club || !t.amortization || day > t.amortization.until) continue;
    const p = world.players[t.player];
    if (p?.contract?.clubId === club) sum += t.amortization.perMonth;
  }
  return sum;
}

/**
 * Cierre financiero del mes de cada club: se cubre la caja negativa con deuda (hasta el límite),
 * lo que no cabe queda como pago atrasado; se pagan intereses y se devuelve deuda si sobra caja.
 * En crisis: ventas forzadas, ningún presupuesto de fichajes y, a veces, una inyección de capital.
 */
export function monthlyAccounts(world: World, day: GameDay, operating: ReadonlyMap<ClubId, number>, opening: ReadonlyMap<ClubId, number>): void {
  for (const club of accountedClubs(world)) {
    const a = accountsOf(world, club.id);
    const revenue = club.finances.revenue * 1e6;
    const cap = revenue * FFP_DEBT_SHARE;
    // Intereses de la deuda viva.
    a.interest = Math.round((a.debt * DEBT_RATE) / 12);
    if (a.interest) book(world, club.id, day, "interest", -a.interest);
    // Pagos atrasados primero, luego la caja negativa: se cubre con deuda hasta el límite.
    if (club.finances.balance < 0) {
      const borrow = Math.max(0, Math.min(-club.finances.balance, cap - a.debt));
      if (borrow > 0) {
        a.debt += borrow;
        book(world, club.id, day, "loan", borrow);
      }
      a.arrears = Math.max(0, -club.finances.balance);
    } else {
      a.arrears = 0;
      // Devolver deuda con la caja que sobra del colchón.
      const spare = club.finances.balance - revenue * CASH_RESERVE;
      if (a.debt > 0 && spare > 0) {
        const pay = Math.min(a.debt, Math.round(spare * REPAY_SHARE));
        a.debt -= pay;
        book(world, club.id, day, "repayment", -pay);
      }
    }
    a.amortization = monthlyAmortization(world, club.id, day);
    a.profit = Math.round((operating.get(club.id) ?? 0) - a.amortization - a.interest);
    a.cashFlow = Math.round(club.finances.balance - (opening.get(club.id) ?? club.finances.balance));
    a.stress = a.arrears > 0 || a.debt >= cap * CRISIS_DEBT ? "crisis" : a.debt > cap * 0.7 || club.finances.balance < revenue * 0.02 ? "tight" : "ok";
    a.crisisMonths = a.stress === "crisis" ? a.crisisMonths + 1 : 0;
    if (a.crisisMonths === 1) diagnoseCrisis(world, club.id, day, a);
    if (a.stress !== "ok") crisisMeasures(world, club.id, day, a);
  }
}

/**
 * Diagnóstico de una crisis: qué parte del agujero (€/año) explica cada causa —salarios por encima
 * de lo normal, ingresos caídos con los costes de antes, fichajes netos del último año, intereses y
 * gastos de funcionamiento— y se queda con la mayor. Deja un evento para la prensa y la simulación.
 */
export function diagnoseCrisis(world: World, clubId: ClubId, day: GameDay, a: ClubAccounts): CrisisCause {
  const club = world.clubs[clubId]!;
  const revenue = club.finances.revenue * 1e6;
  let net = 0;
  for (const t of world.economy.transfers) {
    if (day - t.day > 365 || t.fee <= 0) continue;
    if (t.to === clubId) net += t.fee;
    if (t.from === clubId) net -= t.fee;
  }
  const parts: Record<CrisisCause, number> = {
    wages: wageBill(world, clubId) * 52 - revenue * NORMAL_WAGE_SHARE,
    revenueDrop: (costBaseOf(world, club) * 1e6 - revenue) * OPEX_FIXED,
    transfers: net,
    debt: a.debt * DEBT_RATE,
    // Afición descontenta: menos taquilla y menos ventas.
    fans: -INCOME_MOOD * fanMood(club) * revenue,
    // Sin una causa dominante: un club que vive al límite (margen estrecho de su estructura).
    thinMargin: revenue * 0.01,
  };
  const cause = (Object.keys(parts) as CrisisCause[]).sort((x, y) => parts[y] - parts[x] || x.localeCompare(y))[0]!;
  a.crisisCause = { cause, amount: Math.round(Math.max(0, parts[cause])), day };
  world.events.push({
    day, type: "club.crisis",
    data: { club: clubId, cause, profile: spendingProfile(world, clubId), ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v)])) },
  });
  return cause;
}

/** Medidas ante la falta de caja: se congela el mercado y se pone a la venta lo más caro. */
function crisisMeasures(world: World, clubId: ClubId, day: GameDay, a: ClubAccounts): void {
  const club = world.clubs[clubId]!;
  club.finances.transferBudget = 0;
  const earners = (): Player[] => {
    const squad = club.squad.map((id) => world.players[id]!).filter((p) => p?.contract?.clubId === clubId && !p.contract.loan);
    return squad.sort((x, y) => y.contract!.wage - x.contract!.wage || currentAbility(y) - currentAbility(x) || x.id.localeCompare(y.id));
  };
  if (a.stress !== "crisis") {
    // Prevención: con las cuentas tensas y una masa salarial por encima de lo normal, la IA vende
    // antes de entrar en crisis (los mejor pagados, TIGHT_SALES de ellos).
    if (!world.dressing[clubId] && wageBill(world, clubId) * 52 > club.finances.revenue * 1e6 * NORMAL_WAGE_SHARE) {
      for (const p of earners().slice(0, TIGHT_SALES)) world.economy.forced[p.id] ??= day;
    }
    return;
  }
  // Ventas forzadas: los mejor pagados (no en un club humano: allí decide él, avisado por la directiva).
  if (!world.dressing[clubId]) {
    for (const p of earners().slice(0, 2)) world.economy.forced[p.id] ??= day;
  } else if (a.crisisMonths === 1) {
    notify(world, day, clubId, "boardWarning");
    const b = world.economy.boards[clubId];
    if (b) b.confidence = round(clamp(b.confidence - 0.15, -1, 1), 3);
  }
  // Inyección de capital: los clubes con prestigio encuentran quien ponga dinero.
  const rng = worldRng(world).fork(`accounts/injection/${clubId}/${day}`);
  if (rng.chance(CAPITAL_INJECTION_P * (0.5 + club.reputation))) {
    const amount = Math.round(a.arrears + club.finances.revenue * 1e6 * CAPITAL_INJECTION);
    book(world, clubId, day, "capital", amount);
    a.arrears = 0;
    world.events.push({ day, type: "club.capitalInjection", data: { club: clubId, amount } });
  }
}
