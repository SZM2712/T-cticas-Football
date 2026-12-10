// Tableros del departamento de análisis (decisión del usuario, Fase 6A): equipo, jugadores, último
// partido, economía, ventas y administración. Lo que se ve depende del nivel del departamento, que
// parte del tamaño del club y se mejora invirtiendo (economy/analytics.ts). Solo lectura (regla 3).
// Nada de rasgos ocultos: nivel visible, minutos, goles, valoraciones y euros.

import type { Position } from "../config/attributes";
import { ANALYTICS_FORM_MATCHES, ANALYTICS_UPGRADE } from "../config/economy";
import { analyticsTier, nextAnalyticsTier, sizeTier, tierRank } from "../economy/analytics";
import { pendingDebt, wageBill } from "../economy/finance";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { ageOn, dateOf, seasonStartDay } from "../time/calendar";
import type { Match, World } from "../types/domain";
import type { AnalyticsTier, ProductKind, SponsorSlot } from "../types/economy";
import type { ClubId, PlayerId } from "../types/ids";
import { displayName } from "./player";

export interface AnalyticsMatch {
  day: number;
  round: number;
  opponent: string;
  home: boolean;
  gf: number;
  ga: number;
  points: number;
  /** Puntos acumulados y puesto en la tabla tras el partido (estándar en adelante). */
  total: number;
  position: number;
  /** Avanzado (motor completo): ocasiones (xG), tiros y posesión. */
  xgFor?: number;
  xgAgainst?: number;
  shotsFor?: number;
  shotsAgainst?: number;
  possession?: number;
}

export interface AnalyticsPlayer {
  id: PlayerId;
  name: string;
  position: Position;
  age: number;
  apps: number;
  goals: number;
  assists: number;
  /** Estándar: minutos, valoración media y nivel visible. */
  minutes?: number;
  rating?: number | null;
  level?: number;
  /** Avanzado: salario semanal. Élite: valor de mercado. */
  wage?: number;
  value?: number;
}

export interface LastMatchView {
  day: number;
  competitionKey: string;
  home: string;
  away: string;
  /** Lado del club (0 local, 1 visitante). */
  side: 0 | 1;
  score: [number, number];
  goals: { minute: number; side: 0 | 1; scorer: string; assist?: string }[];
  cards: { minute: number; side: 0 | 1; player: string; red: boolean }[];
  /** Estándar: tiros, a puerta y posesión del local. Avanzado: xG y mejor jugador. */
  shots?: [number, number];
  onTarget?: [number, number];
  possession?: number;
  xg?: [number, number];
  motm?: string;
}

export interface AnalyticsView {
  club: { id: ClubId; name: string };
  department: {
    tier: AnalyticsTier;
    /** Lo que le da su tamaño (sin invertir). */
    sizeTier: AnalyticsTier;
    building?: { tier: AnalyticsTier; ready: number };
    /** Siguiente mejora posible: nivel, coste (€) y días. */
    next?: { tier: AnalyticsTier; cost: number; days: number };
    /** Solo el club que dirige el usuario puede invertir. */
    canInvest: boolean;
  };
  team: {
    teams: number;
    matches: AnalyticsMatch[];
    comparison?: { metric: "goalsFor" | "goalsAgainst" | "points" | "xgFor" | "xgAgainst" | "possession"; club: number; league: number }[];
    opponent?: { name: string; form: ("W" | "D" | "L")[]; gf: number; ga: number; xgFor?: number; xgAgainst?: number };
  };
  players: AnalyticsPlayer[];
  lastMatch?: LastMatchView;
  economy: {
    balance: number;
    revenue: number;
    wageBill: number;
    debt: number;
    /** Estándar: salarios por jugador (los más altos). */
    wages?: { name: string; wage: number }[];
    /** Avanzado: dinero por mes. */
    months?: { year: number; month: number; income: number; wages: number; operations: number; transfers: number; other: number }[];
    /** Élite: caja prevista a final de temporada al ritmo de los últimos meses. */
    projection?: { balance: number; day: number };
  };
  sales?: {
    sales: number;
    profit: number;
    byProduct?: { product: ProductKind; sales: number }[];
    sponsors?: { slot: SponsorSlot; perSeason: number; untilSeason: number }[];
    stores?: number;
    kit?: "loved" | "ok" | "disliked";
  };
  admin: {
    /** Contratos que acaban esta temporada. */
    expiringThisSeason: number;
    /** Estándar: contratos que acaban en los próximos 12 meses. */
    expiring?: { name: string; expires: number; wage: number }[];
    /** Avanzado: masa salarial comprometida por temporada (€/año). */
    commitments?: { season: number; amount: number }[];
    /** Élite: plantilla por franjas de edad. */
    ages?: { band: "u21" | "21to25" | "26to29" | "30plus"; count: number }[];
  };
}

