// Negociaciones de los humanos (Fase 6A): comprar (oferta al club → contrato con el jugador) y
// vender (ofertas recibidas de los clubes del juego). Cada paso se responde al día siguiente.
// Todo deja huella: el representante recuerda las ofertas ridículas, el jugador al que no dejas
// salir lo recuerda, el vestuario nota la venta de un líder y la afición la de una estrella.

import { AGENT_MEMORY, AI_MAX_PRICE, HUMAN_MOVE_REPLY_DAYS, LOAN_MAX_AGE, WAGE_ACCEPT } from "../config/economy";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { managerOf, managerRef, notify, remember } from "../social/store";
import { ageOn } from "../time/calendar";
import type { Player, World } from "../types/domain";
import type { Negotiation, PersonalTerms, TransferTerms } from "../types/economy";
import type { ClubId, GameDay, PlayerId } from "../types/ids";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";
import { rememberAgent } from "./agents";
import { canAfford, wageRoom } from "./finance";
import { askingPrice, roleAt, wageDemand, willingToJoin, windowOf } from "./market";
import { executeTransfer } from "./transfers";

const ROLE_RANK = { prospect: 0, backup: 1, rotation: 2, firstTeam: 3, keyPlayer: 4 } as const;

/** Valor de unas condiciones para el vendedor (plazos y recompra restan; % de futura venta suma). */
function effectiveFee(t: TransferTerms, value: number): number {
  let f = t.fee * (1 - 0.04 * (clamp(t.installments, 1, 4) - 1)) + value * t.sellOnPct * 0.5;
  if (t.buyBack?.length) f *= 0.88;
  return f;
}

/** Comprobaciones de forma de unas condiciones de traspaso. */
export function validTerms(t: TransferTerms): boolean {
  if (!(t.fee >= 0) || !Number.isFinite(t.fee) || t.installments < 1 || t.installments > 4 || t.sellOnPct < 0 || t.sellOnPct > 0.5) return false;
  if (t.buyBack && (t.buyBack.length > 3 || t.buyBack.some((x) => !(x > 0)))) return false;
  if (t.loan && !(t.loan.wageShare >= 0 && t.loan.wageShare <= 1)) return false;
  return true;
}

/** Un humano hace (o mejora) una oferta por un jugador. */
export function makeOffer(world: World, buyer: ClubId, p: Player, terms: TransferTerms, day: GameDay, existing?: Negotiation): Negotiation | string {
  if (!validTerms(terms)) return "error.range";
  if (p.clubId === buyer || p.contract?.clubId === buyer) return "error.ownPlayer";
  const seller = p.contract?.clubId ?? null;
  if (seller && windowOf(day) < 0) return "error.windowClosed";
  if (terms.loan && (!seller || ageOn(p.birthDay, day) > LOAN_MAX_AGE + 4)) return "error.range";
  if (seller && !terms.loan && !canAfford(world, buyer, terms.fee, terms.fee / terms.installments)) return "error.noBudget";
  const n: Negotiation = existing ?? {
    id: nextId<string>(world, "ng", 6), player: p.id, buyer, seller, status: "offered", terms, created: day, deadline: (day + HUMAN_MOVE_REPLY_DAYS) as GameDay,
    humanBuyer: true, humanSeller: !!seller && !!world.dressing[seller],
  };
  n.terms = terms;
  delete n.counter;
  n.deadline = (day + HUMAN_MOVE_REPLY_DAYS) as GameDay;
  // Agente libre: no hay club con el que negociar.
  n.status = seller ? "offered" : "agreedClub";
  world.economy.negotiations[n.id] = n;
  return n;
}

/** El humano propone el contrato al jugador. */
export function offerContract(world: World, n: Negotiation, personal: PersonalTerms, day: GameDay): string | null {
  if (n.status !== "agreedClub" && n.status !== "personalCountered") return "error.notAgreed";
  if (!(personal.wage > 0) || personal.years < 1 || personal.years > 5) return "error.range";
  if (personal.wage > wageRoom(world, n.buyer) + 1) return "error.noWageRoom";
  n.personal = personal;
  delete n.personalCounter;
  n.status = "personalOffered";
  n.deadline = (day + HUMAN_MOVE_REPLY_DAYS) as GameDay;
  return null;
}

