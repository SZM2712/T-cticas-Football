// Ejecución de traspasos, cesiones y fichajes libres (Fase 6). La usan la IA y las
// negociaciones de los humanos. Todo traspaso queda registrado con sus cláusulas (plazos,
// porcentaje de futura venta, recompra) y el motor las ejecuta después.

import { invalidatePlayerAbility } from "../match/lineup";
import { marketValue } from "../player/value";
import { ensureRelationships } from "../social/graph";
import { dayOf, dateOf } from "../time/calendar";
import type { Contract, Player, World } from "../types/domain";
import type { PersonalTerms, TransferRecord, TransferTerms } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";
import { AGENT_MEMORY } from "../config/economy";
import { commissionFor, rememberAgent } from "./agents";
import { book } from "./state";
import { emit } from "../events/log";

/** Último día de la temporada que contiene `day` (30 de junio). */
export function seasonEndOf(day: GameDay): GameDay {
  const { y, m } = dateOf(day);
  return dayOf(m >= 7 ? y + 1 : y, 6, 30);
}

/** Saca al jugador de la plantilla en la que está. */
export function leaveSquad(world: World, p: Player): void {
  const club = p.clubId ? world.clubs[p.clubId] : undefined;
  if (club) club.squad = club.squad.filter((id) => id !== p.id);
  p.clubId = null;
}

/** Mete al jugador en la plantilla de un club. */
export function joinSquad(world: World, p: Player, club: ClubId, day: GameDay): void {
  const c = world.clubs[club]!;
  if (!c.squad.includes(p.id)) c.squad.push(p.id);
  p.clubId = club;
  // En un vestuario simulado, el recién llegado entra en el grafo social.
  if (world.dressing[club]) ensureRelationships(world, club, day, worldRng(world).fork(`market/arrive/${p.id}/${day}`));
}

/** Contrato nuevo a partir de unas condiciones personales. */
export function contractFrom(club: ClubId, personal: PersonalTerms, day: GameDay): Contract {
  const end = seasonEndOf(day);
  const { y } = dateOf(end);
  const c: Contract = {
    clubId: club, wage: Math.round(personal.wage), expires: dayOf(y + Math.max(0, personal.years - 1), 6, 30),
    signed: day, squadStatus: personal.role,
  };
  if (Object.keys(personal.clauses).length) c.clauses = personal.clauses;
  return c;
}

/** Al irse de un club dirigido por un humano, sus promesas pendientes ya no se pueden cumplir. */
function voidCommitments(world: World, p: Player): void {
  for (const id of Object.keys(world.commitments).sort()) {
    const c = world.commitments[id]!;
    if (c.madeTo === p.id && (c.status === "active" || c.status === "atRisk")) c.status = "void";
  }
}

export interface Deal {
  player: Player;
  /** Club que vende (dueño del contrato) o null si es agente libre. */
  from: ClubId | null;
  to: ClubId;
  terms: TransferTerms;
  personal?: PersonalTerms;
  kind: TransferRecord["kind"];
  day: GameDay;
}

/** Cierra un traspaso, cesión o fichaje libre. Devuelve el registro. */
export function executeTransfer(world: World, d: Deal): TransferRecord {
  const { player: p, from, to, terms, day } = d;
  const value = marketValue(p, day);
  const leavingManaged = p.clubId && world.dressing[p.clubId] ? p.clubId : null;
  const rec: TransferRecord = {
    id: nextId<string>(world, "tr", 6), day, player: p.id, from, to, kind: d.kind, fee: Math.round(terms.fee), installments: [], value,
  };
  if (terms.loan) {
    // Cesión: el contrato sigue siendo del propietario; el jugador juega en el otro club.
    const contract = p.contract!;
    contract.loan = { owner: contract.clubId, until: seasonEndOf(day), wageShare: terms.loan.wageShare };
    if (terms.loan.option !== undefined) contract.loan.option = terms.loan.option;
    if (terms.loan.obligation) contract.loan.obligation = terms.loan.obligation;
    if (terms.fee > 0) {
      book(world, to, day, "transferOut", -terms.fee);
      if (from) book(world, from, day, "transferIn", terms.fee);
    }
  } else {
    // Pagos: el primero ahora; el resto, uno por año.
    const n = clamp(Math.round(terms.installments), 1, 4);
    const each = Math.round(terms.fee / n);
    for (let i = 0; i < n; i++) rec.installments.push({ day: (day + 365 * i) as GameDay, amount: i === n - 1 ? terms.fee - each * (n - 1) : each, paid: i === 0 });
    if (terms.fee > 0) {
      book(world, to, day, "transferOut", -rec.installments[0]!.amount);
      if (from) book(world, from, day, "transferIn", rec.installments[0]!.amount);
    }
    // Porcentaje de futura venta: si el vendedor lo debía a un club anterior, lo paga ahora.
    if (from && terms.fee > 0) {
      const prev = [...world.economy.transfers].reverse().find((t) => t.player === p.id && t.to === from && t.sellOn);
      if (prev?.sellOn) {
        const cut = Math.round(terms.fee * prev.sellOn.pct);
        book(world, from, day, "transferOut", -cut);
        book(world, prev.sellOn.club, day, "transferIn", cut);
      }
    }
    if (from && terms.sellOnPct > 0) rec.sellOn = { club: from, pct: round(terms.sellOnPct, 3) };
    if (from && terms.buyBack?.length) {
      const season = world.meta.season;
      rec.buyBack = { club: from, prices: terms.buyBack.slice(0, 3).map((amount, i) => ({ season: season + 1 + i, amount: Math.round(amount) })) };
    }
    p.contract = contractFrom(to, d.personal!, day);
  }
  if (leavingManaged) voidCommitments(world, p);
  // El representante cobra su comisión (la paga el comprador) y recuerda la operación.
  if (d.kind !== "loanReturn") {
    const commission = terms.loan ? 0 : terms.fee > 0 ? commissionFor(world, p, terms.fee) : Math.round((d.personal?.wage ?? 0) * 8);
    if (commission > 0) book(world, to, day, "transferOut", -commission);
    rememberAgent(world, p, to, AGENT_MEMORY.deal);
  }
  leaveSquad(world, p);
  joinSquad(world, p, to, day);
  if (d.kind !== "loanReturn") p.state.arrived = day;
  if (d.personal) p.state.expectedStatus = d.personal.role;
  delete p.transferRequest;
  p.reputation = round(clamp(0.85 * p.reputation + 0.15 * (world.clubs[to]?.reputation ?? p.reputation), 0, 1), 3);
  delete world.economy.listed[p.id];
  delete world.economy.forced[p.id];
  // Amortización: el precio se reparte a lo largo del contrato.
  if (!terms.loan && terms.fee > 0 && p.contract) {
    const months = Math.max(12, Math.round((p.contract.expires - day) / 30.44));
    rec.amortization = { perMonth: Math.round(terms.fee / months), until: p.contract.expires };
  }
  world.economy.windowSignings[to] = (world.economy.windowSignings[to] ?? 0) + 1;
  const buyer = world.clubs[to]!;
  buyer.finances.transferBudget = Math.max(0, buyer.finances.transferBudget - terms.fee);
  world.economy.transfers.push(rec);
  invalidatePlayerAbility(p);
  emit(world, "market.transfer", { player: p.id, from: from ?? "", to, fee: Math.round(terms.fee), kind: d.kind });
  return rec;
}
