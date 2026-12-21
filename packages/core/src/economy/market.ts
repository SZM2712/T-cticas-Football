// Mercado de la IA (Fase 6): en cada ventana, los clubes de las ligas jugables detectan sus
// necesidades (huecos y puestos flojos), buscan a quien las cubre y pueden pagar, negocian con
// el club y con el jugador, y cierran traspasos, cesiones o fichajes libres con sus cláusulas.
// A un club dirigido por un humano la IA le hace ofertas: decide él.

import {
  AI_MARKET_EVERY, AI_MAX_AGE, AI_MAX_PRICE, AI_MIN_UPGRADE, AI_RELEASE_MULT, AI_SELL_ON, AI_SIGNINGS_MAX, ASKING, LOAN_MAX_AGE, LOAN_WAGE_SHARE,
  AGENT_WAGE, AI_OFFER_REPLY_DAYS, FORCED_SALE, INTEREST_DAYS, SQUAD_TARGET, WAGE_DEMAND, WAIT_FOR_BIGGER, WINDOWS,
} from "../config/economy";
import { agentOf, agentSway } from "./agents";
import { SQUAD_TEMPLATE, type Position } from "../config/attributes";
import { SHADOW_SQUAD_SIZE } from "../config/generation";
import { abilityAt, familiarity } from "../match/lineup";
import { currentAbility } from "../player/ability";
import { marketValue } from "../player/value";
import { fnv1a32 } from "../rng/hash";
import type { Rng } from "../rng/rng";
import { ageOn, dateOf, dayOf } from "../time/calendar";
import type { Club, Player, World } from "../types/domain";
import type { ContractClauses, Negotiation, PersonalTerms, TransferTerms } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";
import { canAfford, wageRoom, wageScale } from "./finance";
import { executeTransfer } from "./transfers";
import { notify } from "../social/store";
import { emit } from "../events/log";

const POSITIONS = Object.keys(SQUAD_TEMPLATE) as Position[];

/** Ventana abierta hoy: 0 verano, 1 invierno, −1 cerrada. */
export function windowOf(day: GameDay): number {
  const { m, d } = dateOf(day);
  return WINDOWS.findIndex((w) => (m > w.from[0] || (m === w.from[0] && d >= w.from[1])) && (m < w.to[0] || (m === w.to[0] && d <= w.to[1])));
}

/** Último día de la ventana abierta (o −1). */
export function windowEnd(day: GameDay): GameDay | -1 {
  const i = windowOf(day);
  if (i < 0) return -1;
  const { y } = dateOf(day);
  const w = WINDOWS[i]!;
  return dayOf(y, w.to[0], w.to[1]);
}

/** Años de contrato que le quedan. */
function yearsLeft(p: Player, day: GameDay): number {
  return p.contract ? Math.max(0, (p.contract.expires - day) / 365) : 0;
}

/** Los mejores del club por nivel (el núcleo que no se vende fácilmente). */
/** Durante el mercado diario los niveles no cambian: se guardan por club (se vacía al terminar). */
let rankCache: Map<string, { key: string; levels: Map<string, number> }> | null = null;

export function rankInSquad(world: World, p: Player, club: ClubId): number {
  const level = currentAbility(p);
  const squad = world.clubs[club]?.squad ?? [];
  if (rankCache) {
    const key = squad.join(",");
    let c = rankCache.get(club);
    if (!c || c.key !== key) {
      const levels = new Map<string, number>();
      for (const id of squad) {
        const q = world.players[id];
        if (q) levels.set(id, currentAbility(q));
      }
      rankCache.set(club, (c = { key, levels }));
    }
    let n = 0;
    for (const [id, l] of c.levels) if (id !== p.id && l > level) n++;
    return n;
  }
  return squad.filter((id) => {
    const q = world.players[id];
    return q && q.id !== p.id && currentAbility(q) > level;
  }).length;
}

