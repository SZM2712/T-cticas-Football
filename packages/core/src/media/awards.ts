// Premios anuales (Fase 6A): mejor jugador del mundo, Bota de Oro, mejor portero, mejor gol y
// mejor entrenador, como en la vida real.
// - Al cerrar la temporada se calculan los nominados con sus datos (antes de que las
//   estadísticas pasen a la trayectoria). La Bota de Oro sigue la regla real: goles de liga ×
//   coeficiente según la fuerza de la liga, y se comparte si hay empate.
// - La gala llega a finales de octubre: así cuentan los torneos de selecciones del verano.
//   Vota un periodista por nación (con algo de ruido y de patriotismo); el mejor gol lo
//   votan los aficionados entre los diez finalistas.
// - Consecuencias que se recuerdan (regla 5): reputación, ánimo y recuerdo del premiado; el
//   finalista con ego que se queda sin nada se lo toma mal; correo al club humano.
// Todo el azar sale de `worldRng().fork("awards/…")`, sin tocar otros streams.

import { POSITION_LINE } from "../config/attributes";
import {
  AWARD_COACH_WEIGHTS, AWARD_EFFECTS, AWARD_KEEPER_WEIGHTS, AWARD_MIN_MINUTES, AWARD_NOMINEES, AWARD_PLAYER_WEIGHTS,
  AWARD_TITLES, AWARD_VOTE_NOISE, AWARD_VOTE_PATRIOT, AWARD_VOTE_POINTS, AWARDS_GALA_DELAY_DAYS, BEST_GOAL, GOLDEN_SHOE,
} from "../config/media";
import type { Rng } from "../rng/rng";
import { notify, remember } from "../social/store";
import type { Competition, Player, World } from "../types/domain";
import type { ClubId, GameDay, PlayerId } from "../types/ids";
import type { AwardKind, AwardNominee, AwardResult, AwardsSeason, AwardSubject } from "../types/media";
import { clamp, round } from "../util/math";
import { worldRng } from "../world/rng";

// ── Fuerza de las ligas ─────────────────────────────────────────────────────

/**
 * Coeficiente de la Bota de Oro de cada liga: las primeras divisiones se ordenan por la reputación
 * media de sus clubes (5 primeras ×2, hasta la 22.ª ×1,5, resto ×1); las segundas, ×1.
 */
export function leagueCoefficients(world: World): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of Object.values(world.leagues)) if (l.tier !== 1) out.set(l.id, GOLDEN_SHOE.coef[2]);
  const strength = Object.values(world.leagues).filter((l) => l.tier === 1).map((l) => {
    const reps = l.clubs.map((c) => world.clubs[c]?.reputation ?? 0);
    return { id: l.id, s: reps.reduce((a, b) => a + b, 0) / Math.max(1, reps.length) };
  }).sort((a, b) => b.s - a.s || a.id.localeCompare(b.id));
  strength.forEach((l, i) => out.set(l.id, i < GOLDEN_SHOE.top ? GOLDEN_SHOE.coef[0] : i < GOLDEN_SHOE.middle ? GOLDEN_SHOE.coef[1] : GOLDEN_SHOE.coef[2]));
  return out;
}

/** Liga de una competición de liga (por sus participantes). */
function leagueOfComp(world: World, comp: Competition): string | undefined {
  const first = comp.participants[0];
  return first ? world.clubs[first]?.leagueId ?? undefined : undefined;
}

// ── Totales de la temporada ─────────────────────────────────────────────────

interface Line {
  club: string;
  minutes: number;
  apps: number;
  goals: number;
  assists: number;
  ratingSum: number;
  cleanSheets: number;
  saves: number;
  conceded: number;
  leagueGoals: number;
  league?: string;
  /** Partidos en cada competición (para los títulos). */
  byComp: Map<string, { apps: number; team: string }>;
}