const at = (t: AnalyticsTier, min: AnalyticsTier) => tierRank(t) >= tierRank(min);
const round2 = (x: number) => Math.round(x * 100) / 100;
const mean = (xs: number[]) => (xs.length ? round2(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

export function analyticsView(world: World, clubId: ClubId): AnalyticsView | undefined {
  const club = world.clubs[clubId];
  if (!club) return undefined;
  const tier = analyticsTier(world, clubId);
  const dep = world.economy.analytics[clubId];
  const next = nextAnalyticsTier(world, clubId);
  const v: AnalyticsView = {
    club: { id: club.id, name: club.name },
    department: { tier, sizeTier: sizeTier(world, clubId), canInvest: !!world.dressing[clubId] },
    team: { teams: 0, matches: [] },
    players: [],
    economy: { balance: club.finances.balance, revenue: Math.round(club.finances.revenue * 1e6), wageBill: wageBill(world, clubId), debt: (world.economy.accounts[clubId]?.debt ?? 0) + pendingDebt(world, clubId) },
    admin: { expiringThisSeason: 0 },
  };
  if (dep?.building) v.department.building = { ...dep.building };
  if (next) v.department.next = { tier: next, cost: Math.round(ANALYTICS_UPGRADE[next].cost * 1e6), days: ANALYTICS_UPGRADE[next].days };

  team(world, clubId, tier, v);
  players(world, clubId, tier, v);
  lastMatch(world, clubId, tier, v);
  economy(world, clubId, tier, v);
  sales(world, clubId, tier, v);
  admin(world, clubId, tier, v);
  return v;
}

// ── Equipo ──────────────────────────────────────────────────────────────────

function team(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  const league = Object.keys(world.leagues).sort().map((id) => world.leagues[id]!).find((l) => l.clubs.includes(clubId));
  const comp = league?.currentCompetition ? world.competitions[league.currentCompetition] : undefined;
  if (!comp) return;
  v.team.teams = comp.participants.length;
  const played = Object.values(world.matches).filter((m) => m.competitionId === comp.id && m.result)
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
  // Tabla acumulada partido a partido: puesto del club tras cada uno de sus partidos.
  const table = new Map<string, { pts: number; gd: number; gf: number }>(comp.participants.map((t) => [t as string, { pts: 0, gd: 0, gf: 0 }]));
  const sums = { matches: 0, goals: 0, points: 0, xg: 0, xgMatches: 0 };
  for (const m of played) {
    const r = m.result!;
    sums.matches++;
    sums.goals += r.home + r.away;
    sums.points += r.home === r.away ? 2 : 3;
    if (r.stats) {
      sums.xg += (r.stats.xg[0] + r.stats.xg[1]) / 100;
      sums.xgMatches++;
    }
    for (const [t, gf, ga] of [[m.home, r.home, r.away], [m.away, r.away, r.home]] as const) {
      const row = table.get(t);
      if (!row) continue;
      row.pts += gf > ga ? 3 : gf === ga ? 1 : 0;
      row.gd += gf - ga;
      row.gf += gf;
    }
    if (m.home !== clubId && m.away !== clubId) continue;
    const home = m.home === clubId;
    const gf = home ? r.home : r.away;
    const ga = home ? r.away : r.home;
    const order = [...table.entries()].sort((a, b) => b[1].pts - a[1].pts || b[1].gd - a[1].gd || b[1].gf - a[1].gf || a[0].localeCompare(b[0]));
    const row: AnalyticsMatch = {
      day: m.day, round: v.team.matches.length + 1, opponent: world.clubs[home ? m.away : m.home]?.name ?? "", home, gf, ga,
      points: gf > ga ? 3 : gf === ga ? 1 : 0, total: table.get(clubId)?.pts ?? 0, position: order.findIndex(([id]) => id === clubId) + 1,
    };
    if (at(tier, "advanced") && r.stats) {
      const s = r.stats;
      const [us, them] = home ? ([0, 1] as const) : ([1, 0] as const);
      row.xgFor = s.xg[us] / 100;
      row.xgAgainst = s.xg[them] / 100;
      row.shotsFor = s.shots[us];
      row.shotsAgainst = s.shots[them];
      row.possession = home ? s.possession : 100 - s.possession;
    }
    v.team.matches.push(row);
  }
  // Un club con análisis básico solo ve sus últimos partidos.
  if (!at(tier, "standard")) {
    v.team.matches = v.team.matches.slice(-ANALYTICS_FORM_MATCHES);
    return;
  }
  const ms = v.team.matches;
  if (ms.length && sums.matches) {
    const perTeam = round2(sums.goals / (2 * sums.matches));
    v.team.comparison = [
      { metric: "goalsFor", club: mean(ms.map((x) => x.gf)), league: perTeam },
      { metric: "goalsAgainst", club: mean(ms.map((x) => x.ga)), league: perTeam },
      { metric: "points", club: mean(ms.map((x) => x.points)), league: round2(sums.points / (2 * sums.matches)) },
    ];
    const withXg = ms.filter((x) => x.xgFor !== undefined);
    if (at(tier, "advanced") && withXg.length && sums.xgMatches) {
      const xgTeam = round2(sums.xg / (2 * sums.xgMatches));
      v.team.comparison.push(
        { metric: "xgFor", club: mean(withXg.map((x) => x.xgFor!)), league: xgTeam },
        { metric: "xgAgainst", club: mean(withXg.map((x) => x.xgAgainst!)), league: xgTeam },
        { metric: "possession", club: mean(withXg.map((x) => x.possession!)), league: 50 },
      );
    }
  }
  if (!at(tier, "elite")) return;
  const nextMatch = Object.values(world.matches)
    .filter((m) => !m.result && m.competitionId === comp.id && (m.home === clubId || m.away === clubId) && m.day >= world.meta.today)
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id))[0];
  if (!nextMatch) return;
  const rival = nextMatch.home === clubId ? nextMatch.away : nextMatch.home;
  const last = played.filter((m) => m.home === rival || m.away === rival).slice(-5).map((m) => {
    const r = m.result!;
    const home = m.home === rival;
    return { gf: home ? r.home : r.away, ga: home ? r.away : r.home, xg: r.stats ? [r.stats.xg[home ? 0 : 1] / 100, r.stats.xg[home ? 1 : 0] / 100] : undefined };
  });
  v.team.opponent = {
    name: world.clubs[rival]?.name ?? "",
    form: last.map((x) => (x.gf > x.ga ? "W" : x.gf < x.ga ? "L" : "D")),
    gf: mean(last.map((x) => x.gf)),
    ga: mean(last.map((x) => x.ga)),
  };
  const withXg = last.filter((x) => x.xg);
  if (withXg.length) {
    v.team.opponent.xgFor = mean(withXg.map((x) => x.xg![0]!));
    v.team.opponent.xgAgainst = mean(withXg.map((x) => x.xg![1]!));
  }
}

