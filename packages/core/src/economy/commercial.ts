// Negocio del club (DISEÑO §11.7): productos, tiendas, equipación de cada temporada,
// patrocinio y estrategia comercial. Solo para clubes dirigidos por humanos; el resto usa la
// parte comercial media de sus ingresos. Todo es ficticio y genérico (regla 7).
//
// Calibración: con la estrategia por defecto (equilibrada, en la nación, camiseta, bufanda y
// taza en gama estándar, equipación que gusta normal y patrocinio medio) el negocio aporta
// COMMERCIAL_SHARE de los ingresos del club, como en la base. Lo que cambia es relativo a eso.

import {
  KIT_RECEPTION, PRODUCTS, SPONSOR_SLOT_SHARE, SPEND_PER_FAN, STORE_BOOST, STORE_MONTHLY_COST, STORE_OPEN_COST, STRATEGY, TIERS,
} from "../config/economy";
import type { Club, World } from "../types/domain";
import type {
  Commercial, KitStyle, ProductKind, ProductTier, SponsorOffer, SponsorSlot,
} from "../types/economy";
import { SPONSOR_SLOTS } from "../types/economy";
import type { ClubId, GameDay } from "../types/ids";
import { clamp, round } from "../util/math";
import { nextId } from "../world/ids";
import { worldRng } from "../world/rng";
import { book } from "./state";

/** Parte de los ingresos de un club que es negocio comercial (productos y patrocinio). */
export const COMMERCIAL_SHARE = 0.2;
const MERCH_SHARE = 0.12;
const SECTORS = ["bank", "airline", "telecom", "energy", "betting", "carMaker", "insurance", "sportswear", "food", "tech"] as const;

export function defaultCommercial(world: World): Commercial {
  return {
    strategy: "balanced", reach: "domestic", products: { shirt: "standard", scarf: "standard", mug: "standard" }, stores: [],
    kit: { season: world.meta.season, style: "classic", reception: "ok" }, sponsors: [], offers: [],
    lastMonth: { sales: 0, profit: 0, byProduct: {} }, approved: false,
  };
}

/** Demanda anual (€) de productos según la afición y su ánimo. */
function fanDemand(club: Club, c: Commercial): number {
  let d = 0;
  for (const [seg, v] of Object.entries(club.fanBase) as [keyof typeof SPEND_PER_FAN, { size: number; mood: number }][]) {
    let k = 1 + 0.5 * v.mood;
    // Fuera de la nación, las tiendas y la estrategia global multiplican a los internacionales.
    if (seg === "international") k *= c.reach === "global" ? 1.6 : 0.7;
    d += v.size * SPEND_PER_FAN[seg] * k;
  }
  const stores = c.stores.reduce((s, st) => s + (st.nation === club.nation ? STORE_BOOST.domestic : STORE_BOOST.abroad), 0);
  return d * (1 + stores);
}

/** Ventas y margen del año por producto con unos ajustes dados. */
function merchModel(club: Club, c: Commercial): { sales: number; profit: number; byProduct: Partial<Record<ProductKind, number>> } {
  const demand = fanDemand(club, c);
  const st = STRATEGY[c.strategy];
  let sales = 0;
  let profit = 0;
  const byProduct: Partial<Record<ProductKind, number>> = {};
  for (const [kind, tier] of Object.entries(c.products) as [ProductKind, ProductTier][]) {
    const spec = PRODUCTS[kind]!;
    const kit = kind === "shirt" || kind === "kids" ? KIT_RECEPTION[c.kit.reception] : 1;
    const s = demand * spec.share * TIERS[tier].volume * st.volume * kit;
    sales += s;
    profit += s * spec.margin * TIERS[tier].margin * st.margin;
    byProduct[kind] = Math.round(s / 12);
  }
  return { sales, profit, byProduct };
}

const DEFAULT_MODEL = new WeakMap<Club, number>();

/** Beneficio anual del modelo por defecto (referencia para escalar al de la base). */
function defaultProfit(world: World, club: Club): number {
  let v = DEFAULT_MODEL.get(club);
  if (v === undefined) {
    v = Math.max(1, merchModel(club, defaultCommercial(world)).profit);
    DEFAULT_MODEL.set(club, v);
  }
  return v;
}

/** Patrocinio medio de un espacio por temporada (€) según los ingresos y la reputación. */
export function sponsorValue(club: Club, slot: SponsorSlot): number {
  return Math.round(club.finances.revenue * 1e6 * SPONSOR_SLOT_SHARE[slot] * (0.7 + 0.6 * club.reputation));
}