/** El club vendedor (del juego) responde a la oferta de un humano. */
function sellerAnswers(world: World, n: Negotiation, day: GameDay): void {
  const p = world.players[n.player]!;
  const value = marketValue(p, day);
  const rivals = (world.economy.interest[p.id] ?? []).filter((i) => i.club !== n.buyer && day - i.day <= 12).length;
  const asking = askingPrice(world, p, n.buyer, day, rivals);
  const clause = p.contract?.clauses?.releaseClause;
  const seller = n.seller ? world.clubs[n.seller] : undefined;
  const key = !!seller && seller.squad.filter((id) => (world.players[id] ? currentAbility(world.players[id]!) : 0) > currentAbility(p)).length < 3;
  if (n.terms.loan) {
    const ok = seller && seller.squad.filter((id) => currentAbility(world.players[id]!) > currentAbility(p)).length >= 14;
    n.status = ok ? "agreedClub" : "rejected";
    if (ok) delete n.reason;
    else n.reason = "market.reason.notForLoan";
  } else if (clause && n.terms.fee >= clause.amount && n.terms.installments === 1) {
    // Pagar la cláusula: el club no puede negarse (solo decide el jugador).
    n.status = "agreedClub";
    n.reason = "market.reason.clausePaid";
  } else {
    const offered = effectiveFee(n.terms, value);
    if (key && offered < asking * 1.4) {
      n.status = "rejected";
      n.reason = "market.reason.notForSale";
    } else if (offered >= asking) {
      n.status = "agreedClub";
      delete n.reason;
    } else if (offered >= asking * 0.7) {
      n.status = "countered";
      n.counter = { ...n.terms, fee: Math.ceil((asking * 1.02) / (1 - 0.04 * (n.terms.installments - 1)) / 100_000) * 100_000 };
      n.reason = "market.reason.counter";
    } else {
      n.status = "rejected";
      n.reason = "market.reason.lowFee";
      rememberAgent(world, p, n.buyer, AGENT_MEMORY.lowball);
    }
  }
  n.deadline = (day + 14) as GameDay;
  notify(world, day, n.buyer, "offerAnswered", { player: p.id, ref: n.id });
}

/** El jugador responde al contrato propuesto por un humano. */
function playerAnswers(world: World, n: Negotiation, day: GameDay): void {
  const p = world.players[n.player]!;
  const personal = n.personal!;
  const rng = worldRng(world).fork(`market/personal/${n.id}/${day}`);
  const project = !!personal.project && !!world.economy.boards[n.buyer]?.project && world.economy.boards[n.buyer]!.project!.support !== "none";
  // Otro club más atractivo puede adelantarse.
  if (!willingToJoin(world, p, n.buyer, rng, project)) {
    n.status = "collapsed";
    n.reason = "market.reason.unwilling";
  } else {
    const demand = wageDemand(world, p, n.buyer, project);
    const expected = roleAt(world, p, n.buyer);
    const roleShort = ROLE_RANK[personal.role] < ROLE_RANK[expected] - (p.psych.ambition > 0.6 ? 0 : 1);
    if (personal.wage >= demand * WAGE_ACCEPT && !roleShort) {
      complete(world, n, day);
      return;
    }
    n.status = "personalCountered";
    n.personalCounter = { wage: Math.max(personal.wage, demand), years: personal.years, role: roleShort ? expected : personal.role };
    n.reason = roleShort ? "market.reason.wantsRole" : "market.reason.wantsWage";
  }
  n.deadline = (day + 14) as GameDay;
  notify(world, day, n.buyer, "personalAnswered", { player: p.id, ref: n.id });
}

/** Cierra la operación de un humano comprador. */
function complete(world: World, n: Negotiation, day: GameDay): void {
  const p = world.players[n.player]!;
  const loan = !!n.terms.loan;
  executeTransfer(world, {
    player: p, from: n.seller, to: n.buyer, terms: n.terms, day,
    kind: loan ? "loan" : !n.seller ? "free" : p.contract?.clauses?.releaseClause && n.terms.fee >= p.contract.clauses.releaseClause.amount ? "releaseClause" : "transfer",
    ...(loan ? {} : { personal: n.personal! }),
  });
  n.status = "completed";
  notify(world, day, n.buyer, "transferDone", { player: p.id, ref: n.id });
}

// ── Vender: ofertas recibidas por un humano ─────────────────────────────────

/** Consecuencias de vender a un jugador de un club humano: el vestuario y la afición. */
function afterSale(world: World, seller: ClubId, p: Player, day: GameDay): void {
  const dr = world.dressing[seller];
  const mgr = managerOf(world, seller);
  if (!dr || !mgr) return;
  const leader = dr.levels[p.id] === "leader" || dr.captain === p.id;
  if (leader) {
    // Los de su grupo lo notan: se ha ido uno de los suyos.
    const mates = new Set(dr.cliques.filter((c) => c.members.includes(p.id)).flatMap((c) => c.members));
    for (const id of [...mates].sort()) {
      if (id === p.id || !world.players[id]) continue;
      remember(world, day, { owner: id as PlayerId, about: [managerRef(mgr.id)], kind: "teammateSold", valence: -0.3, intensity: 0.35, publicness: "squad", source: `sale:${p.id}` });
      const q = world.players[id]!;
      q.state.morale = round(clamp(q.state.morale - 0.04, -1, 1), 3);
    }
  }
  // Vender a una estrella enfada a los ultras.
  const club = world.clubs[seller]!;
  const rank = club.squad.filter((id) => (world.players[id] ? currentAbility(world.players[id]!) : 0) > currentAbility(p)).length;
  if (rank < 3) club.fanBase.ultras.mood = round(clamp(club.fanBase.ultras.mood - 0.06, -1, 1), 3);
}