// ── Jugadores ───────────────────────────────────────────────────────────────

function players(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  const club = world.clubs[clubId]!;
  const day = world.meta.today;
  const season = world.meta.season;
  for (const id of club.squad) {
    const p = world.players[id];
    if (!p) continue;
    let apps = 0, goals = 0, assists = 0, minutes = 0, ratingSum = 0;
    for (const compId of Object.keys(world.stats).sort()) {
      if (world.competitions[compId]?.season !== season) continue;
      const st = world.stats[compId]![p.id];
      if (!st || st.team !== clubId) continue;
      apps += st.apps;
      goals += st.goals;
      assists += st.assists;
      minutes += st.minutes;
      ratingSum += st.ratingSum;
    }
    const row: AnalyticsPlayer = { id: p.id, name: displayName(p), position: p.position, age: ageOn(p.birthDay, day), apps, goals, assists };
    if (at(tier, "standard")) {
      row.minutes = minutes;
      row.rating = apps ? round2(ratingSum / apps) : null;
      row.level = Math.round(currentAbility(p) * 10) / 10;
    }
    if (at(tier, "advanced") && p.contract) row.wage = p.contract.wage;
    if (at(tier, "elite")) row.value = marketValue(p, day);
    v.players.push(row);
  }
  v.players.sort((a, b) => b.goals + b.assists - (a.goals + a.assists) || b.apps - a.apps || a.id.localeCompare(b.id));
}

