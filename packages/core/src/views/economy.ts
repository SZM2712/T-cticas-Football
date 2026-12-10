// Vistas de economía (Fase 6A): la ficha del club (dinero, directiva, clima, afición) y el mercado
// del técnico (búsqueda, lista corta y negociaciones). Solo lectura (regla 3). La directiva y la
// afición se describen con palabras; los rasgos ocultos nunca salen como número (regla 6).

import { playerKnowledge, type PlayerKnowledge } from "./compare";
import type { Position } from "../config/attributes";
import { askingPrice, wageDemand, windowEnd, windowOf } from "../economy/market";
import { fanMood, pendingDebt, wageBill, wageRoom } from "../economy/finance";
import { delegationOf } from "../economy/delegation";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { ageOn } from "../time/calendar";
import type { Club, Player, World } from "../types/domain";
import type { BoardIdentity, BoardObjective, ClimateFront, CrisisCause, Delegation, LedgerEntry, NegotiationStatus, PersonalTerms, TransferTerms } from "../types/economy";
import type { ClubId, PlayerId } from "../types/ids";
import type { ManagerId } from "../types/social";
import { clubReputationView, type CareerView } from "./career";
import { displayName } from "./player";

/** Estado de ánimo en palabras (−1..1 → banda). */
export type MoodBand = "furious" | "angry" | "uneasy" | "calm" | "happy" | "euphoric";
const moodBand = (m: number): MoodBand => (m < -0.55 ? "furious" : m < -0.25 ? "angry" : m < -0.05 ? "uneasy" : m < 0.2 ? "calm" : m < 0.5 ? "happy" : "euphoric");

export interface ClubEconomyView {
  club: { id: ClubId; name: string };
  finances: {
    balance: number;
    /** Ingresos anuales (€). */
    revenue: number;
    transferBudget: number;
    /** Masa salarial semanal y margen que deja el fair play (€/semana). */
    wageBill: number;
    wageRoom: number;
    debt: number;
    /** Plazos de traspasos pendientes de pagar. */
    pendingInstallments: number;
    arrears: number;
    lastMonth: { cashFlow: number; profit: number };
    stress: "ok" | "tight" | "crisis";
    crisisCause?: CrisisCause;
    ledger: LedgerEntry[];
  };
  board?: {
    identity: BoardIdentity;
    mood: NonNullable<CareerView["board"]>["mood"];
    objective: BoardObjective;
    stage: "ok" | "warning" | "ultimatum";
    ultimatum?: { points: number; deadline: number; earned: number };
    project?: { investment: string; support: string };
  };
  climate: { level: "calm" | "tense" | "crisis"; causes: ClimateFront[]; since?: number };
  fans: { overall: MoodBand; segments: { segment: string; mood: MoodBand }[] };
  reputation: { sporting: CareerView["standing"]; institutional: CareerView["standing"] };
}

export function clubEconomyView(world: World, clubId: ClubId): ClubEconomyView | undefined {
  const club = world.clubs[clubId];
  if (!club) return undefined;
  const a = world.economy.accounts[clubId];
  const v: ClubEconomyView = {
    club: { id: club.id, name: club.name },
    finances: {
      balance: club.finances.balance,
      revenue: Math.round(club.finances.revenue * 1e6),
      transferBudget: club.finances.transferBudget,
      wageBill: wageBill(world, clubId),
      wageRoom: wageRoom(world, clubId),
      debt: a?.debt ?? 0,
      pendingInstallments: pendingDebt(world, clubId),
      arrears: a?.arrears ?? 0,
      lastMonth: { cashFlow: a?.cashFlow ?? 0, profit: a?.profit ?? 0 },
      stress: a?.stress ?? "ok",
      ledger: (world.economy.ledger[clubId] ?? []).slice(-30).reverse(),
    },
    climate: { level: "calm", causes: [] },
    fans: {
      overall: moodBand(fanMood(club)),
      segments: Object.keys(club.fanBase).sort().map((s) => ({ segment: s, mood: moodBand(club.fanBase[s as keyof Club["fanBase"]].mood) })),
    },
    reputation: clubReputationView(world, clubId),
  };
  if (a?.crisisCause && a.stress === "crisis") v.finances.crisisCause = a.crisisCause.cause;
  const b = world.economy.boards[clubId];
  if (b) {
    const mood = b.confidence > 0.3 ? "delighted" : b.confidence > -0.1 ? "satisfied" : b.confidence > -0.45 ? "uneasy" : "angry";
    v.board = { identity: b.identity, mood, objective: b.objective, stage: b.stage };
    if (b.ultimatum) v.board.ultimatum = { points: b.ultimatum.points, deadline: b.ultimatum.deadline, earned: Math.max(0, leaguePoints(world, clubId) - b.ultimatum.startPoints) };
    if (b.project) v.board.project = { investment: b.project.investment, support: b.project.support };
  }
  const c = world.economy.climate[clubId];
  if (c) v.climate = { level: c.level, causes: [...c.causes], since: c.since };
  return v;
}

