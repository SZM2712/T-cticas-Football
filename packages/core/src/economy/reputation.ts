// Reputaciones separadas del club (Fase 6A, §11.8): la deportiva (lo que gana en el campo) y la
// institucional (cuentas, comportamiento, estabilidad). La general —la que miran jugadores,
// representantes y directivas— se mueve despacio hacia la mezcla de las dos.

import { CLUB_REP_DRIFT, CLUB_REP_SPORTING, INSTITUTIONAL_REP, SPORTING_REP } from "../config/economy";
import type { World } from "../types/domain";
import type { ClubReputation } from "../types/economy";
import type { GameDay } from "../types/ids";
import { clamp, round } from "../util/math";

/** Reputaciones de un club (se crean a partir de la general la primera vez). */
export function reputationOf(world: World, club: string): ClubReputation {
  const c = world.clubs[club];
  return (world.economy.reputation[club] ??= { sporting: c?.reputation ?? 0.3, institutional: c?.reputation ?? 0.3 });
}

/** Cierre de temporada: cada club de liga ajusta sus dos reputaciones y la general se acerca. */
export function seasonReputations(
  world: World, positions: ReadonlyMap<string, number>, champions: ReadonlySet<string>, promoted: ReadonlySet<string>,
  relegated: ReadonlySet<string>, day: GameDay,
): void {
  const since = day - 365;
  const sackings = new Map<string, number>();
  const sanctions = new Map<string, number>();
  for (const e of world.events) {
    if (e.day < since) continue;
    const club = (e.data as { club?: string } | undefined)?.club;
    if (!club) continue;
    if (e.type === "board.aiSacked" || e.type === "board.sacked") sackings.set(club, (sackings.get(club) ?? 0) + 1);
  }
  for (const c of Object.values(world.media.cases)) if (c.sanctions?.length && c.openedDay >= since) sanctions.set(c.club, (sanctions.get(c.club) ?? 0) + 1);
  for (const id of Object.keys(world.clubs).sort()) {
    const club = world.clubs[id]!;
    const pos = positions.get(id);
    if (!club.leagueId || pos === undefined) continue;
    const r = reputationOf(world, id);
    const expected = world.economy.expected[id] ?? pos;
    let sp = SPORTING_REP.perPlace * (expected - pos);
    if (champions.has(id)) sp += SPORTING_REP.title;
    if (promoted.has(id)) sp += SPORTING_REP.promoted;
    if (relegated.has(id)) sp += SPORTING_REP.relegated;
    r.sporting = round(clamp(r.sporting + sp, 0, 1), 3);
    const acc = world.economy.accounts[id];
    let inst = 0;
    if (acc?.stress === "crisis") inst += INSTITUTIONAL_REP.crisis;
    if (acc && acc.arrears > 0) inst += INSTITUTIONAL_REP.arrears;
    inst += INSTITUTIONAL_REP.sanction * Math.min(3, sanctions.get(id) ?? 0);
    inst += INSTITUTIONAL_REP.sackings * (sackings.get(id) ?? 0);
    if (!inst) inst = INSTITUTIONAL_REP.stable;
    r.institutional = round(clamp(r.institutional + inst, 0, 1), 3);
    const target = CLUB_REP_SPORTING * r.sporting + (1 - CLUB_REP_SPORTING) * r.institutional;
    club.reputation = round(clamp(club.reputation + CLUB_REP_DRIFT * (target - club.reputation), 0, 1), 3);
  }
}
