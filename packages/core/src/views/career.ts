// Vista de la carrera del técnico (Fase 6A): contrato, trayectoria, vacantes abiertas, ofertas y
// correo personal. Solo lectura; la directiva se describe con palabras, nunca con números.

import type { World } from "../types/domain";
import type { BoardIdentity, CareerStint } from "../types/economy";
import type { ManagerId } from "../types/social";

export interface CareerView {
  manager: { id: string; name: string; club: string | null; clubName: string | null };
  /** Prestigio como banda cualitativa (clave i18n). */
  standing: "unknown" | "modest" | "respected" | "renowned" | "elite";
  contract?: { wage: number; expires: number };
  board?: { identity: BoardIdentity; mood: "delighted" | "satisfied" | "uneasy" | "angry"; stage: string; objective: string };
  stints: (CareerStint & { clubName: string })[];
  vacancies: { id: string; club: string; clubName: string; level: "below" | "match" | "above"; decides: number; applied: boolean }[];
  offers: { id: string; club: string; clubName: string; wage: number; years: number; deadline: number; poach: boolean }[];
  mail: { id: string; day: number; kind: string; club: string; clubName: string; ref?: string; read: boolean }[];
}

const band = (r: number): CareerView["standing"] => (r < 0.25 ? "unknown" : r < 0.45 ? "modest" : r < 0.65 ? "respected" : r < 0.82 ? "renowned" : "elite");

export function careerView(world: World, managerId: ManagerId): CareerView | undefined {
  const m = world.managers[managerId];
  if (!m) return undefined;
  const name = (id: string) => world.clubs[id]?.name ?? id;
  const v: CareerView = {
    manager: { id: m.id, name: m.name, club: m.clubId, clubName: m.clubId ? name(m.clubId) : null },
    standing: band(m.reputation),
    stints: (world.economy.careers[m.id] ?? []).map((s) => ({ ...s, clubName: name(s.club) })),
    vacancies: [],
    offers: [],
    mail: world.inbox.filter((i) => i.manager === m.id).slice(-40).reverse()
      .map((i) => ({ id: i.id, day: i.day, kind: i.kind, club: i.clubId, clubName: name(i.clubId), read: i.read, ...(i.ref ? { ref: i.ref } : {}) })),
  };
  const c = world.economy.coachContracts[m.id];
  if (c) v.contract = { wage: c.wage, expires: c.expires };
  const b = m.clubId ? world.economy.boards[m.clubId] : undefined;
  if (b) {
    const mood = b.confidence > 0.3 ? "delighted" : b.confidence > -0.1 ? "satisfied" : b.confidence > -0.45 ? "uneasy" : "angry";
    v.board = { identity: b.identity, mood, stage: b.stage, objective: b.objective };
  }
  for (const id of Object.keys(world.economy.vacancies).sort()) {
    const x = world.economy.vacancies[id]!;
    if (x.filled || x.club === m.clubId) continue;
    const rep = world.clubs[x.club]?.reputation ?? 0;
    const level = rep > m.reputation + 0.15 ? "above" : rep < m.reputation - 0.15 ? "below" : "match";
    v.vacancies.push({ id, club: x.club, clubName: name(x.club), level, decides: x.decides, applied: x.applicants.includes(m.id) });
  }
  for (const id of Object.keys(world.economy.jobOffers).sort()) {
    const o = world.economy.jobOffers[id]!;
    if (o.manager !== m.id || o.status !== "open") continue;
    v.offers.push({ id, club: o.club, clubName: name(o.club), wage: o.wage, years: o.years, deadline: o.deadline, poach: o.poach });
  }
  return v;
}

/** Reputación de un club por partes, en bandas (para la ficha del club). */
export function clubReputationView(world: World, club: string): { sporting: CareerView["standing"]; institutional: CareerView["standing"] } {
  const c = world.clubs[club];
  const r = world.economy.reputation[club] ?? { sporting: c?.reputation ?? 0, institutional: c?.reputation ?? 0 };
  return { sporting: band(r.sporting), institutional: band(r.institutional) };
}