function seasonLines(world: World, season: number): Map<string, Line> {
  const out = new Map<string, Line>();
  for (const compId of Object.keys(world.stats).sort()) {
    const comp = world.competitions[compId];
    if (!comp || comp.season !== season || comp.teamType !== "club" || comp.kind === "friendly") continue;
    const table = world.stats[compId]!;
    for (const pid of Object.keys(table).sort()) {
      const st = table[pid]!;
      let l = out.get(pid);
      if (!l) {
        l = { club: st.team, minutes: 0, apps: 0, goals: 0, assists: 0, ratingSum: 0, cleanSheets: 0, saves: 0, conceded: 0, leagueGoals: 0, byComp: new Map() };
        out.set(pid, l);
      }
      l.minutes += st.minutes;
      l.apps += st.apps;
      l.goals += st.goals;
      l.assists += st.assists;
      l.ratingSum += st.ratingSum;
      l.cleanSheets += st.cleanSheets ?? 0;
      l.saves += st.detail?.saves ?? 0;
      l.conceded += st.detail?.conceded ?? 0;
      l.byComp.set(compId, { apps: st.apps, team: st.team });
      if (comp.kind === "league") {
        l.leagueGoals += st.goals;
        const league = leagueOfComp(world, comp);
        if (league) l.league = league;
        l.club = st.team;
      }
    }
  }
  return out;
}

/** Títulos de club ganados en la temporada (mérito extra para quien jugó lo suficiente). */
function clubTitles(world: World, season: number, l: Line, coefs: Map<string, number>): number {
  let bonus = 0;
  for (const [compId, x] of l.byComp) {
    const comp = world.competitions[compId]!;
    if (comp.status !== "finished" || comp.winner !== x.team || x.apps < AWARD_TITLES.minApps || comp.season !== season) continue;
    if (comp.kind === "league") bonus += AWARD_TITLES.league * ((coefs.get(leagueOfComp(world, comp) ?? "") ?? 1) / 2);
    else if (comp.kind === "cup") bonus += AWARD_TITLES.cup;
    else if (comp.kind === "continentalClub") bonus += AWARD_TITLES.continentalClub;
  }
  return bonus;
}

const subjectPlayer = (id: string): AwardSubject => ({ kind: "player", id });

// ── Nominados (al cerrar la temporada) ──────────────────────────────────────

/** Calcula los nominados de la temporada y programa la gala. */
export function seasonAwards(world: World, season: number, day: GameDay): void {
  if (world.media.awards.some((a) => a.season === season)) return;
  const coefs = leagueCoefficients(world);
  const lines = seasonLines(world, season);
  const rng = worldRng(world).fork(`awards/${season}`);
  const record: AwardsSeason = { season, gala: (day + AWARDS_GALA_DELAY_DAYS) as GameDay, presented: false, nominees: {}, results: [] };

  const players: AwardNominee[] = [];
  const keepers: AwardNominee[] = [];
  for (const [pid, l] of lines) {
    const p = world.players[pid];
    if (!p || l.minutes < AWARD_MIN_MINUTES || !l.apps) continue;
    const strength = (coefs.get(l.league ?? "") ?? 1) / 2;
    const rating = l.ratingSum / l.apps;
    const titles = clubTitles(world, season, l, coefs);
    const nominee = (score: number, line: AwardNominee["line"]): AwardNominee => ({ subject: subjectPlayer(pid), club: l.club, score: round(score, 3), line });
    if (POSITION_LINE[p.position] === "GK") {
      const w = AWARD_KEEPER_WEIGHTS;
      const savePct = l.saves + l.conceded > 0 ? (100 * l.saves) / (l.saves + l.conceded) : 70;
      const score = strength * ((rating - 6.5) * w.rating + (l.cleanSheets / l.apps) * w.cleanSheets + (savePct - 70) * w.savePct) + titles + p.reputation * w.fame;
      keepers.push(nominee(score, { apps: l.apps, rating: round(rating, 2), cleanSheets: l.cleanSheets }));
    } else {
      const w = AWARD_PLAYER_WEIGHTS;
      const score = strength * ((rating - 6.5) * w.rating + (l.goals * w.goals + l.assists * w.assists) / l.apps) + titles + p.reputation * w.fame;
      players.push(nominee(score, { apps: l.apps, goals: l.goals, assists: l.assists, rating: round(rating, 2) }));
    }
  }
  const top = (xs: AwardNominee[], n: number) => xs.sort((a, b) => b.score - a.score || a.subject.id.localeCompare(b.subject.id)).slice(0, n);
  record.nominees.bestPlayer = top(players, AWARD_NOMINEES.bestPlayer);
  record.nominees.bestKeeper = top(keepers, AWARD_NOMINEES.bestKeeper);

  // Bota de Oro: goles de liga × coeficiente (se decide ya; se entrega en la gala).
  const shoe: AwardNominee[] = [];
  for (const [pid, l] of lines) {
    // Como la real, solo cuenta la primera división de cada país.
    if (!l.leagueGoals || !l.league || world.leagues[l.league]?.tier !== 1) continue;
    const points = l.leagueGoals * (coefs.get(l.league) ?? 1);
    shoe.push({ subject: subjectPlayer(pid), club: l.club, score: points, line: { goals: l.leagueGoals, points } });
  }
  record.nominees.topScorer = top(shoe, AWARD_NOMINEES.topScorer);
  record.nominees.bestCoach = top(coachCandidates(world, season, coefs), AWARD_NOMINEES.bestCoach);
  record.nominees.bestGoal = goalFinalists(world, season, rng.fork("goal"));
  world.media.awards.push(record);
  world.events.push({ day, type: "awards.nominees", data: { season } });

  // Correo al club humano cuyo jugador o técnico está nominado.
  for (const kind of ["bestPlayer", "bestKeeper", "bestCoach"] as const) {
    for (const n of record.nominees[kind] ?? []) {
      const club = n.club as ClubId | undefined;
      if (!club || !world.dressing[club]) continue;
      notify(world, day, club, "awardNominated", { ...(n.subject.kind === "player" ? { player: n.subject.id as PlayerId } : {}), ref: kind });
    }
  }
}

