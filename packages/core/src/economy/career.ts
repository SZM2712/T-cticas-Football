// Carrera del técnico (Fase 6A, DISEÑO §11.6 y §11.8): contrato con su club, despido con
// indemnización, dimisión, fin de contrato, paro, candidaturas a vacantes, ofertas de otros
// clubes (también con club: el nuevo paga la indemnización) y directivas de la IA que despiden
// a sus técnicos. Todo deja huella: trayectoria, reputación, correo y eventos para la prensa.

import { nationByCode } from "@tf/data";
import {
  AI_SACK_GAP, AI_SACK_MIN_DAYS, AI_SACK_P, AI_SACK_RELEGATED, APPLY_CONFIDENCE_HIT, APPLY_LEAK_P, COACH_POOL_MIN, COACH_WAGE_SHARE, CRISIS_SACK_MULT,
  COACH_YEARS, COMPENSATION_SHARE, HIRE_REP_GAP, JOB_OFFER_DAYS, POACH_P, RENEW_CONFIDENCE, REP_OBJECTIVE, START_REP,
  UNEMPLOYED_REP_DECAY, VACANCY_DAYS,
} from "../config/economy";
import { groupTable } from "../competition/standings";
import { generateStaff } from "../gen/staff";
import { managerOf } from "../social/store";
import { dateOf } from "../time/calendar";
import type { Club, Staff, World } from "../types/domain";
import type { CoachContract, JobOffer, Vacancy } from "../types/economy";
import type { ClubId, GameDay, StaffId } from "../types/ids";
import type { InboxItem, InboxKind, Manager, ManagerId } from "../types/social";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";
import { book } from "./state";

// ── Correo personal ─────────────────────────────────────────────────────────

/** Carta al técnico (le llega aunque esté en paro). */
export function notifyManager(world: World, day: GameDay, mgr: ManagerId, club: ClubId, kind: InboxKind, ref?: string): InboxItem {
  const item: InboxItem = { id: nextId<string>(world, "inb", 6), day, clubId: club, manager: mgr, kind, read: false };
  if (ref) item.ref = ref;
  world.inbox.push(item);
  return item;
}

// ── Contrato ────────────────────────────────────────────────────────────────

/** Salario anual que ofrece un club a un técnico de esa reputación. */
export function coachWage(club: Club, reputation: number): number {
  return Math.round((club.finances.revenue * 1e6 * COACH_WAGE_SHARE * (0.6 + reputation)) / 10_000) * 10_000;
}

/** Firma (o renueva) el contrato del técnico con su club. */
export function signCoach(world: World, mgr: Manager, clubId: ClubId, day: GameDay, years = COACH_YEARS, wage?: number): CoachContract {
  const club = world.clubs[clubId]!;
  const c: CoachContract = { club: clubId, wage: wage ?? coachWage(club, mgr.reputation), signed: day, expires: (day + years * 365) as GameDay };
  world.economy.coachContracts[mgr.id] = c;
  return c;
}

/** Lo que le queda por cobrar del contrato (€). */
function remainingWage(world: World, mgr: Manager, day: GameDay): number {
  const c = world.economy.coachContracts[mgr.id];
  return c ? Math.max(0, ((c.expires - day) / 365) * c.wage) : 0;
}

// ── Salida del club ─────────────────────────────────────────────────────────

/**
 * El técnico humano deja su club (despido, dimisión, fin de contrato o fichado por otro): cierra
 * su etapa, cobra lo que toque, el vestuario simulado desaparece y el club abre una vacante.
 */
