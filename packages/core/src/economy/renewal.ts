// Renovaciones negociadas: el club pone por escrito un borrador (salario, años, papel, prima por
// firma, bonus deportivos y cláusula) y el representante lo lee con el jugador. Firma, lo devuelve
// con notas en el margen y una contrapropuesta, o se levanta de la mesa si se le acaba la paciencia.
// Todo es determinista: la misma oferta el mismo día da la misma respuesta. Deja huella: el
// representante recuerda las ofertas ridículas, el jugador la firma o la ruptura, y la caja la prima.

import {
  BONUS_EXPECT, RENEWAL_BROKEN, RENEWAL_CLAUSE, RENEWAL_MAX_BONUSES, RENEWAL_NEED, RENEWAL_PATIENCE, RENEWAL_STANCE,
  RENEWAL_VALUE, RENEWAL_YEARS, AGENT_MEMORY,
} from "../config/economy";
import { POSITION_LINE } from "../config/attributes";
import { ENVY_RENEW_SHARE } from "../config/social";
import { emit } from "../events/log";
import { marketValue } from "../player/value";
import { relieve } from "../social/ego";
import { managerRef, remember } from "../social/store";
import { ageOn } from "../time/calendar";
import type { Player, World } from "../types/domain";
import type { Bonus, ContractNote, ContractOffer, ContractStance, RenewalTalk } from "../types/economy";
import { BONUS_KINDS } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import type { ManagerId } from "../types/social";
import { clamp, round } from "../util/math";
import { agentOf, rememberAgent } from "./agents";
import { canAfford, wageRoom } from "./finance";
import { roleAt, wageDemand } from "./market";
import { book } from "./state";

const ROLE_RANK = { prospect: 0, backup: 1, rotation: 2, firstTeam: 3, keyPlayer: 4 } as const;
const THRESHOLD_KINDS: ReadonlySet<string> = new Set(["goals", "apps"]);

/** Comprobaciones de forma de un borrador. Devuelve la clave de error o null. */
export function validOffer(o: ContractOffer): string | null {
  if (!Number.isFinite(o.wage) || o.wage <= 0 || !Number.isInteger(o.years) || o.years < 1 || o.years > 5) return "error.range";
  if (!(o.role in ROLE_RANK)) return "error.range";
  if (!Number.isFinite(o.signingBonus) || o.signingBonus < 0) return "error.range";
  if (o.releaseClause !== undefined && !(Number.isFinite(o.releaseClause) && o.releaseClause > 0)) return "error.range";
  if (!Array.isArray(o.bonuses) || o.bonuses.length > RENEWAL_MAX_BONUSES) return "error.range";
  const seen = new Set<string>();
  for (const b of o.bonuses) {
    if (!BONUS_KINDS.includes(b.kind) || !(Number.isFinite(b.amount) && b.amount > 0)) return "error.range";
    if (THRESHOLD_KINDS.has(b.kind) ? !(Number.isInteger(b.threshold) && b.threshold >= 1) : b.threshold !== 0) return "error.range";
    const key = `${b.kind}:${b.threshold}`;
    if (seen.has(key)) return "error.range";
    seen.add(key);
  }
  return null;
}

/** Puesto del club en su liga por reputación (0 = favorito). */
function leagueRank(world: World, club: ClubId): number {
  const c = world.clubs[club]!;
  if (!c.leagueId) return 99;
  return Object.values(world.clubs).filter((x) => x.leagueId === c.leagueId && x.reputation > c.reputation).length;
}

/** Lo que espera cobrar en bonus en una temporada (€): partidos, goles y títulos esperables. */
export function expectedBonusValue(world: World, p: Player, club: ClubId, role: ContractOffer["role"], bonuses: readonly Bonus[]): number {
  const line = POSITION_LINE[p.position];
  const apps = BONUS_EXPECT.apps[role];
  const goals = apps * BONUS_EXPECT.goalsPerApp[line];
  const assists = apps * BONUS_EXPECT.assistsPerApp[line];
  const caps = p.caps > 0 ? BONUS_EXPECT.caps : 0;
  const rank = leagueRank(world, club);
  const tier = rank === 0 ? 0 : rank < 3 ? 1 : 2;
  const reach = (expected: number, threshold: number) =>
    BONUS_EXPECT.reach[expected >= threshold ? 0 : expected >= 0.8 * threshold ? 1 : 2];
  let v = 0;
  for (const b of bonuses) {
    switch (b.kind) {
      case "goals": v += b.amount * reach(goals, b.threshold); break;
      case "apps": v += b.amount * reach(apps, b.threshold); break;
      case "title": v += b.amount * BONUS_EXPECT.title[tier]; break;
      case "cup": v += b.amount * BONUS_EXPECT.cup[tier]; break;
      case "perGoal": v += b.amount * goals; break;
      case "perAssist": v += b.amount * assists; break;
      case "perApp": v += b.amount * apps; break;
      case "perCap": v += b.amount * caps; break;
    }
  }
  return v;
}