// ── Último partido ──────────────────────────────────────────────────────────

function lastMatch(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  let m: Match | undefined;
  for (const x of Object.values(world.matches)) {
    if (!x.result || (x.home !== clubId && x.away !== clubId)) continue;
    if (!m || x.day > m.day || (x.day === m.day && x.id > m.id)) m = x;
  }
  if (!m) return;
  const r = m.result!;
  const name = (id: string) => (world.players[id] ? displayName(world.players[id]!) : id);
  const out: LastMatchView = {
    day: m.day,
    competitionKey: world.competitions[m.competitionId]?.nameKey ?? "",
    home: world.clubs[m.home]?.name ?? m.home,
    away: world.clubs[m.away]?.name ?? m.away,
    side: m.home === clubId ? 0 : 1,
    score: [r.home, r.away],
    goals: r.goals.map((g) => ({ minute: g.minute, side: g.side, scorer: name(g.scorer), ...(g.assist ? { assist: name(g.assist) } : {}) })),
    cards: r.cards.map((c) => ({ minute: c.minute, side: c.side, player: name(c.player), red: c.red })),
  };
  if (at(tier, "standard") && r.stats) {
    out.shots = [...r.stats.shots];
    out.onTarget = [...r.stats.onTarget];
    out.possession = r.stats.possession;
  }
  if (at(tier, "advanced")) {
    if (r.stats) out.xg = [r.stats.xg[0] / 100, r.stats.xg[1] / 100];
    if (r.motm) out.motm = name(r.motm);
  }
  v.lastMatch = out;
}

// ── Economía ────────────────────────────────────────────────────────────────