/** Puntos de liga del club en la competición en curso. */
function leaguePoints(world: World, clubId: ClubId): number {
  const league = Object.values(world.leagues).find((l) => l.clubs.includes(clubId));
  const compId = league?.currentCompetition;
  if (!compId) return 0;
  let pts = 0;
  for (const m of Object.values(world.matches)) {
    if (m.competitionId !== compId || !m.result) continue;
    const r = m.result;
    if (m.home === clubId) pts += r.home > r.away ? 3 : r.home === r.away ? 1 : 0;
    else if (m.away === clubId) pts += r.away > r.home ? 3 : r.home === r.away ? 1 : 0;
  }
  return pts;
}

// ── Mercado ─────────────────────────────────────────────────────────────────

export interface MarketPlayerRow {
  id: PlayerId;
  name: string;
  position: Position;
  age: number;
  nationality: string;
  level: number;
  club: { id: ClubId; name: string } | null;
  value: number;
  /** Lo que pide su club (0 si es libre). */
  asking: number;
  /** Salario semanal que pediría para venir. */
  wageDemand: number;
  contractExpires: number | null;
  listed: boolean;
  transferRequest: boolean;
  shortlisted: boolean;
  /** Qué sabe el club de él por sus ojeadores (null: sin informes; no se puede comparar). */
  scouted: PlayerKnowledge["level"] | null;
}

export interface MarketFilter {
  position?: Position;
  maxAge?: number;
  minLevel?: number;
  maxPrice?: number;
  freeOnly?: boolean;
  listedOnly?: boolean;
  /** Texto en el nombre. */
  name?: string;
}

export interface NegotiationRow {
  id: string;
  status: NegotiationStatus;
  side: "buying" | "selling";
  player: { id: PlayerId; name: string };
  other: { id: ClubId; name: string } | null;
  terms: TransferTerms;
  counter?: TransferTerms;
  personal?: Pick<PersonalTerms, "wage" | "years" | "role">;
  personalCounter?: Pick<PersonalTerms, "wage" | "years" | "role">;
  reason?: string;
  deadline: number;
  /** Salario semanal que pediría el jugador (para empezar el formulario del contrato). */
  wageDemand: number;
}

export interface MarketView {
  club: ClubId | null;
  window: { open: boolean; index: number; ends: number | null };
  transferBudget: number;
  wageRoom: number;
  shortlist: MarketPlayerRow[];
  results: MarketPlayerRow[];
  negotiations: NegotiationRow[];
  delegation: Delegation;
  /** Últimos traspasos del mundo (lo que se comenta). */
  recent: { day: number; player: string; from: string | null; to: string; fee: number; loan: boolean }[];
}

const MAX_RESULTS = 40;

function row(world: World, p: Player, buyer: ClubId | null, shortlist: ReadonlySet<string>): MarketPlayerRow {
  const day = world.meta.today;
  const from = p.contract ? world.clubs[p.contract.clubId] : undefined;
  return {
    id: p.id,
    name: displayName(p),
    position: p.position,
    age: ageOn(p.birthDay, day),
    nationality: p.nationality,
    level: Math.round(currentAbility(p) * 10) / 10,
    club: from ? { id: from.id, name: from.name } : null,
    value: marketValue(p, day),
    asking: buyer ? askingPrice(world, p, buyer, day) : 0,
    wageDemand: buyer ? wageDemand(world, p, buyer) : 0,
    contractExpires: p.contract?.expires ?? null,
    listed: world.economy.listed[p.id] !== undefined,
    transferRequest: p.transferRequest !== undefined,
    shortlisted: shortlist.has(p.id),
    scouted: buyer ? playerKnowledge(world, buyer, p.id)?.level ?? null : null,
  };
}