/** Años que quiere firmar: [mínimo, máximo]. */
function preferredYears(p: Player, day: GameDay): [number, number] {
  const age = ageOn(p.birthDay, day);
  if (age >= RENEWAL_YEARS.veteranAge) {
    const max = clamp(RENEWAL_YEARS.maxAge - age, 1, 5);
    return [max, max];
  }
  if (age <= RENEWAL_YEARS.youngAge && p.psych.ambition > RENEWAL_CLAUSE.ambition) return [2, 3];
  return [3, 4];
}

/** Clubes interesados en él ahora mismo (ventana en curso), ordenados por id. */
function rivals(world: World, p: Player, club: ClubId, day: GameDay): ClubId[] {
  const set = new Set<ClubId>();
  for (const i of world.economy.interest[p.id] ?? []) if (i.club !== club && day - i.day <= 30) set.add(i.club);
  return [...set].sort();
}

/** Salario anual que necesita para firmar (€, sin castigos por años, papel o cláusula). */
function annualNeed(world: World, p: Player, club: ClubId, day: GameDay): number {
  let k = 1 - RENEWAL_NEED.loyalty * p.psych.loyalty;
  const morale = p.state.morale;
  if (morale > 0.3) k -= RENEWAL_NEED.happy;
  else if (morale < -0.2) k += RENEWAL_NEED.unhappy;
  if (p.transferRequest !== undefined) k += RENEWAL_NEED.transferRequest;
  k += RENEWAL_NEED.rival * Math.min(RENEWAL_NEED.rivalsMax, rivals(world, p, club, day).length);
  return wageDemand(world, p, club) * 52 * k;
}

function offerValue(world: World, p: Player, club: ClubId, o: ContractOffer): number {
  return o.wage * 52 + (RENEWAL_VALUE.signingBonus * o.signingBonus) / o.years + RENEWAL_VALUE.bonusTrust * expectedBonusValue(world, p, club, o.role, o.bonuses);
}

/** Lo que el representante quiere cambiar además del dinero. */
function wants(world: World, p: Player, club: ClubId, o: ContractOffer, day: GameDay) {
  const [minY, maxY] = preferredYears(p, day);
  const years = o.years < minY ? minY : o.years > maxY ? maxY : o.years;
  const expected = roleAt(world, p, club);
  const roleShort = ROLE_RANK[o.role] < ROLE_RANK[expected] - (p.psych.ambition > RENEWAL_CLAUSE.ambition ? 0 : 1);
  const clauseCap = Math.round((marketValue(p, day) * RENEWAL_CLAUSE.mult) / 100_000) * 100_000;
  const wantsClause = p.psych.ambition > RENEWAL_CLAUSE.ambition && (o.releaseClause === undefined || o.releaseClause > clauseCap);
  return { years, yearsOff: Math.abs(years - o.years), role: roleShort ? expected : o.role, roleShort, clauseCap, wantsClause };
}

export interface RenewalAppraisal {
  stance: ContractStance;
  /** Fracción de lo que necesita (interna: nunca sale a la UI). */
  score: number;
  notes: ContractNote[];
  counter: ContractOffer;
}

