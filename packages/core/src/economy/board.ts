// Directiva (Fase 6, DISEÑO §11.2, §11.5 y §11.6): objetivo de la temporada, confianza en el
// técnico, advertencia, ultimátum y despido; y el proyecto deportivo que respalda (o no), con el
// que se puede retener a un jugador o convencer a un fichaje.

import {
  BOARD_CONTEXT, BOARD_GRACE_DAYS, BOARD_IDENTITY, BOARD_REVIEW_DAYS, BOARD_ULTIMATUM, BOARD_WARNING, BOARD_WEIGHTS, FFP_DEBT_SHARE, PROJECT_BOOST,
  PROJECT_HORIZON, REP_OBJECTIVE, ULTIMATUM_MATCHES, ULTIMATUM_MIN_MATCHES, ULTIMATUM_PPG, YOUTH_MINUTES_SHARE,
} from "../config/economy";
import { ageOn } from "../time/calendar";
import { leaveClub, signCoach } from "./career";
import { groupTable } from "../competition/standings";
import { teamRating } from "../match/quick";
import { PROMISE_DAYS } from "../config/social";
import { makeCommitment } from "../social/commitments";
import { relieve } from "../social/ego";
import { addTrust, managerOf, managerRef, notify, remember, trustOf } from "../social/store";
import type { Club, Player, World } from "../types/domain";
import { BOARD_IDENTITIES, type Board, type BoardIdentity, type BoardObjective, type Project } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import type { Manager, MeetingObjective } from "../types/social";
import { clamp, round } from "../util/math";
import { worldRng } from "../world/rng";
import { defaultCommercial } from "./commercial";
import { fanMood, pendingDebt, wageBill } from "./finance";
import { book } from "./state";

/** Competición de liga en curso de un club. */
export function leagueOf(world: World, club: ClubId): string | undefined {
  const c = world.clubs[club];
  const league = c?.leagueId ? world.leagues[c.leagueId] : undefined;
  return league?.currentCompetition ?? undefined;
}

/** Puesto actual en la liga (1 = primero) y puntos. */
export function leagueStanding(world: World, club: ClubId): { position: number; points: number; played: number; size: number } | undefined {
  const comp = leagueOf(world, club);
  if (!comp || !world.competitions[comp]) return undefined;
  const table = groupTable(world, comp, 0, world.competitions[comp]!.participants);
  const i = table.findIndex((r) => r.team === club);
  if (i < 0) return undefined;
  return { position: i + 1, points: table[i]!.points, played: table[i]!.played, size: table.length };
}

/**
 * Puesto esperado de cada club en su liga por la fuerza actual de su plantilla (lo que ven
 * prensa y directiva al empezar la temporada), no por la calidad con la que se generó: si no,
 * las expectativas se quedan atrás de la realidad y las crisis por resultados crecen solas.
 */
export function setExpectations(world: World): void {
  for (const league of Object.values(world.leagues)) {
    const strength = new Map(league.clubs.map((id) => [id, teamRating(world, id)] as const));
    const clubs = [...league.clubs].sort(
      (a, b) => strength.get(b)! - strength.get(a)! || (world.clubs[b]?.quality ?? 0) - (world.clubs[a]?.quality ?? 0) || a.localeCompare(b),
    );
    clubs.forEach((id, i) => (world.economy.expected[id] = i + 1));
  }
}

/** Objetivo que fija la directiva a partir del puesto esperado y su ambición. */
function objectiveFor(world: World, club: Club, b: Pick<Board, "ambition" | "patience" | "identity">): { objective: BoardObjective; target: number } {
  const exp = world.economy.expected[club.id] ?? 10;
  const size = club.leagueId ? (world.leagues[club.leagueId]?.clubs.length ?? 20) : 20;
  const tier = club.leagueId ? (world.leagues[club.leagueId]?.tier ?? 1) : 1;
  // La ambición exige algo por encima de lo esperado; la paciencia da margen; la identidad, su sesgo.
  const target = clamp(Math.round(exp - 2 * (b.ambition - 0.5) + 2 * b.patience + BOARD_IDENTITY[b.identity].target), 1, size);
  if (tier === 2) return { objective: target <= 3 ? "promotion" : target <= size / 2 ? "topHalf" : "survival", target };
  return { objective: target <= 1 ? "title" : target <= 5 ? "europe" : target <= size / 2 ? "topHalf" : "survival", target };
}

