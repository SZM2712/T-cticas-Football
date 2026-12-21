// Estado y utilidades comunes de la economía (Fase 6).

import type { World } from "../types/domain";
import type { EconomyState, LedgerEntry } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";

export function emptyEconomy(): EconomyState {
  return {
    transfers: [], negotiations: {}, boards: {}, shortlists: {}, ledger: {}, windowSignings: {}, listed: {}, expected: {}, accounts: {}, forced: {}, agents: {}, agentRelations: {}, interest: {}, investments: {},
    commercial: {}, vacancies: {}, careers: {}, coachContracts: {}, jobOffers: {}, coachSince: {}, reputation: {}, delegation: {}, renewals: {}, freeSince: {}, population: 0, climate: {}, analytics: {},
  };
}

/** Movimientos que se guardan por club (los más antiguos se olvidan). */
const LEDGER_KEPT = 120;

/** Mueve dinero en la caja de un club y lo anota si lo dirige un humano. */
export function book(world: World, club: ClubId, day: GameDay, kind: LedgerEntry["kind"], amount: number): void {
  const c = world.clubs[club];
  if (!c || !amount) return;
  c.finances.balance = Math.round(c.finances.balance + amount);
  if (!world.dressing[club]) return;
  const list = (world.economy.ledger[club] ??= []);
  list.push({ day, kind, amount: Math.round(amount) });
  if (list.length > LEDGER_KEPT) list.splice(0, list.length - LEDGER_KEPT);
}
