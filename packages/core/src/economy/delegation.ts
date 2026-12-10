// Delegación básica (Fase 6A, §11.8): el técnico deja tareas en manos de su asistente, que las
// resuelve con reglas sencillas y siempre deja constancia (correo, evento y los mismos recuerdos
// que si lo hubiera hecho él: el vestuario no distingue quién firmó).

import { ASSISTANT_RENEW, ASSISTANT_SELL_MULT } from "../config/economy";
import { delegateConference } from "../media/press";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { relieve } from "../social/ego";
import { managerRef, notify, remember } from "../social/store";
import { ageOn } from "../time/calendar";
import type { World } from "../types/domain";
import type { Delegation } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import type { ManagerId } from "../types/social";
import { wageRoom, wageScale } from "./finance";
import { respondOffer } from "./negotiation";

export const NO_DELEGATION: Delegation = { offers: false, renewals: false, press: false };

export function delegationOf(world: World, mgr: ManagerId): Delegation {
  return world.economy.delegation[mgr] ?? NO_DELEGATION;
}

/** Puesto del jugador en su plantilla por nivel (0 = el mejor). */
function rank(world: World, club: ClubId, id: string): number {
  const p = world.players[id];
  if (!p) return 99;
  const level = currentAbility(p);
  return (world.clubs[club]?.squad ?? []).filter((q) => q !== id && world.players[q] && currentAbility(world.players[q]!) > level).length;
}

/** El asistente trabaja: ofertas que vencen mañana, renovaciones pendientes y ruedas de prensa. */
export function dailyAssistants(world: World, day: GameDay): void {
  for (const mid of Object.keys(world.economy.delegation).sort()) {
    const d = world.economy.delegation[mid]!;
    const mgr = world.managers[mid];
    const club = mgr?.clubId;
    if (!mgr || !club || !world.dressing[club]) continue;
    if (d.offers) assistantOffers(world, club, day);
    if (d.renewals) assistantRenewals(world, club, mgr.id, day);
    if (d.press) {
      for (const id of Object.keys(world.media.conferences).sort()) {
        const c = world.media.conferences[id]!;
        if (c.club === club && c.status === "pending") delegateConference(world, c);
      }
    }
  }
}

function assistantOffers(world: World, club: ClubId, day: GameDay): void {
  for (const id of Object.keys(world.economy.negotiations).sort()) {
    const n = world.economy.negotiations[id]!;
    // Deja al técnico hasta el último día: actúa solo si la oferta vence mañana.
    if (n.seller !== club || !n.humanSeller || n.status !== "offered" || n.deadline > day + 1) continue;
    const p = world.players[n.player];
    if (!p) continue;
    const good = n.terms.fee >= marketValue(p, day) * ASSISTANT_SELL_MULT && rank(world, club, p.id) >= 3 && !n.terms.loan;
    const err = respondOffer(world, n, good ? "accept" : "reject", undefined, day);
    if (err) continue;
    notify(world, day, club, "assistantActed", { player: p.id, ref: n.id, dynamic: good ? "sold" : "rejected" });
    world.events.push({ day, type: "assistant.offer", data: { club, player: p.id, accepted: good } });
  }
}

function assistantRenewals(world: World, club: ClubId, mgr: ManagerId, day: GameDay): void {
  const c = world.clubs[club]!;
  for (const id of [...c.squad].sort()) {
    const p = world.players[id];
    const k = p?.contract;
    if (!p || !k || k.clubId !== club || k.loan || k.expires - day !== ASSISTANT_RENEW.days) continue;
    const age = ageOn(p.birthDay, day);
    if (age > ASSISTANT_RENEW.maxAge || rank(world, club, id) >= ASSISTANT_RENEW.rank) continue;
    const wage = Math.round(Math.max(k.wage * ASSISTANT_RENEW.raise, wageScale(currentAbility(p), c)) / 50) * 50;
    if (wage - k.wage > wageRoom(world, club)) continue;
    const years = age <= 27 ? ASSISTANT_RENEW.years[0] : ASSISTANT_RENEW.years[1];
    p.contract = { ...k, wage, signed: day, expires: (day + years * 365) as GameDay };
    remember(world, day, { owner: p.id, about: [managerRef(mgr)], kind: "renewed", valence: 0.5, intensity: 0.4, publicness: "public", source: "assistant" });
    relieve(p, "salaryEnvy", 0.3);
    notify(world, day, club, "assistantActed", { player: p.id, dynamic: "renewed" });
    world.events.push({ day, type: "assistant.renewed", data: { club, player: p.id, wage, years } });
  }
}