/** El representante lee un borrador: postura, notas en el margen y su contrapropuesta. */
export function appraiseOffer(world: World, p: Player, club: ClubId, o: ContractOffer, day: GameDay): RenewalAppraisal {
  const w = wants(world, p, club, o, day);
  const need = annualNeed(world, p, club, day) * (1 + RENEWAL_YEARS.penalty * w.yearsOff + (w.wantsClause ? RENEWAL_CLAUSE.penalty : 0));
  const score = offerValue(world, p, club, o) / need;
  const stance: ContractStance = w.roleShort ? (score >= RENEWAL_STANCE.thinking ? "thinking" : "rejects")
    : score >= RENEWAL_STANCE.signs ? "signs" : score >= RENEWAL_STANCE.thinking ? "thinking" : "rejects";
  // Contrapropuesta: corrige años, papel y cláusula y sube el salario hasta lo que necesita.
  const base: ContractOffer = { ...o, years: w.years, role: w.role, bonuses: o.bonuses.map((b) => ({ ...b })) };
  if (w.wantsClause) base.releaseClause = w.clauseCap;
  const clean = annualNeed(world, p, club, day);
  const rest = (RENEWAL_VALUE.signingBonus * base.signingBonus) / base.years + RENEWAL_VALUE.bonusTrust * expectedBonusValue(world, p, club, base.role, base.bonuses);
  base.wage = Math.max(o.wage, Math.ceil((clean - rest) / 52 / 50) * 50);
  const notes: ContractNote[] = [];
  if (stance !== "signs") {
    if (base.wage > o.wage) notes.push({ key: "contract.note.wantsWage", params: { wage: base.wage } });
    if (w.yearsOff) notes.push({ key: "contract.note.wantsYears", params: { years: w.years } });
    if (w.roleShort) notes.push({ key: "contract.note.wantsRole", params: { role: w.role } });
    if (w.wantsClause) notes.push({ key: "contract.note.wantsClause", params: { amount: w.clauseCap } });
    const rival = rivals(world, p, club, day)[0];
    if (rival) notes.push({ key: "contract.note.rival", params: { club: world.clubs[rival]?.name ?? "" } });
  }
  return { stance, score, notes, counter: base };
}

/** Paciencia del representante: borradores que aguanta. */
function patienceOf(world: World, p: Player): number {
  const a = agentOf(world, p);
  return RENEWAL_PATIENCE.base + (a.style === "cooperative" ? 1 : a.style === "aggressive" ? -1 : 0) - (a.greed > RENEWAL_PATIENCE.greedy ? 1 : 0);
}

export interface RenewalAnswer {
  stance: ContractStance;
  signed: boolean;
  broken: boolean;
  notes: ContractNote[];
  counter?: ContractOffer;
}

/** Escribe el contrato firmado y sus consecuencias. */
function sign(world: World, p: Player, club: ClubId, mgr: ManagerId, o: ContractOffer, day: GameDay): void {
  const k = p.contract!;
  p.contract = {
    clubId: k.clubId, wage: Math.round(o.wage), signed: day, expires: (day + o.years * 365) as GameDay, squadStatus: o.role,
    ...(o.bonuses.length || o.releaseClause !== undefined
      ? { clauses: { ...(o.bonuses.length ? { bonuses: o.bonuses.map((b) => ({ ...b })) } : {}), ...(o.releaseClause !== undefined ? { releaseClause: { amount: Math.round(o.releaseClause), scope: "any" as const } } : {}) } }
      : {}),
  };
  if (o.signingBonus > 0) book(world, club, day, "signingBonus", -Math.round(o.signingBonus));
  remember(world, day, { owner: p.id, about: [managerRef(mgr)], kind: "renewed", valence: 0.6, intensity: 0.5, publicness: "public", source: "renew" });
  rememberAgent(world, p, club, AGENT_MEMORY.deal);
  // Celos salariales: se apagan si ya cobra al menos el 90 % de lo que cobra el que más.
  const top = Math.max(0, ...world.clubs[club]!.squad.filter((id) => id !== p.id).map((id) => world.players[id]?.contract?.wage ?? 0));
  relieve(p, "salaryEnvy", p.contract.wage >= ENVY_RENEW_SHARE * top ? 1 : 0.3);
  delete world.economy.renewals[p.id];
  emit(world, "manager.playerRenewed", { player: p.id, wage: p.contract.wage, years: o.years });
}