/** Precio que pide el vendedor: siempre por encima del valor (necesidad, años, comprador rico o humano). */
export function askingPrice(world: World, p: Player, buyer: ClubId, day: GameDay, rivals = 0): number {
  const seller = p.contract?.clubId;
  const value = marketValue(p, day);
  if (!seller) return 0;
  const s = world.clubs[seller];
  const b = world.clubs[buyer];
  let k = ASKING.base + ASKING.perYear * Math.min(5, yearsLeft(p, day)) + ASKING.perRival * rivals;
  if (rankInSquad(world, p, seller) < 3) k += ASKING.key;
  if (s && b && b.finances.revenue > 2 * s.finances.revenue) k += ASKING.richBuyer;
  if (world.dressing[buyer]) k += ASKING.humanBuyer;
  if (world.economy.listed[p.id] !== undefined) k += ASKING.listed;
  if (world.economy.forced[p.id] !== undefined) k += FORCED_SALE;
  return Math.round((value * Math.max(ASKING.floor, k)) / 1000) * 1000;
}

/** Salario semanal que pide para ir a ese club (el proyecto y la ambición pueden rebajarlo). */
export function wageDemand(world: World, p: Player, buyer: ClubId, project = false): number {
  const club = world.clubs[buyer]!;
  const scale = wageScale(currentAbility(p), club) * WAGE_DEMAND.overScale;
  const current = (p.contract?.wage ?? 0) * WAGE_DEMAND.overCurrent;
  let w = Math.max(scale, current) * (1 + AGENT_WAGE * (agentOf(world, p).greed - 0.5));
  const from = p.contract ? world.clubs[p.contract.clubId] : undefined;
  // Ir a un club más grande o con un proyecto que le convence: cobra algo menos.
  if (from && club.reputation > from.reputation + 0.1) w *= 1 - WAGE_DEMAND.ambitionDiscount * p.psych.ambition;
  if (project) w *= 1 - 0.1 * p.psych.ambition;
  return Math.round(w / 50) * 50;
}

/** ¿Quiere ir? Nadie baja mucho de categoría salvo que no juegue o esté libre; la lealtad pesa. */
export function willingToJoin(world: World, p: Player, buyer: ClubId, rng: Rng, project = false): boolean {
  const to = world.clubs[buyer]!;
  const from = p.contract ? world.clubs[p.contract.clubId] : undefined;
  if (!from) return true;
  const gap = to.reputation - from.reputation;
  const unhappy = p.transferRequest !== undefined || world.economy.listed[p.id] !== undefined;
  let need = -0.08 - (unhappy ? 0.2 : 0) + 0.15 * p.psych.loyalty * (gap < 0 ? 1 : 0) - (project ? 0.08 * p.psych.ambition : 0) - agentSway(world, p, buyer);
  // Al principio del verano, el bueno y ambicioso espera a ver si llama alguien más grande.
  const day = world.meta.today;
  const { m, d } = dateOf(day);
  if (m === 7 && d <= WAIT_FOR_BIGGER.days && p.psych.ambition > 0.6 && rankInSquad(world, p, from.id) < 11) need += WAIT_FOR_BIGGER.gap;
  need += rng.normal(0, 0.05);
  return gap >= need;
}

/** Papel que tendría en el club comprador. */
export function roleAt(world: World, p: Player, buyer: ClubId): PersonalTerms["role"] {
  const rank = rankInSquad(world, p, buyer);
  const age = ageOn(p.birthDay, world.meta.today);
  if (rank < 3) return "keyPlayer";
  if (rank < 11) return "firstTeam";
  if (rank < 18) return "rotation";
  return age <= 20 ? "prospect" : "backup";
}

/** Cláusulas que pone la IA en un contrato nuevo. */
function aiClauses(world: World, p: Player, buyer: Club, fee: number, rng: Rng): ContractClauses {
  const value = marketValue(p, world.meta.today);
  const c: ContractClauses = {
    releaseClause: { amount: Math.round((Math.max(fee, value) * rng.range(AI_RELEASE_MULT[0], AI_RELEASE_MULT[1])) / 100_000) * 100_000, scope: rng.chance(0.2) ? "foreign" : "any" },
  };
  if ((p.position === "ST" || p.position === "AM" || p.position === "LW" || p.position === "RW") && rng.chance(0.6)) {
    c.bonuses = [{ kind: "goals", threshold: rng.int(8, 15), amount: Math.round(wageScale(currentAbility(p), buyer) * 6) }];
  }
  if (rng.chance(0.5)) c.raises = { yearly: round(rng.range(0.02, 0.06), 3) };
  if (buyer.reputation < 0.55 && currentAbility(p) >= buyer.quality && rng.chance(0.5)) c.relegationExit = Math.round((value * 1.2) / 100_000) * 100_000;
  if (rng.chance(0.3)) c.raises = { ...c.raises, promotion: 0.1, relegationCut: 0.15 };
  return c;
}

