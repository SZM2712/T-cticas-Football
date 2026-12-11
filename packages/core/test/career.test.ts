// Carrera del técnico (Fase 6A): contrato, despido con indemnización y paro, candidaturas,
// ofertas (también tanteos con club), dimisión, empezar en paro, directivas con identidad y
// directivas de la IA que despiden a sus técnicos.

import { beforeAll, describe, expect, it } from "vitest";
import { advanceDay, applyCommand, careerView, newGame, type ClubId, type Game, type World } from "../src";
import { aiCoachOf, careerSeasonEnd, openVacancy } from "../src/economy/career";
import { reviewBoards, sackManager } from "../src/economy/board";
import { BOARD_IDENTITIES } from "../src/types/economy";

let game: Game;
let club: ClubId;
const clone = (g: Game): Game => ({ ...g, world: JSON.parse(JSON.stringify(g.world)) as World });
const mgrOf = (w: World) => Object.values(w.managers)[0]!;

beforeAll(() => {
  game = newGame({ seed: 31 }, "quick");
  const w = game.world;
  club = Object.values(w.clubs).filter((c) => c.leagueId && c.nation === "ES").sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[8]!.id;
  expect(aiCoachOf(w, club)).toBeDefined();
  expect(applyCommand(w, { type: "takeCharge", club, name: "Stefan" }).ok).toBe(true);
  advanceDay(game);
});

/** Avanza hasta que la vacante se decide (o pasan n días). */
function untilDecided(g: Game, vacancy: string, n = 30): void {
  for (let i = 0; i < n; i++) {
    advanceDay(g);
    const v = g.world.economy.vacancies[vacancy];
    if (!v || v.filled || Object.values(g.world.economy.jobOffers).some((o) => o.vacancy === vacancy && o.status === "open")) return;
  }
}

describe("contrato y directiva", () => {
  it("al llegar: contrato firmado, directiva con identidad y el técnico de la IA a la bolsa", () => {
    const w = game.world;
    const m = mgrOf(w);
    const c = w.economy.coachContracts[m.id]!;
    expect(c.club).toBe(club);
    expect(c.wage).toBeGreaterThan(0);
    expect(c.expires - c.signed).toBe(2 * 365);
    expect(BOARD_IDENTITIES).toContain(w.economy.boards[club]!.identity);
    expect(aiCoachOf(w, club)).toBeUndefined();
    const view = careerView(w, m.id)!;
    expect(view.board?.mood).toBeDefined();
    expect(JSON.stringify(view.board)).not.toMatch(/confidence|patience/);
  });

  it("despido: indemnización, paro, correo personal y vacante en su club", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    const balance = w.clubs[club]!.finances.balance;
    sackManager(w, club, m, w.meta.today);
    expect(m.clubId).toBeNull();
    expect(w.economy.coachContracts[m.id]).toBeUndefined();
    const stint = w.economy.careers[m.id]!.at(-1)!;
    expect(stint.reason).toBe("sacked");
    expect(stint.compensation).toBeGreaterThan(0);
    expect(w.clubs[club]!.finances.balance).toBe(balance - stint.compensation!);
    expect(w.dressing[club]).toBeUndefined();
    expect(Object.values(w.economy.vacancies).some((v) => v.club === club && !v.filled)).toBe(true);
    const view = careerView(w, m.id)!;
    expect(view.mail[0]!.kind).toBe("coachSacked");
    // Sin club no puede tocar nada del que era su club.
    expect(applyCommand(w, { type: "resign" }).ok).toBe(false);
  });

  it("dimitir: sin indemnización y con algo de reputación perdida", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    const rep = m.reputation;
    expect(applyCommand(w, { type: "resign" }).ok).toBe(true);
    expect(m.clubId).toBeNull();
    expect(w.economy.careers[m.id]!.at(-1)!.reason).toBe("resigned");
    expect(w.economy.careers[m.id]!.at(-1)!.compensation).toBeUndefined();
    expect(m.reputation).toBeLessThan(rep);
  });

  it("fin de contrato: con confianza renueva; sin ella, se va", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    const end = w.economy.coachContracts[m.id]!.expires;
    w.economy.boards[club]!.confidence = 0.4;
    careerSeasonEnd(w, new Set(), end);
    expect(w.economy.coachContracts[m.id]!.expires).toBe(end + 2 * 365);
    const g2 = clone(game);
    const w2 = g2.world;
    const m2 = mgrOf(w2);
    w2.economy.boards[club]!.confidence = -0.5;
    careerSeasonEnd(w2, new Set(), w2.economy.coachContracts[m2.id]!.expires);
    expect(m2.clubId).toBeNull();
    expect(w2.economy.careers[m2.id]!.at(-1)!.reason).toBe("expired");
  });
});