/** Directiva, negocio y trayectoria de un club cuando lo dirige un humano. */
export function ensureClubOffice(world: World, clubId: ClubId): void {
  const club = world.clubs[clubId];
  if (!club) return;
  if (!world.economy.boards[clubId]) {
    const rng = worldRng(world).fork(`board/${clubId}`);
    const identity = identityFor(club, rng.range(0, 1));
    const b: Board = {
      club: clubId, identity, patience: round(clamp(rng.range(0.2, 0.8) + BOARD_IDENTITY[identity].patience, 0, 1), 3),
      ambition: round(clamp(club.reputation + rng.normal(0, 0.15) + (identity === "ambitious" ? 0.15 : 0), 0, 1), 3),
      confidence: 0.2, objective: "topHalf", targetPosition: 10, stage: "ok", failedProjects: 0, lastReview: world.meta.today,
    };
    if (world.economy.expected[clubId] === undefined) setExpectations(world);
    const o = objectiveFor(world, club, b);
    b.objective = o.objective;
    b.targetPosition = o.target;
    world.economy.boards[clubId] = b;
  }
  world.economy.commercial[clubId] ??= defaultCommercial(world);
  const mgr = managerOf(world, clubId);
  if (mgr) {
    const career = (world.economy.careers[mgr.id] ??= []);
    if (!career.some((s) => s.club === clubId && s.to === undefined)) career.push({ club: clubId, from: world.meta.today, reason: "hired", objectivesMet: 0, titles: 0 });
    if (world.economy.coachContracts[mgr.id]?.club !== clubId) signCoach(world, mgr, clubId, world.meta.today);
  }
}

/**
 * Identidad de la directiva según el club: los grandes tienden a ambiciosos o de negocio, los de
 * buena cantera a la cantera, los modestos a conservadores; siempre con margen para la sorpresa.
 */
function identityFor(club: Club, roll: number): BoardIdentity {
  const w: Record<BoardIdentity, number> = {
    business: 0.6 + club.reputation, sporting: 1, youth: 0.4 + 1.5 * club.facilities.youth, ambitious: 0.3 + club.reputation,
    conservative: 1.4 - club.reputation, institutional: 0.4 + 0.6 * club.reputation,
  };
  const total = BOARD_IDENTITIES.reduce((s, k) => s + w[k], 0);
  let acc = 0;
  for (const k of BOARD_IDENTITIES) {
    acc += w[k] / total;
    if (roll < acc) return k;
  }
  return "sporting";
}

/** Directiva de cantera: cuántos minutos de liga juegan los menores de 21 (−1..1 frente a lo que pide). */
function youthScore(world: World, club: ClubId): number {
  const comp = leagueOf(world, club);
  const stats = comp ? world.stats[comp] : undefined;
  if (!stats) return 0;
  let young = 0;
  let all = 0;
  for (const id of Object.keys(stats).sort()) {
    const s = stats[id]!;
    if (s.team !== club) continue;
    all += s.minutes;
    const p = world.players[id];
    if (p && ageOn(p.birthDay, world.meta.today) <= 21) young += s.minutes;
  }
  return all ? clamp((young / all - YOUTH_MINUTES_SHARE) / YOUTH_MINUTES_SHARE, -1, 1) : 0;
}

/** Dureza según el contexto: cumplió el año pasado o ganó algo (más margen), crisis (menos). */
function contextScore(world: World, club: ClubId, mgr: Manager): number {
  const stints = (world.economy.careers[mgr.id] ?? []).filter((s) => s.club === club);
  const stint = stints[stints.length - 1];
  const crisis = world.economy.accounts[club]?.stress === "crisis";
  return (stint && stint.objectivesMet > 0 ? BOARD_CONTEXT.metLastSeason : 0) + (stint && stint.titles > 0 ? BOARD_CONTEXT.title : 0) + (crisis ? BOARD_CONTEXT.crisis : 0);
}

/** Objetivos de la temporada nueva para todas las directivas de clubes dirigidos por humanos. */
export function seasonObjectives(world: World): void {
  for (const id of Object.keys(world.economy.boards).sort()) {
    const b = world.economy.boards[id]!;
    const club = world.clubs[id as ClubId];
    if (!club) continue;
    const o = objectiveFor(world, club, b);
    // Un proyecto respaldado fija su propio objetivo.
    const proj = b.project && b.project.support !== "none" ? projectTarget(world, club, b.project.objective) : undefined;
    b.objective = proj?.objective ?? o.objective;
    b.targetPosition = proj?.target ?? o.target;
    b.stage = b.stage === "ultimatum" ? "warning" : b.stage;
    delete b.ultimatum;
  }
}