interface Need {
  /** Hueco en la plantilla tipo (urge) o mejora de un titular. */
  hole: boolean;
  /** Mejora oportunista: solo si aparece la ocasión. */
  upgrade?: boolean;
  pos: Position;
  /** Nivel que tiene hoy en el puesto (el peor titular o el hueco). */
  current: number;
  /** Mínimo que pide al fichaje. */
  min: number;
}

/** Necesidades del club: puestos sin el fondo de armario de la plantilla tipo o con un titular flojo. */
export function needsOf(world: World, club: Club): Need[] {
  const squad = club.squad.map((id) => world.players[id]!).filter((p) => p && !p.injury);
  const out: Need[] = [];
  for (const pos of POSITIONS) {
    const options = squad.filter((p) => familiarity(p, pos) >= 0.75).map((p) => abilityAt(p, pos)).sort((a, b) => b - a);
    const want = SQUAD_TEMPLATE[pos];
    const best = options[0] ?? 0;
    if (options.length < want) out.push({ pos, current: options[want - 1] ?? 0, min: club.quality - 1.2, hole: true });
    else if (best < club.quality - 0.4) out.push({ pos, current: best, min: best + AI_MIN_UPGRADE, hole: false });
  }
  out.sort((a, b) => Number(b.hole) - Number(a.hole) || a.current - b.current || POSITIONS.indexOf(a.pos) - POSITIONS.indexOf(b.pos));
  // Sin huecos ni puestos flojos: mejorar al titular más flojo del once (si aparece la ocasión).
  if (!out.length) {
    let weakest: Need | undefined;
    for (const pos of POSITIONS) {
      const best = Math.max(0, ...squad.filter((p) => familiarity(p, pos) >= 0.75).map((p) => abilityAt(p, pos)));
      if (best > 0 && (!weakest || best < weakest.current)) weakest = { pos, current: best, min: best + AI_MIN_UPGRADE, hole: false };
    }
    if (weakest) out.push({ ...weakest, upgrade: true });
  }
  return out;
}

/** Índice del día: jugadores por puesto natural, del mejor al peor. */
interface Ranked {
  p: Player;
  level: number;
}
const indexCache = new WeakMap<World, Map<string, Map<Position, Ranked[]>>>();
/** Índice del día (todos o solo libres): se construye la primera vez que se pide ese día. */
function index(world: World, day: GameDay, freeOnly: boolean): Map<Position, Ranked[]> {
  let byDay = indexCache.get(world);
  const key = `${day}/${freeOnly ? "free" : "all"}`;
  const hit = byDay?.get(key);
  if (hit) return hit;
  if (!byDay || ![...byDay.keys()].every((k) => k.startsWith(`${day}/`))) indexCache.set(world, (byDay = new Map()));
  const byPos = new Map<Position, Ranked[]>();
  for (const id of Object.keys(world.players).sort()) {
    const p = world.players[id]!;
    if (p.retired || (freeOnly && p.contract)) continue;
    const r = { p, level: abilityAt(p, p.position) };
    const list = byPos.get(p.position);
    if (list) list.push(r);
    else byPos.set(p.position, [r]);
  }
  for (const list of byPos.values()) list.sort((a, b) => b.level - a.level || (a.p.id < b.p.id ? -1 : 1));
  byDay.set(key, byPos);
  return byPos;
}
/** Jugadores de un puesto del mejor al peor (solo libres si se pide), empezando por debajo de un techo. */
function candidates(world: World, day: GameDay, pos: Position, freeOnly = false, ceiling = Infinity): Ranked[] {
  const list = index(world, day, freeOnly).get(pos) ?? [];
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.level > ceiling) lo = mid + 1;
    else hi = mid;
  }
  return lo ? list.slice(lo) : list;
}