/** Ingreso comercial del mes (productos, patrocinio y coste de las tiendas). */
export function commercialIncome(world: World, clubId: ClubId, day: GameDay): number {
  const club = world.clubs[clubId]!;
  const c = (world.economy.commercial[clubId] ??= defaultCommercial(world));
  const revenue = club.finances.revenue * 1e6;
  const model = merchModel(club, c);
  // Los productos: la parte de la base escalada por lo que rinde la estrategia frente a la de por defecto.
  const merch = ((revenue * MERCH_SHARE) / 12) * (model.profit / defaultProfit(world, club));
  // Patrocinio: los contratos firmados; los espacios vacíos se cubren con acuerdos menores (40 %).
  let sponsors = 0;
  for (const slot of SPONSOR_SLOTS) {
    const deal = c.sponsors.find((s) => s.slot === slot);
    sponsors += (deal ? deal.perSeason : 0.4 * sponsorValue(club, slot)) / 12;
  }
  const stores = (c.stores.length * revenue * STORE_MONTHLY_COST);
  c.lastMonth = { sales: Math.round(model.sales / 12), profit: Math.round(merch), byProduct: model.byProduct };
  void day;
  return merch + sponsors - stores;
}

/** Ofertas de patrocinio para los espacios libres o que vencen esta temporada. */
export function refreshSponsorOffers(world: World, clubId: ClubId, day: GameDay): void {
  const club = world.clubs[clubId]!;
  const c = (world.economy.commercial[clubId] ??= defaultCommercial(world));
  c.offers = c.offers.filter((o) => o.expires > day);
  c.sponsors = c.sponsors.filter((s) => s.untilSeason >= world.meta.season);
  const rng = worldRng(world).fork(`commercial/sponsors/${clubId}/${day}`);
  for (const slot of SPONSOR_SLOTS) {
    if (c.sponsors.some((s) => s.slot === slot) || c.offers.some((o) => o.slot === slot)) continue;
    for (let i = 0; i < 2; i++) {
      const years = rng.int(1, 4);
      const offer: SponsorOffer = {
        id: nextId<string>(world, "sp", 5), slot, sector: rng.pick(SECTORS), brand: rng.int(1, 99),
        perSeason: Math.round((sponsorValue(club, slot) * rng.range(0.8, 1.2) * (1 + 0.04 * (years - 1))) / 1000) * 1000,
        untilSeason: world.meta.season + years - 1, expires: (day + 30) as GameDay,
      };
      c.offers.push(offer);
    }
  }
}

/** Acogida de una equipación nueva: los ultras prefieren lo clásico; los de fuera, lo atrevido. */
export function kitReception(world: World, club: Club, style: KitStyle, day: GameDay): "loved" | "ok" | "disliked" {
  const rng = worldRng(world).fork(`commercial/kit/${club.id}/${world.meta.season}/${style}/${day}`);
  const f = club.fanBase;
  const total = f.ultras.size + f.members.size + f.casual.size + f.international.size || 1;
  const traditional = (f.ultras.size * 3 + f.members.size) / total;
  const like = style === "classic" ? 0.45 + traditional * 0.4 : style === "retro" ? 0.5 + traditional * 0.25 : 0.55 - traditional * 0.5;
  const r = rng.float();
  return r < clamp(like, 0.1, 0.85) * 0.6 ? "loved" : r < 0.8 ? "ok" : "disliked";
}

/** Abrir una tienda: cuesta una vez y cada mes; vende según los aficionados de la zona. */
export function openStore(world: World, clubId: ClubId, city: string, nation: string, day: GameDay): string | null {
  const club = world.clubs[clubId]!;
  const c = (world.economy.commercial[clubId] ??= defaultCommercial(world));
  if (c.stores.some((s) => s.city === city)) return "error.storeExists";
  const cost = club.finances.revenue * 1e6 * STORE_OPEN_COST;
  if (club.finances.balance < cost * 2) return "error.noMoney";
  book(world, clubId, day, "operations", -cost);
  c.stores.push({ city, nation, opened: day });
  return null;
}

/** Ánimo de los ultras si la equipación no gusta. */
export function kitMoodEffect(club: Club, reception: "loved" | "ok" | "disliked"): void {
  const d = reception === "loved" ? 0.04 : reception === "disliked" ? -0.06 : 0;
  for (const seg of ["ultras", "members"] as const) club.fanBase[seg].mood = round(clamp(club.fanBase[seg].mood + d, -1, 1), 3);
}