/** Candidatos a mejor entrenador: quien dirige cada club de liga al cerrar, por lo que superó lo esperado y sus títulos. */
function coachCandidates(world: World, season: number, coefs: Map<string, number>): AwardNominee[] {
  const out: AwardNominee[] = [];
  const w = AWARD_COACH_WEIGHTS;
  for (const compId of Object.keys(world.competitions).sort()) {
    const comp = world.competitions[compId]!;
    // Solo primeras divisiones: el técnico del año sale de la élite (o de un título continental).
    if (comp.season !== season || comp.kind !== "league" || comp.teamType !== "club" || !comp.ranking || (comp.tier ?? 1) !== 1) continue;
    const league = leagueOfComp(world, comp);
    const strength = (coefs.get(league ?? "") ?? 1) / 2;
    comp.ranking.forEach((club, i) => {
      const position = i + 1;
      const expected = world.economy.expected[club] ?? position;
      let score = (expected - position) * w.overachieve * strength;
      for (const c of Object.values(world.competitions)) {
        if (c.season !== season || c.winner !== club || c.status !== "finished") continue;
        if (c.kind === "league" && c.id === comp.id) score += w.league * strength;
        else if (c.kind === "cup") score += w.cup;
        else if (c.kind === "continentalClub") score += w.continentalClub;
      }
      const subject = coachOf(world, club);
      if (subject) out.push({ subject, club, score: round(score, 3), line: { position, expected } });
    });
  }
  return out;
}

/** Técnico de un club: el humano que lo dirige o el primer entrenador de la IA. */
function coachOf(world: World, club: string): AwardSubject | undefined {
  for (const mid of Object.keys(world.managers).sort()) if (world.managers[mid]!.clubId === club) return { kind: "manager", id: mid };
  for (const sid of Object.keys(world.staff).sort()) {
    const s = world.staff[sid]!;
    if (s.role === "headCoach" && s.clubId === club) return { kind: "staff", id: sid };
  }
  return undefined;
}