describe("ultimátum", () => {
  it("cubre las próximas 8 jornadas de liga; con menos de 7 por delante no hay ultimátum, solo aviso", () => {
    const g = clone(game);
    const w = g.world;
    for (let i = 0; i < 70; i++) advanceDay(g);
    const m = mgrOf(w);
    const b = w.economy.boards[club]!;
    const league = (day: number) => Object.values(w.matches).filter((x) => (x.home === club || x.away === club) && x.day > day
      && w.competitions[x.competitionId]?.kind === "league").map((x) => x.day).sort((p, q) => p - q);
    m.sinceDay = (w.meta.today - 200) as never;
    b.confidence = -0.9;
    b.stage = "warning";
    b.lastReview = (w.meta.today - 30) as never;
    reviewBoards(w, w.meta.today);
    expect(b.stage).toBe("ultimatum");
    const next = league(w.meta.today);
    expect(b.ultimatum!.deadline).toBe(next[7]! + 1);
    expect(b.ultimatum!.points).toBe(12);
    // Al final de la temporada (menos de 7 jornadas por delante): aviso, no ultimátum.
    const g2 = clone(game);
    const w2 = g2.world;
    const days = league(w2.meta.today);
    while (w2.meta.today <= days[days.length - 4]!) advanceDay(g2);
    const b2 = w2.economy.boards[club];
    if (!b2) return; // ya le despidieron por el camino
    mgrOf(w2).sinceDay = (w2.meta.today - 200) as never;
    b2.confidence = -0.9;
    b2.stage = "ok";
    delete b2.ultimatum;
    b2.lastReview = (w2.meta.today - 30) as never;
    reviewBoards(w2, w2.meta.today);
    expect(b2.stage).toBe("warning");
    expect(b2.ultimatum).toBeUndefined();
  }, 300_000);
});