/** Marca como transferibles a los que sobran en una plantilla de la IA demasiado larga. */
function listSurplus(world: World, club: Club, day: GameDay): void {
  if (club.squad.length <= SQUAD_TARGET) return;
  const squad = club.squad.map((id) => world.players[id]!).filter((p) => p && p.contract?.clubId === club.id && !p.contract.loan);
  squad.sort((a, b) => currentAbility(a) - currentAbility(b) || a.id.localeCompare(b.id));
  for (const p of squad.slice(0, club.squad.length - SQUAD_TARGET)) if (ageOn(p.birthDay, day) >= 22) world.economy.listed[p.id] ??= day;
}

/** Atractivo de un club para el jugador: prestigio, papel, salario y lo que aconseja su representante. */
function appeal(world: World, p: Player, i: { club: ClubId; wage: number; role: PersonalTerms["role"] }): number {
  const roleScore = { keyPlayer: 0.3, firstTeam: 0.2, rotation: 0.05, backup: -0.1, prospect: 0 }[i.role];
  const wage = Math.log(Math.max(1, i.wage)) * 0.05;
  return (world.clubs[i.club]?.reputation ?? 0) * (0.6 + 0.6 * p.psych.ambition) + roleScore + wage + agentSway(world, p, i.club);
}

/** Registra el interés de un club; devuelve los rivales vivos y si el jugador prefiere a otro. */
function registerInterest(world: World, p: Player, club: ClubId, fee: number, wage: number, role: PersonalTerms["role"], day: GameDay): { rivals: number; prefersOther: boolean } {
  const list = (world.economy.interest[p.id] ??= []).filter((i) => day - i.day <= INTEREST_DAYS && i.club !== club);
  const mine = { club, day, fee, wage, role };
  world.economy.interest[p.id] = [...list, mine];
  if (!list.length) return { rivals: 0, prefersOther: false };
  const best = [...list, mine].sort((a, b) => appeal(world, p, b) - appeal(world, p, a) || a.club.localeCompare(b.club))[0]!;
  return { rivals: list.length, prefersOther: best.club !== club };
}

/** El jugador de un club humano se entera (por su representante) de que un club más grande lo quiere. */
function rumourToPlayer(world: World, p: Player, buyer: ClubId, _day: GameDay): void {
  const own = world.clubs[p.clubId ?? ""];
  const big = world.clubs[buyer];
  emit(world, "market.interest", { player: p.id, club: buyer });
  if (!own || !big || big.reputation <= own.reputation + 0.05) return;
  if (p.psych.ambition > 0.6) {
    p.state.tensions.statusGap = round(Math.min(1, (p.state.tensions.statusGap ?? 0) + 0.1 * p.psych.ambition), 4);
    p.state.morale = round(clamp(p.state.morale - 0.03, -1, 1), 3);
  }
}

/** Oferta de la IA a un club dirigido por un humano: la decide él (negociación recibida). */
function offerToHuman(world: World, p: Player, buyer: ClubId, terms: TransferTerms, day: GameDay): void {
  const seller = p.contract!.clubId;
  const exists = Object.values(world.economy.negotiations).some((n) => n.player === p.id && n.buyer === buyer && (n.status === "offered" || n.status === "countered"));
  if (exists) return;
  const n: Negotiation = {
    id: nextId<string>(world, "ng", 6), player: p.id, buyer, seller, status: "offered", terms, created: day, deadline: (day + AI_OFFER_REPLY_DAYS) as GameDay,
    humanBuyer: false, humanSeller: true,
  };
  world.economy.negotiations[n.id] = n;
  notify(world, day, seller, "offerReceived", { player: p.id, ref: n.id });
  rumourToPlayer(world, p, buyer, day);
}

/** Embudo del mercado de los clubes del juego (para la simulación de balance). */
export const marketFunnel: Record<string, number> = {};
const funnel = (k: string): void => {
  marketFunnel[k] = (marketFunnel[k] ?? 0) + 1;
};