/** Diez finalistas al mejor gol: tipo de gol, importancia, si decidió al final y la calidad del autor. */
function goalFinalists(world: World, season: number, rng: Rng): AwardNominee[] {
  const cands: AwardNominee[] = [];
  for (const mid of Object.keys(world.matches).sort()) {
    const m = world.matches[mid]!;
    const comp = world.competitions[m.competitionId];
    if (!m.result || !comp || comp.season !== season || comp.kind === "friendly") continue;
    const finalLeg = m.decisive && comp.kind !== "league";
    for (const g of m.result.goals) {
      const base = BEST_GOAL.kind[g.kind];
      const p = world.players[g.scorer];
      if (base === undefined || !p) continue;
      const scored = g.side === 0 ? m.result.home : m.result.away;
      const other = g.side === 0 ? m.result.away : m.result.home;
      let score = base + (p.technical.technique + p.technical.longShots) / 40;
      if (finalLeg) score += BEST_GOAL.final;
      if (g.minute >= 80 && Math.abs(scored - other) <= 1) score += BEST_GOAL.late;
      if (comp.kind === "continentalClub" || comp.kind === "worldCup" || comp.kind === "continentalCup") score += BEST_GOAL.continental;
      const against = g.side === 0 ? m.away : m.home;
      cands.push({
        subject: subjectPlayer(g.scorer), club: g.side === 0 ? m.home : m.away, score,
        line: {}, goal: { match: m.id, minute: g.minute, kind: g.kind, against, competition: comp.nameKey },
      });
    }
  }
  // Lo vistoso no está en los datos: cada gol suma algo de espectáculo (solo los mejores candidatos).
  cands.sort((a, b) => b.score - a.score || (a.goal!.match + a.goal!.minute).localeCompare(b.goal!.match + b.goal!.minute));
  const pool = cands.slice(0, 200);
  for (const c of pool) c.score = round(c.score + rng.range(0, BEST_GOAL.spectacle), 3);
  return pool.sort((a, b) => b.score - a.score || (a.goal!.match + a.goal!.minute).localeCompare(b.goal!.match + b.goal!.minute)).slice(0, AWARD_NOMINEES.bestGoal);
}

// ── Gala ────────────────────────────────────────────────────────────────────

/** Nación del nominado (para el sesgo de los votantes). */
function nationOf(world: World, s: AwardSubject): string | undefined {
  if (s.kind === "player") return world.players[s.id]?.nationality;
  if (s.kind === "staff") return world.staff[s.id]?.nationality;
  return undefined;
}

/** Votación: un periodista por nación reparte 6-4-3-2-1 entre sus cinco favoritos. */
function vote(world: World, nominees: AwardNominee[], rng: Rng): { nominee: AwardNominee; points: number }[] {
  const points = new Map<AwardNominee, number>(nominees.map((n) => [n, 0]));
  for (const nation of Object.keys(world.nations).sort()) {
    const r = rng.fork(nation);
    const seen = nominees.map((n) => ({ n, v: n.score + r.normal(0, AWARD_VOTE_NOISE) + (nationOf(world, n.subject) === nation ? AWARD_VOTE_PATRIOT : 0) }))
      .sort((a, b) => b.v - a.v || a.n.subject.id.localeCompare(b.n.subject.id));
    seen.slice(0, AWARD_VOTE_POINTS.length).forEach((x, i) => points.set(x.n, points.get(x.n)! + AWARD_VOTE_POINTS[i]!));
  }
  return nominees.map((n) => ({ nominee: n, points: points.get(n)! }))
    .sort((a, b) => b.points - a.points || b.nominee.score - a.nominee.score || a.nominee.subject.id.localeCompare(b.nominee.subject.id));
}

/** Mérito extra de los torneos de selecciones del verano (terminados antes de la gala). */
function summerBonus(world: World, season: number, nominees: AwardNominee[]): void {
  for (const comp of Object.values(world.competitions)) {
    if (comp.season !== season + 1 || comp.status !== "finished" || !comp.winner) continue;
    const bonus = comp.kind === "worldCup" ? AWARD_TITLES.worldCup : comp.kind === "continentalCup" ? AWARD_TITLES.continentalCup : 0;
    if (!bonus) continue;
    const table = world.stats[comp.id] ?? {};
    for (const n of nominees) {
      const st = table[n.subject.id];
      if (n.subject.kind === "player" && st && st.team === comp.winner && st.apps >= 3) n.score = round(n.score + bonus, 3);
    }
  }
}