export function marketView(world: World, managerId: ManagerId, filter: MarketFilter = {}): MarketView {
  const m = world.managers[managerId];
  const club = m?.clubId ?? null;
  const day = world.meta.today;
  const c = club ? world.clubs[club] : undefined;
  const ids = m ? world.economy.shortlists[m.id] ?? [] : [];
  const short = new Set(ids);
  const w = windowOf(day);
  const end = windowEnd(day);
  const name = filter.name?.trim().toLowerCase();
  const candidates: Player[] = [];
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    if (p.retired || (club && p.contract?.clubId === club)) continue;
    if (filter.position && p.position !== filter.position) continue;
    if (filter.freeOnly && p.contract) continue;
    if (filter.listedOnly && world.economy.listed[p.id] === undefined && p.transferRequest === undefined) continue;
    if (filter.maxAge !== undefined && ageOn(p.birthDay, day) > filter.maxAge) continue;
    if (filter.minLevel !== undefined && currentAbility(p) < filter.minLevel) continue;
    if (name && !displayName(p).toLowerCase().includes(name)) continue;
    candidates.push(p);
  }
  candidates.sort((a, b) => currentAbility(b) - currentAbility(a) || a.id.localeCompare(b.id));
  const results: MarketPlayerRow[] = [];
  for (const p of candidates) {
    if (results.length >= MAX_RESULTS) break;
    const r = row(world, p, club, short);
    if (filter.maxPrice !== undefined && (r.asking || 0) > filter.maxPrice) continue;
    results.push(r);
  }
  const negotiations: NegotiationRow[] = [];
  if (club) {
    for (const id of Object.keys(world.economy.negotiations).sort().reverse()) {
      const n = world.economy.negotiations[id]!;
      const buying = n.buyer === club && n.humanBuyer;
      const selling = n.seller === club && n.humanSeller;
      if (!buying && !selling) continue;
      if (["completed", "collapsed", "withdrawn", "rejected"].includes(n.status) && day - n.deadline > 30) continue;
      const p = world.players[n.player];
      const otherId = buying ? n.seller : n.buyer;
      const r: NegotiationRow = {
        id, status: n.status, side: buying ? "buying" : "selling",
        player: { id: n.player, name: p ? displayName(p) : n.player },
        other: otherId ? { id: otherId, name: world.clubs[otherId]?.name ?? otherId } : null,
        terms: n.terms, deadline: n.deadline,
        wageDemand: buying && p ? wageDemand(world, p, club) : 0,
      };
      if (n.counter) r.counter = n.counter;
      if (n.personal) r.personal = { wage: n.personal.wage, years: n.personal.years, role: n.personal.role };
      if (n.personalCounter) r.personalCounter = n.personalCounter;
      if (n.reason) r.reason = n.reason;
      negotiations.push(r);
    }
  }
  const recent = world.economy.transfers.slice(-15).reverse().map((t) => {
    const p = world.players[t.player];
    return {
      day: t.day, player: p ? displayName(p) : t.player,
      from: t.from ? world.clubs[t.from]?.name ?? t.from : null, to: world.clubs[t.to]?.name ?? t.to,
      fee: t.fee, loan: t.kind === "loan",
    };
  });
  return {
    club,
    window: { open: w >= 0, index: w, ends: end === -1 ? null : end },
    transferBudget: c?.finances.transferBudget ?? 0,
    wageRoom: club ? wageRoom(world, club) : 0,
    shortlist: ids.map((id) => world.players[id]).filter((p): p is Player => !!p && !p.retired).map((p) => row(world, p, club, short)),
    results,
    negotiations,
    delegation: m ? delegationOf(world, m.id) : { offers: false, renewals: false, press: false },
    recent,
  };
}