export function leaveClub(world: World, mgr: Manager, reason: "sacked" | "resigned" | "expired" | "poached", day: GameDay): void {
  const club = mgr.clubId;
  if (!club) return;
  const stint = world.economy.careers[mgr.id]?.find((s) => s.club === club && s.to === undefined);
  let compensation = 0;
  if (reason === "sacked") {
    compensation = Math.round(remainingWage(world, mgr, day) * COMPENSATION_SHARE);
    if (compensation) book(world, club, day, "compensation", -compensation);
  }
  if (stint) {
    stint.to = day;
    stint.reason = reason;
    if (compensation) stint.compensation = compensation;
  }
  const rep = reason === "sacked" ? REP_OBJECTIVE.sacked : reason === "resigned" ? REP_OBJECTIVE.resigned : reason === "poached" ? REP_OBJECTIVE.poached : 0;
  mgr.reputation = round(clamp(mgr.reputation + rep, 0, 1), 3);
  mgr.clubId = null;
  mgr.sinceDay = day;
  delete world.economy.coachContracts[mgr.id];
  delete world.dressing[club];
  delete world.economy.boards[club];
  delete world.economy.commercial[club];
  for (const n of Object.values(world.economy.negotiations)) {
    if ((n.buyer === club && n.humanBuyer) || (n.seller === club && n.humanSeller)) {
      if (n.status !== "completed" && n.status !== "collapsed" && n.status !== "rejected") n.status = "withdrawn";
    }
  }
  if (reason === "sacked") notifyManager(world, day, mgr.id, club, "coachSacked");
  if (reason === "expired") notifyManager(world, day, mgr.id, club, "coachContractEnded");
  world.events.push({ day, type: `manager.${reason}`, data: { club, manager: mgr.id, compensation } });
  openVacancy(world, club, day, mgr.id);
}

/** Vacante en un club (la directiva decide al cabo de unos días). */
export function openVacancy(world: World, club: ClubId, day: GameDay, previous?: string): Vacancy | undefined {
  if (Object.values(world.economy.vacancies).some((v) => v.club === club && !v.filled)) return undefined;
  const id = `vc_${club}_${day}`;
  const v: Vacancy = { id, club, opened: day, decides: (day + VACANCY_DAYS) as GameDay, applicants: [] };
  if (previous) v.previous = previous;
  world.economy.vacancies[id] = v;
  world.events.push({ day, type: "board.vacancy", data: { club } });
  return v;
}

/** Técnico de la IA de un club (si tiene). */
export function aiCoachOf(world: World, club: ClubId): Staff | undefined {
  const id = world.clubs[club]?.staff.find((s) => world.staff[s]?.role === "headCoach");
  return id ? world.staff[id] : undefined;
}

/** El técnico de la IA se va (despedido o porque llega un humano): pasa a la bolsa de técnicos en paro. */
export function releaseAiCoach(world: World, club: ClubId, day: GameDay, sacked: boolean): string | undefined {
  const c = world.clubs[club];
  const coach = aiCoachOf(world, club);
  if (!c || !coach) return undefined;
  c.staff = c.staff.filter((s) => s !== coach.id);
  coach.clubId = null;
  if (sacked) {
    coach.reputation = round(clamp(coach.reputation - 0.03, 0, 1), 3);
    world.events.push({ day, type: "board.aiSacked", data: { club, coach: coach.id } });
  }
  delete world.economy.coachSince[club];
  return coach.id;
}

// ── Mercado de técnicos ─────────────────────────────────────────────────────

/** Técnicos de la IA sin club, ordenados por reputación. */
function coachPool(world: World): Staff[] {
  return Object.keys(world.staff)
    .sort()
    .map((id) => world.staff[id]!)
    .filter((s) => s.role === "headCoach" && s.clubId === null)
    .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id));
}

/** Si la bolsa se queda corta, aparecen técnicos nuevos (de los países de las ligas). */
function refillPool(world: World, day: GameDay): void {
  const pool = coachPool(world);
  if (pool.length >= COACH_POOL_MIN) return;
  const rng = worldRng(world).fork(`career/pool/${day}`);
  const clubs = Object.keys(world.clubs).sort().map((id) => world.clubs[id]!).filter((c) => c.leagueId);
  for (let i = pool.length; i < COACH_POOL_MIN && clubs.length; i++) {
    const like = clubs[rng.int(0, clubs.length - 1)]!;
    const id = nextId<StaffId>(world, "st");
    const level = clamp(like.quality * 0.85 + 1.5 + rng.normal(0, 1.5), 4, 19);
    world.staff[id] = generateStaff(rng.fork(id), { id, nation: nationByCode(like.nation), role: "headCoach", clubId: null, level, today: day });
  }
}