function projectTarget(world: World, club: Club, obj: MeetingObjective): { objective: BoardObjective; target: number } {
  const size = club.leagueId ? (world.leagues[club.leagueId]?.clubs.length ?? 20) : 20;
  const tier = club.leagueId ? (world.leagues[club.leagueId]?.tier ?? 1) : 1;
  if (obj === "title") return tier === 2 ? { objective: "promotion", target: 1 } : { objective: "title", target: 1 };
  if (obj === "europe") return tier === 2 ? { objective: "promotion", target: 2 } : { objective: "europe", target: 5 };
  if (obj === "topHalf") return { objective: "topHalf", target: Math.floor(size / 2) };
  return { objective: "survival", target: size - 3 };
}

/** Ingrediente de forma: últimos resultados del club (−1..1). */
function formScore(world: World, club: ClubId): number {
  const f = (world.media.form[club] ?? "").slice(-5);
  if (!f.length) return 0;
  return [...f].reduce((s, r) => s + (r === "W" ? 1 : r === "L" ? -1 : 0), 0) / f.length;
}

/** Finanzas: −1 si está fuera del fair play (deuda o masa salarial), +algo si hay margen. */
function financeScore(world: World, club: Club): number {
  const revenue = club.finances.revenue * 1e6;
  if (club.finances.balance - pendingDebt(world, club.id) < -revenue * FFP_DEBT_SHARE) return -1;
  if (wageBill(world, club.id) > club.finances.wageBudget) return -0.6;
  return clamp(club.finances.balance / revenue, -0.5, 0.5);
}

/** Revisión periódica de la directiva: la confianza se mueve y, si se hunde, avisos y despido. */
export function reviewBoards(world: World, day: GameDay): void {
  for (const id of Object.keys(world.economy.boards).sort()) {
    const b = world.economy.boards[id]!;
    const club = world.clubs[id as ClubId];
    const mgr = managerOf(world, id);
    if (!club || !mgr || day - b.lastReview < BOARD_REVIEW_DAYS) continue;
    b.lastReview = day;
    if (day - mgr.sinceDay < BOARD_GRACE_DAYS) continue;
    const st = leagueStanding(world, club.id);
    if (!st || st.played < 3) continue;
    const pos = clamp((b.targetPosition - st.position) / Math.max(3, st.size / 4), -1, 1);
    const recentCase = Object.values(world.media.cases).some((c) => c.club === club.id && c.sanctions?.length && day - c.openedDay < 60);
    const ident = BOARD_IDENTITY[b.identity];
    const k = ident.weights;
    const delta = BOARD_WEIGHTS.position * k.position * pos + BOARD_WEIGHTS.form * k.form * formScore(world, club.id)
      + BOARD_WEIGHTS.finances * k.finances * financeScore(world, club) + BOARD_WEIGHTS.fans * k.fans * fanMood(club)
      - (recentCase ? BOARD_WEIGHTS.discipline * k.discipline : 0) + (ident.youth ? ident.youth * youthScore(world, club.id) : 0);
    // El contexto (lo que ya ganó, la crisis) frena o acelera la caída de confianza.
    const context = contextScore(world, club.id, mgr);
    const adj = delta < 0 ? delta * (1 - context) : delta;
    b.confidence = round(clamp(b.confidence * (1 - 0.03 * (1 - b.patience)) + adj, -1, 1), 3);
    if (b.stage === "ultimatum" && b.ultimatum) {
      if (day >= b.ultimatum.deadline) {
        if (st.points - b.ultimatum.startPoints >= b.ultimatum.points) {
          b.stage = "warning";
          b.confidence = round(Math.max(b.confidence, BOARD_WARNING + 0.05), 3);
          delete b.ultimatum;
          notify(world, day, club.id, "boardReview");
        } else sackManager(world, club.id, mgr, day);
      }
      continue;
    }
    // El ultimátum cubre las próximas ULTIMATUM_MATCHES jornadas de liga (nunca menos de ULTIMATUM_MIN_MATCHES).
    const next = b.confidence < BOARD_ULTIMATUM
      ? Object.values(world.matches)
        .filter((m) => !m.result && (m.home === club.id || m.away === club.id) && m.day > day && world.competitions[m.competitionId]?.kind === "league")
        .sort((x, y) => x.day - y.day || x.id.localeCompare(y.id))
        .slice(0, ULTIMATUM_MATCHES)
      : [];
    // Sin jornadas suficientes por delante no hay ultimátum justo: el veredicto llega al cerrar la temporada.
    if (b.confidence < BOARD_ULTIMATUM && next.length < ULTIMATUM_MIN_MATCHES) {
      if (b.stage === "ok") {
        b.stage = "warning";
        notify(world, day, club.id, "boardWarning");
      }
    } else if (b.confidence < BOARD_ULTIMATUM) {
      b.stage = "ultimatum";
      b.ultimatum = { points: Math.ceil(ULTIMATUM_PPG * next.length), deadline: (next[next.length - 1]!.day + 1) as GameDay, startPoints: st.points };
      notify(world, day, club.id, "boardUltimatum");
      world.events.push({ day, type: "board.ultimatum", data: { club: club.id, manager: mgr.id, points: b.ultimatum.points } });
    } else if (b.confidence < BOARD_WARNING && b.stage === "ok") {
      b.stage = "warning";
      notify(world, day, club.id, "boardWarning");
      world.events.push({ day, type: "board.warning", data: { club: club.id, manager: mgr.id } });
    } else if (b.confidence > BOARD_WARNING + 0.1 && b.stage === "warning") b.stage = "ok";
  }
}

