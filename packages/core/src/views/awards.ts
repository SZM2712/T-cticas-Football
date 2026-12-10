// Vista de premios: galas pasadas con su clasificación y, antes de la gala, los nominados.
// Solo lectura. El mérito interno de cada candidatura nunca se muestra: solo sus datos y votos.

import { AWARD_ORDER } from "../media/awards";
import type { World } from "../types/domain";
import type { AwardKind, AwardNominee, AwardSubject } from "../types/media";
import { displayName } from "./player";

export interface AwardRow {
  id: string;
  kind: AwardSubject["kind"];
  name: string;
  club?: string;
  /** Puntos de la votación (o de la Bota de Oro); ausente antes de la gala. */
  points?: number;
  line: AwardNominee["line"];
  goal?: { minute: number; kind: string; against: string; competition: string };
  winner: boolean;
}

export interface AwardBlock {
  kind: AwardKind;
  rows: AwardRow[];
}

export interface AwardsSeasonView {
  season: number;
  gala: number;
  presented: boolean;
  awards: AwardBlock[];
}

/** Filas que se muestran por premio. */
const SHOWN: Record<AwardKind, number> = { bestPlayer: 10, bestKeeper: 5, topScorer: 10, bestGoal: 10, bestCoach: 5 };

function nameOf(world: World, s: AwardSubject): string {
  if (s.kind === "player") {
    const p = world.players[s.id];
    return p ? displayName(p) : s.id;
  }
  if (s.kind === "manager") return world.managers[s.id]?.name ?? s.id;
  const st = world.staff[s.id];
  return st ? `${st.firstName} ${st.lastName}` : s.id;
}

function row(world: World, n: AwardNominee, winner: boolean, points?: number): AwardRow {
  const r: AwardRow = { id: n.subject.id, kind: n.subject.kind, name: nameOf(world, n.subject), line: n.line, winner };
  const club = n.club ? world.clubs[n.club] : undefined;
  if (club) r.club = club.name;
  if (points !== undefined) r.points = points;
  if (n.goal) {
    const against = world.clubs[n.goal.against]?.name ?? n.goal.against;
    r.goal = { minute: n.goal.minute, kind: n.goal.kind, against, competition: n.goal.competition };
  }
  return r;
}

export function awardsView(world: World): AwardsSeasonView[] {
  return [...world.media.awards].reverse().map((rec) => {
    const awards: AwardBlock[] = [];
    for (const kind of AWARD_ORDER) {
      const res = rec.results.find((r) => r.kind === kind);
      if (rec.presented && res) {
        const won = new Set(res.winners.map((w) => w.id));
        awards.push({ kind, rows: res.ranking.slice(0, SHOWN[kind]).map((x) => row(world, x.nominee, won.has(x.nominee.subject.id), x.points)) });
      } else if (!rec.presented) {
        // Antes de la gala: nominados en orden alfabético (el mérito no se desvela).
        const noms = (rec.nominees[kind] ?? []).map((n) => row(world, n, false));
        if (kind !== "topScorer") noms.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        if (noms.length) awards.push({ kind, rows: kind === "topScorer" ? noms.slice(0, SHOWN.topScorer) : noms });
      }
    }
    return { season: rec.season, gala: rec.gala, presented: rec.presented, awards };
  });
}