/** Un día de mercado de un club de la IA: como mucho un fichaje. */
function aiClubMarket(world: World, club: Club, day: GameDay, win: number, rng: Rng): void {
  funnel("days");
  const open = win >= 0;
  if (open) listSurplus(world, club, day);
  if (open && (world.economy.windowSignings[club.id] ?? 0) >= AI_SIGNINGS_MAX[win]!) return funnel("quotaFull");
  const needs = needsOf(world, club);
  if (!needs.length) return funnel("noNeed");
  const need = needs[0]!;
  // Fuera de ventana solo se fichan agentes libres para tapar huecos; una mejora, solo a veces.
  if (!open && !need.hole) return funnel("closedNoHole");
  if (need.upgrade && !rng.chance(0.35)) return funnel("noUpgradeToday");
  const room = wageRoom(world, club.id);
  const budget = club.finances.transferBudget;
  const options: { p: Player; price: number; loan: boolean; score: number }[] = [];
  for (const { p, level } of candidates(world, day, need.pos, !open, club.quality + 2.5)) {
    if (level < need.min) break;
    if (p.clubId === club.id || p.contract?.clubId === club.id || p.contract?.loan) continue;
    if (!open && p.contract) continue;
    const age = ageOn(p.birthDay, day);
    const free = !p.contract;
    const seller = p.contract ? world.clubs[p.contract.clubId] : undefined;
    // Cesión: joven de un club más grande que no cuenta allí.
    const loan = !free && age <= LOAN_MAX_AGE && !!seller && seller.reputation > club.reputation + 0.1 && rankInSquad(world, p, seller.id) >= 16;
    if (!loan && !free && age > AI_MAX_AGE) continue;
    if (!free && !loan && marketValue(p, day) * ASKING.floor > budget) continue;
    if (!willingToJoin(world, p, club.id, rng)) continue;
    const price = free || loan ? 0 : askingPrice(world, p, club.id, day);
    if (!free && !loan && price > budget) continue;
    options.push({ p, price, loan, score: level - need.current - price / Math.max(1, budget) });
    if (options.length >= 25) break;
  }
  if (!options.length) return funnel("noCandidates");
  options.sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id));
  const pick = options[Math.min(options.length - 1, rng.int(0, Math.min(2, options.length - 1)))]!;
  const { p, loan } = pick;
  const seller = p.contract?.clubId ?? null;
  const wage = wageDemand(world, p, club.id);
  const myShare = loan ? wage * LOAN_WAGE_SHARE : wage;
  if (myShare > room) return funnel("noWageRoom");
  // Pujas: si otros clubes lo quieren, el precio sube y el jugador elige.
  const bid = registerInterest(world, p, club.id, pick.price, wage, roleAt(world, p, club.id), day);
  if (bid.prefersOther) return funnel("lostBid");
  if (bid.rivals && pick.price > 0) pick.price = askingPrice(world, p, club.id, day, bid.rivals);
  // Cláusula de rescisión o de salida por descenso: si el vendedor pide más, se paga la cláusula.
  const clause = p.contract?.clauses?.releaseClause?.amount;
  let fee = pick.price;
  let kind: "transfer" | "loan" | "free" | "releaseClause" = loan ? "loan" : seller ? "transfer" : "free";
  if (seller && !loan) {
    const sellerClub = world.clubs[seller]!;
    const key = rankInSquad(world, p, seller) < 3 && sellerClub.reputation >= club.reputation;
    const offer = Math.round(marketValue(p, day) * rng.range(1, 1.25));
    const max = Math.min(budget, marketValue(p, day) * AI_MAX_PRICE);
    if (world.dressing[seller]) {
      funnel("toHuman");
      offerToHuman(world, p, club.id, { fee: Math.min(max, Math.max(offer, fee * 0.9)), installments: 1, sellOnPct: 0 }, day);
      return;
    }
    if (key || fee > max) {
      if (clause !== undefined && clause <= max) {
        fee = clause;
        kind = "releaseClause";
      } else return funnel(key ? "keyPlayer" : "tooExpensive");
    } else fee = Math.max(offer, fee);
  }
  if (seller && loan && world.dressing[seller]) {
    offerToHuman(world, p, club.id, { fee: 0, installments: 1, sellOnPct: 0, loan: { wageShare: LOAN_WAGE_SHARE } }, day);
    return;
  }
  const installments = fee > club.finances.transferBudget * 0.4 ? rng.int(2, 3) : 1;
  if (fee > 0 && !canAfford(world, club.id, fee, fee / installments)) return funnel("cantAfford");
  funnel(kind);
  const terms: TransferTerms = { fee, installments, sellOnPct: 0 };
  if (loan) terms.loan = { wageShare: LOAN_WAGE_SHARE, ...(rng.chance(0.4) ? { option: Math.round(marketValue(p, day) * 1.3) } : {}) };
  if (!loan && seller && ageOn(p.birthDay, day) <= 23 && rng.chance(0.5)) terms.sellOnPct = AI_SELL_ON;
  if (!loan && seller && ageOn(p.birthDay, day) <= 21 && world.clubs[seller]!.reputation > club.reputation && rng.chance(0.3)) {
    terms.buyBack = [fee * 1.5, fee * 2, fee * 2.5].map((x) => Math.round(x / 100_000) * 100_000);
  }
  const years = ageOn(p.birthDay, day) >= 30 ? 2 : rng.int(3, 5);
  executeTransfer(world, {
    player: p, from: seller, to: club.id, terms, kind, day,
    ...(loan ? {} : { personal: { wage, years, role: roleAt(world, p, club.id), clauses: aiClauses(world, p, club, fee, rng) } }),
  });
}