/** Contrata al técnico de la IA elegido. */
function hireAi(world: World, v: Vacancy, coach: Staff, day: GameDay): void {
  coach.clubId = v.club;
  world.clubs[v.club]!.staff.push(coach.id);
  world.economy.coachSince[v.club] = day;
  v.filled = { by: "staff", id: coach.id, day };
  for (const m of v.applicants) notifyManager(world, day, m, v.club, "jobRejected", v.id);
  world.events.push({ day, type: "board.hired", data: { club: v.club, coach: coach.id } });
}

/** Lo que vale un técnico humano para esa directiva (reputación, y si está muy por debajo, nada). */
function humanScore(world: World, club: Club, mgr: Manager, applied: boolean): number {
  const short = Math.max(0, club.reputation - HIRE_REP_GAP - mgr.reputation);
  const career = world.economy.careers[mgr.id] ?? [];
  const sackings = career.filter((s) => s.reason === "sacked").length;
  return mgr.reputation - 2 * short - 0.02 * sackings + (applied ? 0.02 : 0);
}

/** La directiva decide la vacante: el mejor humano recibe una oferta; si no, un técnico de la bolsa. */
function decideVacancy(world: World, v: Vacancy, day: GameDay): void {
  const club = world.clubs[v.club];
  if (!club) {
    v.filled = { by: "staff", id: "", day };
    return;
  }
  if (Object.values(world.economy.jobOffers).some((o) => o.vacancy === v.id && o.status === "open")) return;
  // Si mientras tanto llegó un humano (eligió el club), la vacante se cierra.
  const now = managerOf(world, v.club);
  if (now) {
    v.filled = { by: "manager", id: now.id, day };
    return;
  }
  const rng = worldRng(world).fork(`career/vacancy/${v.id}/${day}`);
  refillPool(world, day);
  const declined = new Set(v.declined ?? []);
  let best: { mgr: Manager; score: number; poach: boolean } | undefined;
  for (const id of Object.keys(world.managers).sort()) {
    const m = world.managers[id]!;
    if (declined.has(m.id) || m.clubId === v.club || m.id === v.previous) continue;
    const applied = v.applicants.includes(m.id);
    // A un técnico con club que no se ha postulado se le tantea solo si el club es más grande que el suyo.
    let poach = false;
    if (m.clubId && !applied) {
      const own = world.clubs[m.clubId];
      if (!own || club.reputation <= own.reputation + 0.05 || m.reputation < club.reputation - 0.05 || !rng.chance(POACH_P)) continue;
      poach = true;
    } else if (!applied) continue;
    const score = humanScore(world, club, m, applied) + rng.normal(0, 0.03);
    if (!best || score > best.score) best = { mgr: m, score, poach: poach || !!m.clubId };
  }
  const pool = coachPool(world);
  // Un técnico mucho más prestigioso que el club no va; al que se acaba de ir no se le vuelve a llamar.
  const fits = pool.filter((s) => s.id !== v.previous);
  const ai = fits.find((s) => s.reputation <= club.reputation + 0.1) ?? fits[fits.length - 1];
  const aiScore = ai ? ai.reputation + rng.normal(0, 0.03) : -1;
  if (best && best.score >= aiScore - 0.02) {
    const offer: JobOffer = {
      id: nextId<string>(world, "jo", 5), manager: best.mgr.id, club: v.club, vacancy: v.id, wage: coachWage(club, best.mgr.reputation),
      years: COACH_YEARS, day, deadline: (day + JOB_OFFER_DAYS) as GameDay, poach: best.poach, status: "open",
    };
    world.economy.jobOffers[offer.id] = offer;
    notifyManager(world, day, best.mgr.id, v.club, "jobOffer", offer.id);
    world.events.push({ day, type: "manager.jobOffer", data: { club: v.club, manager: best.mgr.id, poach: best.poach } });
    return;
  }
  if (ai) hireAi(world, v, ai, day);
}

