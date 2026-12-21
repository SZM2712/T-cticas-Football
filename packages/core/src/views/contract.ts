// Vista del contrato escrito (renovación): el documento que el club pone delante del jugador y su
// representante, la negociación en curso y la moneda de la liga. Solo lectura (regla 3). La
// postura del jugador sale en palabras; nunca el número que hay detrás (regla 6).

import { NATION_CURRENCY } from "@tf/data";
import { CURRENCY_PER_EUR, DEFAULT_CURRENCY } from "../config/currency";
import { agentOf } from "../economy/agents";
import { appraiseOffer, defaultOffer, validOffer } from "../economy/renewal";
import { ageOn } from "../time/calendar";
import type { World } from "../types/domain";
import type { ContractNote, ContractOffer, ContractStance } from "../types/economy";
import type { ClubId, GameDay, PlayerId } from "../types/ids";
import type { ManagerId } from "../types/social";
import type { Position } from "../config/attributes";
import { displayName } from "./player";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Moneda en la que paga y cobra un club: la de su país (su liga). */
export interface CurrencyView {
  code: string;
  /** Unidades por 1 € (cambio de referencia). */
  perEur: number;
}

export function currencyOf(world: World, club: ClubId | null | undefined): CurrencyView {
  const nation = club ? world.clubs[club]?.nation : undefined;
  const code = (nation && NATION_CURRENCY[nation]) || DEFAULT_CURRENCY;
  return { code, perEur: CURRENCY_PER_EUR[code] ?? 1 };
}

export interface ContractView {
  club: { id: ClubId; name: string };
  player: { id: PlayerId; name: string; position: Position; age: number };
  agent: { name: string };
  currency: CurrencyView;
  today: GameDay;
  /** Contrato vigente. */
  current: { wage: number; signed: GameDay; expires: GameDay; role: ContractOffer["role"]; bonuses: ContractOffer["bonuses"]; releaseClause?: number };
  /** Borrador para empezar: la contrapropuesta si la hay; si no, el contrato actual con un año más. */
  draft: ContractOffer;
  talk?: {
    status: "open" | "broken";
    rounds: number;
    /** Hasta qué día no se vuelve a sentar (rota). */
    until?: GameDay;
    last?: { day: GameDay; offer: ContractOffer; stance: ContractStance; notes: ContractNote[]; counter?: ContractOffer };
  };
}

/** El contrato de un jugador del club del técnico, listo para negociar su renovación. */
export function contractView(world: World, managerId: ManagerId, playerId: PlayerId): ContractView | undefined {
  const mgr = world.managers[managerId];
  const p = world.players[playerId];
  const k = p?.contract;
  if (!mgr?.clubId || !p || !k || k.clubId !== mgr.clubId || k.loan) return undefined;
  const club = world.clubs[mgr.clubId]!;
  const day = world.meta.today;
  const agent = agentOf(world, p);
  const t = world.economy.renewals[p.id];
  const v: ContractView = {
    club: { id: club.id, name: club.name },
    player: { id: p.id, name: displayName(p), position: p.position, age: ageOn(p.birthDay, day) },
    agent: { name: `${agent.firstName} ${agent.lastName}` },
    currency: currencyOf(world, club.id),
    today: day,
    current: { wage: k.wage, signed: k.signed, expires: k.expires, role: k.squadStatus, bonuses: (k.clauses?.bonuses ?? []).map((b) => ({ ...b })) },
    draft: t?.status === "open" && t.last?.counter ? clone(t.last.counter) : defaultOffer(p, day),
  };
  if (k.clauses?.releaseClause) v.current.releaseClause = k.clauses.releaseClause.amount;
  if (t) {
    v.talk = { status: t.status, rounds: t.rounds };
    if (t.until !== undefined) v.talk.until = t.until;
    if (t.last) v.talk.last = clone(t.last);
  }
  return v;
}

/** Postura del jugador ante un borrador sin enviarlo (lo que el representante deja entrever). */
export function contractStanceView(world: World, managerId: ManagerId, playerId: PlayerId, offer: ContractOffer): ContractStance | undefined {
  const mgr = world.managers[managerId];
  const p = world.players[playerId];
  if (!mgr?.clubId || p?.contract?.clubId !== mgr.clubId || validOffer(offer)) return undefined;
  return appraiseOffer(world, p, mgr.clubId, offer, world.meta.today).stance;
}
