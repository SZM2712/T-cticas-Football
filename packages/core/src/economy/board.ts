// Directiva (Fase 6, DISEÑO §11.2, §11.5 y §11.6): objetivo de la temporada, confianza en el
// técnico, advertencia, ultimátum y despido; y el proyecto deportivo que respalda (o no), con el
// que se puede retener a un jugador o convencer a un fichaje.

import {
  BOARD_GRACE_DAYS, BOARD_REVIEW_DAYS, BOARD_ULTIMATUM, BOARD_WARNING, BOARD_WEIGHTS, FFP_DEBT_SHARE, PROJECT_BOOST, PROJECT_HORIZON,
  REP_OBJECTIVE, ULTIMATUM_DAYS, ULTIMATUM_PPG,
} from "../config/economy";
import { groupTable } from "../competition/standings";
import { PROMISE_DAYS } from "../config/social";
import { makeCommitment } from "../social/commitments";
import { relieve } from "../social/ego";
import { addTrust, managerOf, managerRef, notify, remember, trustOf } from "../social/store";
import type { Club, Player, World } from "../types/domain";
import type { Board, BoardObjective, Project } from "../types/economy";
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

/** Puesto esperado de cada club en su liga por su calidad (para todas las directivas). */
export function setExpectations(world: World): void {
  for (const league of Object.values(world.leagues)) {
    const clubs = [...league.clubs].sort((a, b) => (world.clubs[b]?.quality ?? 0) - (world.clubs[a]?.quality ?? 0) || a.localeCompare(b));
    clubs.forEach((id, i) => (world.economy.expected[id] = i + 1));
  }
}

/** Objetivo que fija la directiva a partir del puesto esperado y su ambición. */
function objectiveFor(world: World, club: Club, b: Pick<Board, "ambition" | "patience">): { objective: BoardObjective; target: number } {
  const exp = world.economy.expected[club.id] ?? 10;
  const size = club.leagueId ? (world.leagues[club.leagueId]?.clubs.length ?? 20) : 20;
  const tier = club.leagueId ? (world.leagues[club.leagueId]?.tier ?? 1) : 1;
  // La ambición exige algo por encima de lo esperado; la paciencia da margen.
  const target = clamp(Math.round(exp - 2 * (b.ambition - 0.5) + 2 * b.patience), 1, size);
  if (tier === 2) return { objective: target <= 3 ? "promotion" : target <= size / 2 ? "topHalf" : "survival", target };
  return { objective: target <= 1 ? "title" : target <= 5 ? "europe" : target <= size / 2 ? "topHalf" : "survival", target };
}

/** Directiva, negocio y trayectoria de un club cuando lo dirige un humano. */
export function ensureClubOffice(world: World, clubId: ClubId): void {
  const club = world.clubs[clubId];
  if (!club) return;
  if (!world.economy.boards[clubId]) {
    const rng = worldRng(world).fork(`board/${clubId}`);
    const b: Board = {
      club: clubId, patience: round(rng.range(0.2, 0.8), 3), ambition: round(clamp(club.reputation + rng.normal(0, 0.15), 0, 1), 3),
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
  }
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
    const delta = BOARD_WEIGHTS.position * pos + BOARD_WEIGHTS.form * formScore(world, club.id) + BOARD_WEIGHTS.finances * financeScore(world, club)
      + BOARD_WEIGHTS.fans * fanMood(club) - (recentCase ? BOARD_WEIGHTS.discipline : 0);
    b.confidence = round(clamp(b.confidence * (1 - 0.03 * (1 - b.patience)) + delta, -1, 1), 3);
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
    if (b.confidence < BOARD_ULTIMATUM) {
      const matches = Object.values(world.matches).filter((m) => !m.result && (m.home === club.id || m.away === club.id) && m.day <= day + ULTIMATUM_DAYS
        && world.competitions[m.competitionId]?.kind === "league").length;
      b.stage = "ultimatum";
      b.ultimatum = { points: Math.ceil(ULTIMATUM_PPG * Math.max(2, matches)), deadline: (day + ULTIMATUM_DAYS) as GameDay, startPoints: st.points };
      notify(world, day, club.id, "boardUltimatum");
      world.events.push({ day, type: "board.ultimatum", data: { club: club.id, manager: mgr.id, points: b.ultimatum.points } });
    } else if (b.confidence < BOARD_WARNING && b.stage === "ok") {
      b.stage = "warning";
      notify(world, day, club.id, "boardWarning");
      world.events.push({ day, type: "board.warning", data: { club: club.id, manager: mgr.id } });
    } else if (b.confidence > BOARD_WARNING + 0.1 && b.stage === "warning") b.stage = "ok";
  }
}

/** Despido: el técnico queda en paro, el vestuario simulado desaparece y el club busca técnico. */
export function sackManager(world: World, club: ClubId, mgr: Manager, day: GameDay): void {
  const stint = world.economy.careers[mgr.id]?.find((s) => s.club === club && s.to === undefined);
  if (stint) {
    stint.to = day;
    stint.reason = "sacked";
  }
  mgr.clubId = null;
  mgr.reputation = round(clamp(mgr.reputation + REP_OBJECTIVE.sacked, 0, 1), 3);
  delete world.dressing[club];
  delete world.economy.boards[club];
  world.events.push({ day, type: "board.sacked", data: { club, manager: mgr.id } });
  openVacancy(world, club, day);
}

/** Vacante en un club (la decide la directiva al cabo de unos días). */
export function openVacancy(world: World, club: ClubId, day: GameDay): void {
  if (Object.values(world.economy.vacancies).some((v) => v.club === club && !v.filled)) return;
  const id = `vc_${club}_${day}`;
  world.economy.vacancies[id] = { id, club, opened: day, decides: (day + 14) as GameDay, applicants: [] };
  world.events.push({ day, type: "board.vacancy", data: { club } });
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
  const score = 0.35 * b.confidence + 0.4 * realism + 0.3 * money - ask - 0.15 * b.failedProjects + (p.youth ? 0.05 : 0) + 0.1 * (b.ambition - 0.5);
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
