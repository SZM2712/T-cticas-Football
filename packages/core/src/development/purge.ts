// Retirados fuera del guardado: quien se retira no vuelve a jugar y no debe hacer crecer el
// mundo sin límite. Al cerrar cada temporada se borran los retirados; los históricos quedan como
// exjugadores (world.formerPlayers) para la historia y para que puedan volver al fútbol como
// técnicos, directivos o presidentes en fases posteriores.

import { LEGEND_MIN_REPUTATION } from "../config/development";
import type { FormerPlayer, Player, World } from "../types/domain";

export interface PurgeSummary {
  deleted: number;
  /** De ellos, guardados como exjugadores históricos. */
  former: number;
  /** Retirados que aún esperan: los referencia el vestuario, la prensa o los premios pendientes. */
  kept: number;
}

const ID = /pl_\d+/g;

function idsIn(value: unknown, into: Set<string>): void {
  for (const m of JSON.stringify(value ?? null).matchAll(ID)) into.add(m[0]);
}

/**
 * Retirados que todavía no se pueden borrar: los que aparecen en el estado vivo de los clubes
 * dirigidos por humanos (vestuario, relaciones, memorias, promesas, correo, táctica, prensa y
 * redes, negociaciones, lista corta) o en premios cuya gala no se ha celebrado. Son pocos y se
 * borran en un cierre posterior, cuando esas referencias desaparecen.
 */
function pinnedIds(world: World): Set<string> {
  const out = new Set<string>();
  const { awards, ...media } = world.media;
  idsIn([world.dressing, world.relationships, world.trust, world.memories, world.commitments, world.inbox, world.tactics, media], out);
  idsIn([world.economy.negotiations, world.economy.shortlists], out);
  idsIn(awards.filter((a) => !a.presented), out);
  for (const id of Object.keys(world.plans).sort()) {
    const mentor = world.plans[id]!.mentor;
    if (mentor) out.add(mentor);
  }
  // Tensiones y vínculos guardados en los jugadores de los vestuarios simulados.
  for (const clubId of Object.keys(world.dressing).sort()) {
    for (const pid of world.clubs[clubId]?.squad ?? []) idsIn(world.players[pid]?.state, out);
  }
  return out;
}

/** Históricos: premiados o nominados, máximos goleadores de una competición o de gran prestigio. */
function historicIds(world: World): Set<string> {
  const out = new Set<string>();
  idsIn(world.media.awards, out);
  for (const rec of world.history) for (const s of Object.values(rec.topScorers ?? {})) out.add(s.player);
  return out;
}

function toFormer(p: Player, season: number): FormerPlayer {
  const f: FormerPlayer = {
    id: p.id, firstName: p.firstName, lastName: p.lastName, birthDay: p.birthDay,
    nationality: p.nationality, position: p.position, retiredSeason: season,
    reputation: p.reputation, caps: p.caps, internationalGoals: p.internationalGoals,
    psych: p.psych, career: p.career,
  };
  if (p.knownAs) f.knownAs = p.knownAs;
  return f;
}

/** Borra del mundo a los retirados (salvo los que aún se referencian) y guarda a los históricos. */
export function purgeRetired(world: World, season: number): PurgeSummary {
  const summary: PurgeSummary = { deleted: 0, former: 0, kept: 0 };
  const retired = Object.keys(world.players).sort().filter((id) => world.players[id]!.retired);
  if (!retired.length) return summary;
  const pinned = pinnedIds(world);
  const historic = historicIds(world);
  const gone = new Set<string>();
  for (const id of retired) {
    if (pinned.has(id)) {
      summary.kept++;
      continue;
    }
    const p = world.players[id]!;
    if (historic.has(id) || p.reputation >= LEGEND_MIN_REPUTATION) {
      world.formerPlayers[id] = toFormer(p, season);
      summary.former++;
    }
    delete world.players[id];
    delete world.plans[id];
    gone.add(id);
    summary.deleted++;
  }
  if (!gone.size) return summary;
  // Lo que solo sirve para jugadores en activo.
  for (const book of Object.values(world.scouting)) for (const id of Object.keys(book)) if (gone.has(id)) delete book[id];
  const eco = world.economy;
  for (const store of [eco.listed, eco.freeSince, eco.interest] as Record<string, unknown>[]) {
    for (const id of Object.keys(store)) if (gone.has(id)) delete store[id];
  }
  for (const team of Object.values(world.nationalTeams)) team.squad = team.squad.filter((id) => !gone.has(id));
  for (const club of Object.values(world.clubs)) if (club.squad.some((id) => gone.has(id))) club.squad = club.squad.filter((id) => !gone.has(id));
  return summary;
}