/** El día de la gala: votaciones, premios y sus consecuencias. */
export function dailyAwards(world: World, day: GameDay): void {
  for (const rec of world.media.awards) {
    if (rec.presented || rec.gala > day) continue;
    rec.presented = true;
    const rng = worldRng(world).fork(`awards/${rec.season}/gala`);
    const results: AwardResult[] = [];
    for (const kind of ["bestPlayer", "bestKeeper", "bestCoach"] as const) {
      const noms = (rec.nominees[kind] ?? []).map((n) => ({ ...n, line: { ...n.line } }));
      if (!noms.length) continue;
      if (kind !== "bestCoach") summerBonus(world, rec.season, noms);
      const ranking = vote(world, noms, rng.fork(kind));
      results.push({ kind, winners: [ranking[0]!.nominee.subject], ranking });
    }
    const shoe = rec.nominees.topScorer ?? [];
    if (shoe.length) {
      const best = shoe[0]!.score;
      results.push({ kind: "topScorer", winners: shoe.filter((n) => n.score === best).map((n) => n.subject), ranking: shoe.map((n) => ({ nominee: n, points: n.score })) });
    }
    const goals = rec.nominees.bestGoal ?? [];
    if (goals.length) {
      // Votan los aficionados: pesa lo vistoso y lo conocido que es el autor.
      const g = rng.fork("fans");
      const weights = goals.map((n) => Math.max(0.01, n.score) ** 2 * (1 + (world.players[n.subject.id]?.reputation ?? 0)) * g.range(0.6, 1.4));
      const total = weights.reduce((a, b) => a + b, 0);
      // Puntos = % de los votos de los aficionados.
      const ranking = goals.map((n, i) => ({ nominee: n, points: round((100 * weights[i]!) / total, 1) }))
        .sort((a, b) => b.points - a.points || a.nominee.subject.id.localeCompare(b.nominee.subject.id));
      results.push({ kind: "bestGoal", winners: [ranking[0]!.nominee.subject], ranking });
    }
    rec.results = results;
    for (const r of results) applyAward(world, day, r);
    world.events.push({ day, type: "awards.gala", data: { season: rec.season } });
  }
}

/** Consecuencias: reputación, ánimo y recuerdo del premiado; enfado del finalista con ego. */
function applyAward(world: World, day: GameDay, r: AwardResult): void {
  const rep = AWARD_EFFECTS.reputation[r.kind];
  for (const w of r.winners) {
    const club = r.ranking.find((x) => x.nominee.subject.id === w.id)?.nominee.club as ClubId | undefined;
    world.events.push({ day, type: "award.won", data: { kind: r.kind, winner: w.id, club: club ?? "" } });
    if (w.kind === "player") {
      const p = world.players[w.id];
      if (!p) continue;
      p.reputation = round(clamp(p.reputation + rep, 0, 1), 4);
      p.state.morale = round(clamp(p.state.morale + AWARD_EFFECTS.morale, -1, 1), 4);
      remember(world, day, { owner: p.id, about: [], kind: "awardWon", valence: 0.8, intensity: r.kind === "bestPlayer" ? 1 : 0.7, publicness: "public", source: `award:${r.kind}` });
      if (p.clubId && world.dressing[p.clubId]) notify(world, day, p.clubId, "awardWon", { player: p.id, ref: r.kind });
    } else if (w.kind === "manager") {
      const m = world.managers[w.id];
      if (!m) continue;
      m.reputation = round(clamp(m.reputation + rep, 0, 1), 4);
      if (m.clubId) notify(world, day, m.clubId, "awardCoach", { ref: r.kind });
    } else {
      const s = world.staff[w.id];
      if (s) s.reputation = round(clamp(s.reputation + rep, 0, 1), 4);
    }
  }
  if (r.kind !== "bestPlayer" && r.kind !== "bestKeeper") return;
  // Finalistas (podio) que se quedan sin premio: a quien tiene mucho ego le escuece.
  for (const x of r.ranking.slice(1, 3)) {
    const p: Player | undefined = world.players[x.nominee.subject.id];
    if (!p || p.psych.ego < AWARD_EFFECTS.snubEgo) continue;
    p.state.morale = round(clamp(p.state.morale + AWARD_EFFECTS.snubMorale, -1, 1), 4);
    const winner = r.winners[0];
    remember(world, day, {
      owner: p.id, about: winner?.kind === "player" ? [{ kind: "player", id: winner.id as PlayerId }] : [], kind: "awardSnub",
      valence: -0.5, intensity: 0.6, publicness: "public", source: `award:${r.kind}`,
    });
    if (p.clubId && world.dressing[p.clubId]) notify(world, day, p.clubId, "awardSnub", { player: p.id, ref: r.kind });
  }
}

/** Para las vistas: tipo de premio en orden de gala. */
export const AWARD_ORDER: AwardKind[] = ["bestPlayer", "bestKeeper", "topScorer", "bestGoal", "bestCoach"];