/** Candidatura de un técnico humano a una vacante (con club: su directiva puede enterarse). */
export function applyForJob(world: World, mgr: Manager, vacancyId: string, day: GameDay): string | undefined {
  const v = world.economy.vacancies[vacancyId];
  if (!v || v.filled) return "error.noVacancy";
  if (mgr.clubId === v.club) return "error.ownClub";
  if (v.applicants.includes(mgr.id)) return "error.alreadyApplied";
  if (v.declined?.includes(mgr.id)) return "error.declinedBefore";
  v.applicants.push(mgr.id);
  world.events.push({ day, type: "manager.applied", data: { club: v.club, manager: mgr.id } });
  if (mgr.clubId) {
    const b = world.economy.boards[mgr.clubId];
    if (b && worldRng(world).fork(`career/leak/${mgr.id}/${v.id}`).chance(APPLY_LEAK_P)) {
      b.confidence = round(clamp(b.confidence - APPLY_CONFIDENCE_HIT, -1, 1), 3);
      notifyManager(world, day, mgr.id, mgr.clubId, "applicationLeaked", v.id);
      world.events.push({ day, type: "board.applicationLeaked", data: { club: mgr.clubId, manager: mgr.id, other: v.club } });
    }
  }
  return undefined;
}

/** Respuesta a una oferta de trabajo. Si acepta, deja su club (si tiene) y llega al nuevo. */
export function answerJobOffer(
  world: World, mgr: Manager, offerId: string, accept: boolean, day: GameDay, takeCharge: (club: ClubId) => void,
): string | undefined {
  const o = world.economy.jobOffers[offerId];
  if (!o || o.manager !== mgr.id) return "error.noOffer";
  if (o.status !== "open") return "error.offerClosed";
  const v = world.economy.vacancies[o.vacancy];
  if (!v || v.filled) {
    o.status = "expired";
    return "error.noVacancy";
  }
  if (!accept) {
    o.status = "declined";
    (v.declined ??= []).push(mgr.id);
    v.decides = (day + 1) as GameDay;
    // Rechazar a un club más grande se recuerda bien en casa.
    const b = mgr.clubId ? world.economy.boards[mgr.clubId] : undefined;
    if (b) b.confidence = round(clamp(b.confidence + 0.05, -1, 1), 3);
    world.events.push({ day, type: "manager.declinedJob", data: { club: o.club, manager: mgr.id } });
    return undefined;
  }
  o.status = "accepted";
  if (mgr.clubId) {
    // El club nuevo paga al viejo lo que le queda de contrato (la cláusula del técnico).
    const comp = Math.round(remainingWage(world, mgr, day) * COMPENSATION_SHARE);
    if (comp) {
      book(world, o.club, day, "compensation", -comp);
      book(world, mgr.clubId, day, "compensation", comp);
    }
    leaveClub(world, mgr, "poached", day);
  }
  releaseAiCoach(world, o.club, day, false);
  takeCharge(o.club);
  signCoach(world, mgr, o.club, day, o.years, o.wage);
  v.filled = { by: "manager", id: mgr.id, day };
  for (const m of v.applicants) if (m !== mgr.id) notifyManager(world, day, m, v.club, "jobRejected", v.id);
  for (const other of Object.values(world.economy.jobOffers)) if (other.manager === mgr.id && other.status === "open") other.status = "declined";
  return undefined;
}

// ── Directivas de la IA ─────────────────────────────────────────────────────