/** Despido: el técnico queda en paro (cobra su indemnización), el vestuario simulado desaparece y el club busca técnico. */
export function sackManager(world: World, club: ClubId, mgr: Manager, day: GameDay): void {
  if (mgr.clubId !== club) return;
  world.events.push({ day, type: "board.sacked", data: { club, manager: mgr.id } });
  leaveClub(world, mgr, "sacked", day);
}

/** Cierre de temporada de la directiva: objetivo cumplido o no, y el proyecto. */
export function seasonReview(world: World, finalPositions: ReadonlyMap<string, number>, champions: ReadonlySet<string>, day: GameDay): void {
  for (const id of Object.keys(world.economy.boards).sort()) {
    const b = world.economy.boards[id]!;
    const mgr = managerOf(world, id);
    const pos = finalPositions.get(id);
    if (!mgr || pos === undefined) continue;
    const met = pos <= b.targetPosition;
    b.confidence = round(clamp(b.confidence + (met ? 0.3 : -0.25), -1, 1), 3);
    // Objetivo fallado y sin crédito: la directiva no espera a la temporada siguiente.
    if (!met && b.confidence < BOARD_ULTIMATUM && b.stage !== "ok") {
      sackManager(world, id as ClubId, mgr, day);
      continue;
    }
    mgr.reputation = round(clamp(mgr.reputation + (met ? REP_OBJECTIVE.met : REP_OBJECTIVE.missed) + (champions.has(id) ? REP_OBJECTIVE.title : 0), 0, 1), 3);
    const stint = world.economy.careers[mgr.id]?.find((s) => s.club === id && s.to === undefined);
    if (stint) {
      if (met) stint.objectivesMet++;
      if (champions.has(id)) stint.titles++;
    }
    const p = b.project;
    if (p && p.support !== "none") {
      const seasons = Math.max(0, world.meta.season - seasonOfDay(world, p.day));
      if (!met && seasons + 1 >= p.horizon) {
        b.failedProjects++;
        delete b.project;
        world.events.push({ day, type: "board.projectFailed", data: { club: id, manager: mgr.id } });
      }
    }
  }
}

function seasonOfDay(world: World, day: GameDay): number {
  return world.meta.season - Math.floor((world.meta.today - day) / 365);
}

/** El técnico presenta un proyecto: la directiva decide cuánto lo respalda. */
export function proposeProject(world: World, clubId: ClubId, p: Omit<Project, "support" | "horizon" | "budgetBoost" | "day">, day: GameDay): Project {
  const b = world.economy.boards[clubId]!;
  const club = world.clubs[clubId]!;
  const revenue = club.finances.revenue * 1e6;
  const exp = world.economy.expected[clubId] ?? 10;
  const size = club.leagueId ? (world.leagues[club.leagueId]?.clubs.length ?? 20) : 20;
  const want = projectTarget(world, club, p.objective).target;
  // Un objetivo muy por encima de lo esperado no se lo cree; muy por debajo, no ilusiona.
  const realism = clamp(1 - Math.abs(exp - want) / Math.max(3, size / 3), 0, 1);
  const money = clamp(club.finances.balance / revenue, -0.5, 0.5);
  const ask = p.investment === "none" ? 0 : p.investment === "transfers" ? 0.15 : 0.1;
  const score = 0.35 * b.confidence + 0.4 * realism + 0.3 * money - ask - 0.15 * b.failedProjects + (p.youth ? 0.05 : 0) + 0.1 * (b.ambition - 0.5)
    + identityFit(b.identity, p);
  const support: Project["support"] = score > 0.35 ? "full" : score > 0.1 ? "partial" : "none";
  const project: Project = {
    ...p, day, support, horizon: PROJECT_HORIZON[support],
    budgetBoost: Math.round(revenue * PROJECT_BOOST[support] * (p.investment === "transfers" ? 2 : 1)),
  };
  b.project = project;
  if (support !== "none") {
    club.finances.transferBudget += project.budgetBoost;
    if (p.investment === "facilities" || p.investment === "youthAcademy") {
      book(world, clubId, day, "operations", -revenue * 0.03);
      world.economy.investments[clubId] = { kind: p.investment, from: day };
    }
    const o = projectTarget(world, club, p.objective);
    b.objective = o.objective;
    b.targetPosition = o.target;
  }
  notify(world, day, clubId, "projectDecision");
  world.events.push({ day, type: "board.project", data: { club: clubId, support } });
  return project;
}