function economy(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  if (!at(tier, "standard")) return;
  const club = world.clubs[clubId]!;
  v.economy.wages = club.squad.map((id) => world.players[id]).filter((p): p is NonNullable<typeof p> => !!p?.contract)
    .map((p) => ({ name: displayName(p), wage: p.contract!.wage }))
    .sort((a, b) => b.wage - a.wage || a.name.localeCompare(b.name)).slice(0, 15);
  if (!at(tier, "advanced")) return;
  const months = new Map<string, NonNullable<AnalyticsView["economy"]["months"]>[number]>();
  for (const e of world.economy.ledger[clubId] ?? []) {
    const { y, m } = dateOf(e.day);
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const row = months.get(key) ?? { year: y, month: m, income: 0, wages: 0, operations: 0, transfers: 0, other: 0 };
    if (e.kind === "income" || e.kind === "prize") row.income += e.amount;
    else if (e.kind === "wages" || e.kind === "bonus") row.wages += e.amount;
    else if (e.kind === "operations") row.operations += e.amount;
    else if (e.kind === "transferIn" || e.kind === "transferOut" || e.kind === "installment") row.transfers += e.amount;
    else row.other += e.amount;
    months.set(key, row);
  }
  v.economy.months = [...months.keys()].sort().map((k) => months.get(k)!).slice(-12);
  if (!at(tier, "elite")) return;
  // Caja prevista a final de temporada (30 de junio) al ritmo medio de los últimos meses completos.
  const full = v.economy.months.slice(0, -1).slice(-6);
  if (!full.length) return;
  const perMonth = mean(full.map((x) => x.income + x.wages + x.operations + x.other));
  const end = seasonStartDay(world.meta.season + 1) - 1;
  const left = Math.max(0, (end - world.meta.today) / 30.4);
  v.economy.projection = { balance: Math.round(club.finances.balance + perMonth * left), day: end };
}

// ── Ventas ──────────────────────────────────────────────────────────────────

function sales(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  const c = world.economy.commercial[clubId];
  if (!c) return;
  const s: NonNullable<AnalyticsView["sales"]> = { sales: c.lastMonth.sales, profit: c.lastMonth.profit };
  if (at(tier, "standard")) {
    s.byProduct = (Object.keys(c.lastMonth.byProduct).sort() as ProductKind[])
      .map((product) => ({ product, sales: c.lastMonth.byProduct[product] ?? 0 })).sort((a, b) => b.sales - a.sales || a.product.localeCompare(b.product));
  }
  if (at(tier, "advanced")) s.sponsors = c.sponsors.map((x) => ({ slot: x.slot, perSeason: x.perSeason, untilSeason: x.untilSeason }));
  if (at(tier, "elite")) {
    s.stores = c.stores.length;
    s.kit = c.kit.reception;
  }
  v.sales = s;
}

// ── Administración ──────────────────────────────────────────────────────────

function admin(world: World, clubId: ClubId, tier: AnalyticsTier, v: AnalyticsView): void {
  const club = world.clubs[clubId]!;
  const day = world.meta.today;
  const seasonEnd = seasonStartDay(world.meta.season + 1);
  const squad = club.squad.map((id) => world.players[id]).filter((p): p is NonNullable<typeof p> => !!p);
  const own = squad.filter((p) => p.contract && p.contract.clubId === clubId && !p.contract.loan);
  v.admin.expiringThisSeason = own.filter((p) => p.contract!.expires < seasonEnd).length;
  if (!at(tier, "standard")) return;
  v.admin.expiring = own.filter((p) => p.contract!.expires <= day + 365)
    .map((p) => ({ name: displayName(p), expires: p.contract!.expires, wage: p.contract!.wage }))
    .sort((a, b) => a.expires - b.expires || a.name.localeCompare(b.name));
  if (!at(tier, "advanced")) return;
  v.admin.commitments = [0, 1, 2, 3, 4].map((k) => {
    const start = seasonStartDay(world.meta.season + k);
    const amount = own.filter((p) => p.contract!.expires >= start).reduce((s, p) => s + p.contract!.wage * 52, 0);
    return { season: world.meta.season + k, amount };
  });
  if (!at(tier, "elite")) return;
  const bands = { u21: 0, "21to25": 0, "26to29": 0, "30plus": 0 };
  for (const p of squad) {
    const a = ageOn(p.birthDay, day);
    bands[a < 21 ? "u21" : a <= 25 ? "21to25" : a <= 29 ? "26to29" : "30plus"]++;
  }
  v.admin.ages = (Object.keys(bands) as (keyof typeof bands)[]).map((band) => ({ band, count: bands[band] }));
}