/** Cada revisión, las directivas de la IA miran la tabla: muy por debajo de lo esperado, despiden. */
function aiBoardsReview(world: World, day: GameDay): void {
  const rng = worldRng(world).fork(`career/aiBoards/${day}`);
  for (const lid of Object.keys(world.leagues).sort()) {
    const league = world.leagues[lid]!;
    const comp = league.currentCompetition ? world.competitions[league.currentCompetition] : undefined;
    if (!comp) continue;
    const table = groupTable(world, comp.id, 0, comp.participants);
    table.forEach((row, i) => {
      const id = row.team as ClubId;
      if (world.dressing[id] || managerOf(world, id) || row.played < 8) return;
      const since = world.economy.coachSince[id];
      if (since !== undefined && day - since < AI_SACK_MIN_DAYS) return;
      const expected = world.economy.expected[id] ?? i + 1;
      const gap = (i + 1 - expected) / table.length;
      // En plena crisis (afición, estrellas, dinero) la directiva aguanta menos.
      const crisis = world.economy.climate[id]?.level === "crisis";
      const threshold = crisis ? AI_SACK_GAP * 0.6 : AI_SACK_GAP;
      if (gap <= threshold || !rng.chance(AI_SACK_P * Math.min(2, gap / threshold) * (crisis ? CRISIS_SACK_MULT : 1))) return;
      openVacancy(world, id, day, releaseAiCoach(world, id, day, true));
    });
  }
}

/** Fin de temporada: descendidos que cambian de técnico y contratos de los humanos que vencen. */
export function careerSeasonEnd(world: World, relegated: ReadonlySet<string>, day: GameDay): void {
  const rng = worldRng(world).fork(`career/seasonEnd/${day}`);
  for (const id of [...relegated].sort()) {
    if (managerOf(world, id) || !world.clubs[id]?.leagueId || !rng.chance(AI_SACK_RELEGATED)) continue;
    openVacancy(world, id as ClubId, day, releaseAiCoach(world, id as ClubId, day, true));
  }
  for (const mid of Object.keys(world.economy.coachContracts).sort()) {
    const c = world.economy.coachContracts[mid]!;
    const mgr = world.managers[mid];
    if (!mgr || mgr.clubId !== c.club || c.expires > day + 30) continue;
    const b = world.economy.boards[c.club];
    if (b && b.confidence >= RENEW_CONFIDENCE) {
      signCoach(world, mgr, c.club, day);
      notifyManager(world, day, mgr.id, c.club, "coachRenewed");
      world.events.push({ day, type: "manager.renewed", data: { club: c.club, manager: mgr.id } });
    } else leaveClub(world, mgr, "expired", day);
  }
}

/** Día de la carrera: vacantes que se deciden, ofertas que caducan, despidos de la IA y paro. */
export function dailyCareers(world: World, day: GameDay): void {
  for (const id of Object.keys(world.economy.jobOffers).sort()) {
    const o = world.economy.jobOffers[id]!;
    if (o.status !== "open" || day < o.deadline) continue;
    o.status = "expired";
    const v = world.economy.vacancies[o.vacancy];
    if (v) {
      (v.declined ??= []).push(o.manager);
      v.decides = day;
    }
    notifyManager(world, day, o.manager, o.club, "jobExpired", o.id);
  }
  for (const id of Object.keys(world.economy.vacancies).sort()) {
    const v = world.economy.vacancies[id]!;
    if (v.filled) {
      // Las vacantes cubiertas se olvidan al cabo de un año.
      if (day - v.filled.day > 365) delete world.economy.vacancies[id];
      continue;
    }
    if (day >= v.decides) decideVacancy(world, v, day);
  }
  if (day % 14 === 0) aiBoardsReview(world, day);
  if (dateOf(day).d === 1) {
    for (const id of Object.keys(world.managers).sort()) {
      const m = world.managers[id]!;
      if (!m.clubId) m.reputation = round(clamp(m.reputation - UNEMPLOYED_REP_DECAY, START_REP * 0.5, 1), 3);
    }
  }
}

/** Empezar la carrera en paro: un técnico sin club ni historial que tiene que buscar trabajo. */
export function startUnemployed(world: World, name: string): Manager {
  const day = world.meta.today;
  const id = nextId<string>(world, "mg", 2) as ManagerId;
  const mgr: Manager = { id, name, role: "coach", clubId: null, reputation: START_REP, sinceDay: day };
  world.managers[id] = mgr;
  world.economy.careers[id] ??= [];
  world.events.push({ day, type: "manager.startedUnemployed", data: { manager: id } });
  return mgr;
}