/** El humano responde a una oferta recibida: aceptar, rechazar o contraofertar. */
export function respondOffer(world: World, n: Negotiation, action: "accept" | "reject" | "counter", counter: TransferTerms | undefined, day: GameDay): string | null {
  if (!n.humanSeller || (n.status !== "offered" && n.status !== "countered")) return "error.notPending";
  const p = world.players[n.player]!;
  const seller = n.seller!;
  const mgr = managerOf(world, seller);
  if (action === "reject") {
    n.status = "rejected";
    rememberAgent(world, p, n.buyer, AGENT_MEMORY.rejected);
    // Quien quería irse y no le dejas lo recuerda.
    const big = (world.clubs[n.buyer]?.reputation ?? 0) > (world.clubs[seller]?.reputation ?? 0) + 0.05;
    if (mgr && (p.transferRequest !== undefined || (big && p.psych.ambition > 0.6))) {
      remember(world, day, { owner: p.id, about: [managerRef(mgr.id)], kind: "blockedMove", valence: -0.5, intensity: 0.5, publicness: "private", source: n.id });
      p.state.tensions.statusGap = round(Math.min(1, (p.state.tensions.statusGap ?? 0) + 0.15), 4);
    }
    return null;
  }
  if (action === "counter") {
    if (!counter || !validTerms(counter)) return "error.range";
    n.counter = counter;
    n.status = "countered";
    n.deadline = (day + HUMAN_MOVE_REPLY_DAYS) as GameDay;
    return null;
  }
  return sellToAi(world, n, n.terms, day);
}

/** Cierra la venta de un humano a un club del juego (el jugador decide si quiere ir). */
function sellToAi(world: World, n: Negotiation, terms: TransferTerms, day: GameDay): string | null {
  const p = world.players[n.player]!;
  const seller = n.seller!;
  const rng = worldRng(world).fork(`market/sale/${n.id}/${day}`);
  if (windowOf(day) < 0) return "error.windowClosed";
  if (!willingToJoin(world, p, n.buyer, rng)) {
    n.status = "collapsed";
    n.reason = "market.reason.unwilling";
    return null;
  }
  const wage = wageDemand(world, p, n.buyer);
  executeTransfer(world, {
    player: p, from: seller, to: n.buyer, terms, day, kind: terms.loan ? "loan" : "transfer",
    ...(terms.loan ? {} : { personal: { wage, years: 4, role: roleAt(world, p, n.buyer), clauses: {} } }),
  });
  n.status = "completed";
  afterSale(world, seller, p, day);
  notify(world, day, seller, "transferDone", { player: p.id, ref: n.id });
  return null;
}

/** Respuestas del día: clubes y jugadores contestan a los humanos; caducan las ofertas sin respuesta. */
export function processNegotiations(world: World, day: GameDay): void {
  for (const id of Object.keys(world.economy.negotiations).sort()) {
    const n = world.economy.negotiations[id]!;
    if (day < n.deadline) continue;
    if (n.humanBuyer && n.status === "offered") sellerAnswers(world, n, day);
    else if (n.humanBuyer && n.status === "personalOffered") playerAnswers(world, n, day);
    else if (n.humanSeller && n.status === "countered") {
      // El club del juego decide sobre la contraoferta del humano.
      const p = world.players[n.player]!;
      const buyer = world.clubs[n.buyer]!;
      const max = Math.min(buyer.finances.transferBudget, marketValue(p, day) * AI_MAX_PRICE);
      if (n.counter && n.counter.fee <= max) sellToAi(world, n, n.counter, day);
      else n.status = "withdrawn";
      notify(world, day, n.seller!, "offerAnswered", { player: p.id, ref: n.id });
    } else if (n.status === "offered" || n.status === "countered" || n.status === "agreedClub" || n.status === "personalCountered") {
      // Nadie se ha movido a tiempo.
      n.status = n.humanSeller ? "rejected" : "collapsed";
      n.reason = "market.reason.expired";
    }
  }
  // Se olvidan las negociaciones terminadas hace tiempo.
  for (const id of Object.keys(world.economy.negotiations).sort()) {
    const n = world.economy.negotiations[id]!;
    if (["completed", "collapsed", "rejected", "withdrawn"].includes(n.status) && day - n.deadline > 60) delete world.economy.negotiations[id];
  }
}