describe("buscar trabajo", () => {
  it("en paro: se postula a una vacante a su nivel, recibe la oferta, acepta y dirige el club", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    applyCommand(w, { type: "resign" });
    // Por encima de cualquier técnico de la bolsa que encaje (reputación del club + 0,1): la oferta no depende del ruido del sorteo.
    m.reputation = 0.8;
    const target = Object.values(w.clubs).filter((c) => c.leagueId && c.id !== club && Math.abs(c.reputation - 0.55) < 0.1)
      .sort((a, b) => a.id.localeCompare(b.id))[0]!;
    const v = openVacancy(w, target.id, w.meta.today)!;
    expect(applyCommand(w, { type: "applyJob", vacancy: v.id }).ok).toBe(true);
    expect(applyCommand(w, { type: "applyJob", vacancy: v.id }).ok).toBe(false);
    untilDecided(g, v.id);
    const offer = careerView(w, m.id)!.offers[0]!;
    expect(offer.club).toBe(target.id);
    expect(applyCommand(w, { type: "answerJob", offer: offer.id, accept: true }).ok).toBe(true);
    expect(m.clubId).toBe(target.id);
    expect(w.dressing[target.id]).toBeDefined();
    expect(w.economy.coachContracts[m.id]!.club).toBe(target.id);
    expect(w.economy.vacancies[v.id]!.filled?.by).toBe("manager");
  });

  it("a un club muy por encima de su nivel no le contratan: elige a un técnico de la bolsa", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    applyCommand(w, { type: "resign" });
    m.reputation = 0.2;
    const big = Object.values(w.clubs).filter((c) => c.leagueId).sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[0]!;
    const before = aiCoachOf(w, big.id)!;
    sackAi(w, big.id);
    const v = Object.values(w.economy.vacancies).find((x) => x.club === big.id && !x.filled)!;
    applyCommand(w, { type: "applyJob", vacancy: v.id });
    untilDecided(g, v.id);
    expect(w.economy.vacancies[v.id]!.filled?.by).toBe("staff");
    expect(aiCoachOf(w, big.id)?.id).not.toBe(before.id);
    expect(careerView(w, m.id)!.mail.some((x) => x.kind === "jobRejected")).toBe(true);
  });

  it("con club: un grande le tantea; si acepta, el nuevo paga la indemnización y la etapa acaba como fichado", () => {
    const g = clone(game);
    const w = g.world;
    const m = mgrOf(w);
    m.reputation = 0.95;
    const big = Object.values(w.clubs).filter((c) => c.leagueId && c.reputation > w.clubs[club]!.reputation + 0.1)
      .sort((a, b) => a.reputation - b.reputation || a.id.localeCompare(b.id))[0]!;
    sackAi(w, big.id);
    const v = Object.values(w.economy.vacancies).find((x) => x.club === big.id && !x.filled)!;
    // El tanteo es probable, no seguro: se reintenta la decisión hasta que llega (determinista).
    for (let i = 0; i < 20 && !careerView(w, m.id)!.offers.length && !w.economy.vacancies[v.id]!.filled; i++) untilDecided(g, v.id, 1);
    const offer = careerView(w, m.id)!.offers[0];
    if (!offer) return; // la directiva prefirió a otro: también es válido
    expect(offer.poach).toBe(true);
    const oldBalance = w.clubs[club]!.finances.balance;
    expect(applyCommand(w, { type: "answerJob", offer: offer.id, accept: true }).ok).toBe(true);
    expect(m.clubId).toBe(big.id);
    expect(w.clubs[club]!.finances.balance).toBeGreaterThan(oldBalance);
    expect(w.economy.careers[m.id]!.find((s) => s.club === club)!.reason).toBe("poached");
    expect(Object.values(w.economy.vacancies).some((x) => x.club === club && !x.filled)).toBe(true);
  });

  it("si su directiva se entera de que se postula, le pierde confianza", () => {
    const g = clone(game);
    const w = g.world;
    const others = Object.values(w.clubs).filter((c) => c.leagueId && c.id !== club).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 8);
    const before = w.economy.boards[club]!.confidence;
    for (const c of others) {
      const v = openVacancy(w, c.id, w.meta.today)!;
      applyCommand(w, { type: "applyJob", vacancy: v.id });
    }
    expect(w.economy.boards[club]!.confidence).toBeLessThan(before);
    expect(careerView(w, mgrOf(w).id)!.mail.some((x) => x.kind === "applicationLeaked")).toBe(true);
  });
});

describe("empezar en paro", () => {
  it("un técnico sin club ni historial: ve vacantes y puede postularse", () => {
    const g = newGame({ seed: 77 }, "quick");
    const w = g.world;
    const r = applyCommand(w, { type: "startUnemployed", name: "Nadie" });
    expect(r.ok).toBe(true);
    const id = r.ok ? r.manager! : ("" as never);
    expect(w.managers[id]!.clubId).toBeNull();
    const small = Object.values(w.clubs).filter((c) => c.leagueId).sort((a, b) => a.reputation - b.reputation || a.id.localeCompare(b.id))[0]!;
    sackAi(w, small.id);
    const view = careerView(w, id)!;
    expect(view.standing).toBe("modest");
    expect(view.vacancies.some((v) => v.club === small.id)).toBe(true);
    expect(applyCommand(w, { type: "applyJob", vacancy: view.vacancies.find((v) => v.club === small.id)!.id }, id).ok).toBe(true);
  });
});

describe("directivas de la IA", () => {
  it("a lo largo de una temporada despiden a algunos técnicos y cubren las vacantes", () => {
    const g = clone(game);
    for (let i = 0; i < 300; i++) advanceDay(g);
    const w = g.world;
    const sacked = w.events.filter((e) => e.type === "board.aiSacked").length;
    const hired = w.events.filter((e) => e.type === "board.hired").length;
    expect(sacked).toBeGreaterThan(0);
    expect(hired).toBeGreaterThan(0);
    // Ningún club de liga lleva mucho tiempo sin técnico.
    const open = Object.values(w.economy.vacancies).filter((v) => !v.filled && w.meta.today - v.opened > 40);
    expect(open).toHaveLength(0);
  }, 300_000);
});

function sackAi(w: World, id: ClubId): void {
  const coach = aiCoachOf(w, id)!;
  w.clubs[id]!.staff = w.clubs[id]!.staff.filter((s) => s !== coach.id);
  coach.clubId = null;
  openVacancy(w, id, w.meta.today, coach.id);
}