/** Lo que le gusta (o no) a cada directiva de un proyecto. */
function identityFit(identity: BoardIdentity, p: Pick<Project, "youth" | "investment">): number {
  if (identity === "youth") return p.youth ? 0.15 : -0.05;
  if (identity === "business") return p.investment === "none" ? 0.05 : p.investment === "transfers" ? -0.05 : 0;
  if (identity === "conservative") return p.investment === "transfers" ? -0.1 : 0.03;
  if (identity === "ambitious") return p.investment === "transfers" ? 0.08 : 0;
  if (identity === "institutional") return p.investment === "facilities" || p.investment === "youthAcademy" ? 0.05 : 0;
  return 0;
}

/** Las inversiones aprobadas mejoran las instalaciones poco a poco (cada mes). */
export function monthlyInvestments(world: World): void {
  for (const id of Object.keys(world.economy.investments).sort()) {
    const inv = world.economy.investments[id]!;
    const club = world.clubs[id as ClubId];
    if (!club) continue;
    const key = inv.kind === "facilities" ? "training" : "youth";
    club.facilities[key] = round(Math.min(1, club.facilities[key] + 0.01), 3);
    if (world.meta.today - inv.from > 365) delete world.economy.investments[id];
  }
}

/** Probabilidad de que un jugador se crea el proyecto (para quedarse o para fichar). */
export function pitchChance(world: World, clubId: ClubId, mgr: Manager, p: Player): number {
  const b = world.economy.boards[clubId];
  const proj = b?.project;
  if (!proj || proj.support === "none") return 0.05;
  const club = world.clubs[clubId]!;
  const kept = Object.values(world.commitments).filter((c) => c.madeBy === mgr.id && c.status === "kept").length;
  const broken = Object.values(world.commitments).filter((c) => c.madeBy === mgr.id && c.status === "broken").length;
  const track = (kept - 2 * broken) / Math.max(4, kept + broken);
  const ambitionFit = club.reputation - 0.4 * p.psych.ambition;
  return clamp(0.3 + (proj.support === "full" ? 0.25 : 0.1) + 0.25 * ambitionFit + 0.2 * trustOf(world, p.id, mgr.id) + 0.2 * track + (proj.youth && p.birthDay > world.meta.today - 23 * 365 ? 0.1 : 0), 0.05, 0.9);
}

/** Presentarle el proyecto a un jugador que se quiere ir: si se lo cree, se queda con un papel prometido. */
export function pitchToStay(world: World, clubId: ClubId, mgr: Manager, p: Player, role: "keyPlayer" | "firstTeam" | "rotation", day: GameDay): boolean {
  const ok = worldRng(world).fork(`board/pitch/${p.id}/${day}`).chance(pitchChance(world, clubId, mgr, p));
  const me = [managerRef(mgr.id)];
  if (ok) {
    delete p.transferRequest;
    for (const key of Object.keys(p.state.tensions).sort()) relieve(p, key, 0.4);
    p.state.expectedStatus = role;
    addTrust(world, p.id, mgr.id, 0.06, day);
    makeCommitment(world, day, {
      madeBy: mgr.id, clubId, madeTo: p.id, type: "playingTime", params: { minStartsPct: role === "keyPlayer" ? 0.75 : role === "firstTeam" ? 0.55 : 0.3, matches: 0, starts: 0 },
      days: PROMISE_DAYS * 2, witnesses: "private", origin: { kind: "conversation", refId: `project:${day}:${p.id}` },
    });
    remember(world, day, { owner: p.id, about: me, kind: "goodTalk", valence: 0.5, intensity: 0.5, publicness: "private", source: `project:${day}` });
  } else {
    remember(world, day, { owner: p.id, about: me, kind: "badTalk", valence: -0.2, intensity: 0.3, publicness: "private", source: `project:${day}` });
  }
  world.events.push({ day, type: "manager.projectPitch", data: { player: p.id, success: ok } });
  return ok;
}