/** Recompras: el club vendedor de la IA recupera al jugador si ahora vale más que el precio pactado. */
function aiBuyBacks(world: World, day: GameDay): void {
  const season = world.meta.season;
  for (const t of world.economy.transfers) {
    const bb = t.buyBack;
    if (!bb || world.dressing[bb.club]) continue;
    const price = bb.prices.find((x) => x.season === season)?.amount;
    const p = world.players[t.player];
    if (price === undefined || !p || p.retired || p.contract?.clubId !== t.to || p.contract.loan) continue;
    const club = world.clubs[bb.club]!;
    if (marketValue(p, day) < price * 1.2 || price > club.finances.transferBudget || !canAfford(world, club.id, price, price)) continue;
    delete t.buyBack;
    executeTransfer(world, {
      player: p, from: t.to, to: bb.club, kind: "buyBack", day, terms: { fee: price, installments: 1, sellOnPct: 0 },
      personal: { wage: Math.max(p.contract.wage, wageScale(currentAbility(p), club)), years: 3, role: roleAt(world, p, club.id), clauses: {} },
    });
  }
}

/** Plantilla tipo de un club en sombra (menos jugadores por puesto). */
function shadowWant(pos: Position): number {
  return Math.max(1, Math.round((SQUAD_TEMPLATE[pos] * SHADOW_SQUAD_SIZE) / 29));
}

/** Un club de una liga no jugable ficha un agente libre si le falta gente en un puesto. */
function shadowSignings(world: World, club: Club, day: GameDay, rng: Rng): void {
  for (const pos of POSITIONS) {
    const have = club.squad.filter((id) => world.players[id]?.position === pos).length;
    if (have >= shadowWant(pos)) continue;
    const pick = candidates(world, day, pos, true, club.quality + 1.5).find(({ p, level }) => !p.contract && !p.clubId && level >= club.quality - 2)?.p;
    if (!pick) continue;
    const wage = wageDemand(world, pick, club.id);
    executeTransfer(world, {
      player: pick, from: null, to: club.id, kind: "free", day, terms: { fee: 0, installments: 1, sellOnPct: 0 },
      personal: { wage, years: rng.int(1, 3), role: roleAt(world, pick, club.id), clauses: {} },
    });
    funnel("shadowFree");
    return;
  }
}

/** Mercado diario: los clubes de la IA a los que les toca miran; el primer día, recompras. */
export function dailyMarket(world: World, day: GameDay): void {
  const win = windowOf(day);
  if (win >= 0) {
    const { m, d } = dateOf(day);
    const first = WINDOWS[win]!.from;
    if (m === first[0] && d === first[1]) {
      world.economy.windowSignings = {};
      world.economy.interest = {};
      if (win === 0) aiBuyBacks(world, day);
    }
  }
  const root = worldRng(world).fork(`market/${day}`);
  rankCache = new Map();
  try {
    marketClubs(world, day, win, root);
  } finally {
    rankCache = null;
  }
}

function marketClubs(world: World, day: GameDay, win: number, root: Rng): void {
  for (const id of Object.keys(world.clubs).sort()) {
    const club = world.clubs[id]!;
    if (world.dressing[id]) continue;
    if ((fnv1a32(id) + day) % AI_MARKET_EVERY !== 0) continue;
    // Los clubes de ligas no jugables solo fichan agentes libres para tapar huecos.
    if (!club.leagueId) shadowSignings(world, club, day, root.fork(id));
    else aiClubMarket(world, club, day, win, root.fork(id));
  }
  void clamp;
}