/** El club envía un borrador. Devuelve la respuesta o la clave de error. */
export function proposeRenewal(world: World, mgr: ManagerId, club: ClubId, p: Player, o: ContractOffer, day: GameDay): RenewalAnswer | string {
  const err = validOffer(o);
  if (err) return err;
  const k = p.contract;
  if (!k || k.clubId !== club || k.loan) return "error.notYourPlayer";
  let talk = world.economy.renewals[p.id];
  if (talk?.status === "broken") {
    if (day < (talk.until ?? 0)) return "error.talksBroken";
    delete world.economy.renewals[p.id];
    talk = undefined;
  }
  if (o.wage - k.wage > wageRoom(world, club) + 1) return "error.noWageRoom";
  if (o.signingBonus > 0 && !canAfford(world, club, 0, o.signingBonus)) return "error.noBudget";
  const a = appraiseOffer(world, p, club, o, day);
  if (a.stance === "signs") {
    sign(world, p, club, mgr, o, day);
    return { stance: "signs", signed: true, broken: false, notes: [] };
  }
  const t: RenewalTalk = talk ?? { player: p.id, club, manager: mgr, opened: day, rounds: 0, status: "open" };
  const lowball = a.score < RENEWAL_STANCE.lowball;
  t.rounds += lowball ? 2 : 1;
  if (lowball) {
    rememberAgent(world, p, club, AGENT_MEMORY.lowball);
    remember(world, day, { owner: p.id, about: [managerRef(mgr)], kind: "lowballed", valence: -0.4, intensity: 0.4, publicness: "private", source: "renewal" });
  }
  const notes = lowball ? [{ key: "contract.note.lowball" }, ...a.notes] : [...a.notes];
  const left = patienceOf(world, p) - t.rounds;
  if (left <= 0) {
    // Se levanta de la mesa: no vuelve a sentarse en un tiempo y lo recuerda.
    t.status = "broken";
    t.until = (day + RENEWAL_BROKEN.days) as GameDay;
    t.last = { day, offer: o, stance: a.stance, notes: [{ key: "contract.note.broken" }] };
    world.economy.renewals[p.id] = t;
    remember(world, day, { owner: p.id, about: [managerRef(mgr)], kind: "salaryInsult", valence: -0.5, intensity: 0.55, publicness: "squad", source: "renewal" });
    p.state.morale = round(clamp(p.state.morale - RENEWAL_BROKEN.morale, -1, 1), 3);
    emit(world, "manager.renewalBroken", { player: p.id, rounds: t.rounds });
    return { stance: a.stance, signed: false, broken: true, notes: t.last.notes };
  }
  if (left === 1) notes.push({ key: "contract.note.lastChance" });
  t.last = { day, offer: o, stance: a.stance, notes, counter: a.counter };
  world.economy.renewals[p.id] = t;
  return { stance: a.stance, signed: false, broken: false, notes, counter: a.counter };
}

/** Aceptar la contrapropuesta del representante tal cual. */
export function acceptRenewalCounter(world: World, mgr: ManagerId, club: ClubId, p: Player, day: GameDay): RenewalAnswer | string {
  const t = world.economy.renewals[p.id];
  const counter = t?.status === "open" ? t.last?.counter : undefined;
  if (!counter) return "error.notPending";
  // Lo que pidió ayer lo sigue firmando hoy: la contrapropuesta es su palabra.
  if (exceedsWageRoom(world, club, p, counter)) return "error.noWageRoom";
  if (counter.signingBonus > 0 && !canAfford(world, club, 0, counter.signingBonus)) return "error.noBudget";
  sign(world, p, club, mgr, counter, day);
  return { stance: "signs", signed: true, broken: false, notes: [] };
}

function exceedsWageRoom(world: World, club: ClubId, p: Player, o: ContractOffer): boolean {
  return o.wage - (p.contract?.wage ?? 0) > wageRoom(world, club) + 1;
}

/** Limpieza diaria: las rotas cumplidas y las abiertas sin borrador nuevo se olvidan. */
export function expireRenewals(world: World, day: GameDay): void {
  for (const id of Object.keys(world.economy.renewals).sort()) {
    const t = world.economy.renewals[id]!;
    const p = world.players[id];
    const gone = !p || p.contract?.clubId !== t.club;
    const done = t.status === "broken" ? day >= (t.until ?? 0) : day - (t.last?.day ?? t.opened) > RENEWAL_BROKEN.idleDays;
    if (gone || done) delete world.economy.renewals[id];
  }
}

/** Borrador por defecto: el contrato actual (papel, cláusulas) con un año más y el salario de hoy. */
export function defaultOffer(p: Player, day: GameDay): ContractOffer {
  const k = p.contract!;
  const left = Math.max(0, Math.round((k.expires - day) / 365));
  const o: ContractOffer = {
    wage: k.wage, years: clamp(left + 1, 1, 5), role: k.squadStatus, signingBonus: 0,
    bonuses: (k.clauses?.bonuses ?? []).map((b) => ({ ...b })),
  };
  if (k.clauses?.releaseClause) o.releaseClause = k.clauses.releaseClause.amount;
  return o;
}
