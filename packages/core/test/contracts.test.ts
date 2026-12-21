// Renovaciones negociadas (contrato escrito): el representante firma, contrapropone o se levanta;
// los bonus deportivos se liquidan; cada liga tiene su moneda.

import { NATION_CURRENCY, NATIONS } from "@tf/data";
import { beforeAll, describe, expect, it } from "vitest";
import {
  advanceDay, applyCommand, contractStanceView, contractView, CURRENCY_PER_EUR, currencyOf, migrateWorld, newGame, SAVE_VERSION,
  type ClubId, type ContractOffer, type Game, type Player, type World,
} from "../src";
import { payBonuses } from "../src/economy/contracts";

let game: Game;
let club: ClubId;
const clone = (g: Game): Game => ({ ...g, world: JSON.parse(JSON.stringify(g.world)) as World });
const mgrId = (w: World) => Object.keys(w.managers)[0]! as never;

beforeAll(() => {
  game = newGame({ seed: 31 }, "quick");
  club = Object.values(game.world.clubs).filter((c) => c.leagueId && c.nation === "ES").sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[6]!.id;
  expect(applyCommand(game.world, { type: "takeCharge", club, name: "Stefan" }).ok).toBe(true);
  advanceDay(game);
});

/** Un titular del club con contrato propio (no cedido). */
function starter(w: World): Player {
  const ids = [...w.clubs[club]!.squad].sort();
  return ids.map((id) => w.players[id]!).find((p) => p.contract && !p.contract.loan && p.contract.clubId === club && p.contract.squadStatus === "firstTeam")!;
}

const offerOf = (w: World, p: Player, patch: Partial<ContractOffer> = {}): ContractOffer => ({ ...contractView(w, mgrId(w), p.id)!.draft, ...patch });

describe("renovación negociada", () => {
  it("ya no acepta cualquier aumento: una subida mínima no se firma y deja una contrapropuesta", () => {
    const w = clone(game).world;
    const p = starter(w);
    const before = p.contract!.expires;
    const r = applyCommand(w, { type: "renewContract", player: p.id, wage: p.contract!.wage + 50, years: 3 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.renewal!.signed).toBe(false);
    expect(r.renewal!.counter!.wage).toBeGreaterThan(p.contract!.wage + 50);
    expect(p.contract!.expires).toBe(before);
    expect(r.renewal!.notes.some((n) => n.key === "contract.note.wantsWage")).toBe(true);
    expect(w.economy.renewals[p.id]!.status).toBe("open");
  });

  it("aceptar la contrapropuesta firma el contrato escrito con sus bonus, cláusula y prima", () => {
    const g = clone(game);
    const w = g.world;
    const p = starter(w);
    const bonuses = [{ kind: "perGoal" as const, threshold: 0, amount: 2000 }, { kind: "apps" as const, threshold: 25, amount: 40000 }];
    const r = applyCommand(w, { type: "renewContract", player: p.id, wage: p.contract!.wage, years: 3, signingBonus: 100000, bonuses, releaseClause: 90_000_000 });
    expect(r.ok && !r.renewal!.signed).toBe(true);
    const balance = w.clubs[club]!.finances.balance;
    const a = applyCommand(w, { type: "acceptRenewalCounter", player: p.id });
    expect(a.ok && a.renewal!.signed).toBe(true);
    const k = p.contract!;
    expect(k.signed).toBe(w.meta.today);
    expect(k.clauses?.bonuses).toEqual(bonuses);
    expect(k.clauses?.releaseClause?.amount).toBeGreaterThan(0);
    expect(w.clubs[club]!.finances.balance).toBe(balance - 100000);
    expect(w.economy.ledger[club]!.some((e) => e.kind === "signingBonus")).toBe(true);
    expect(w.economy.renewals[p.id]).toBeUndefined();
    expect(Object.values(w.memories).some((m) => m.owner === p.id && m.kind === "renewed")).toBe(true);
    expect(w.events.some((e) => e.type === "manager.playerRenewed")).toBe(true);
    // Contrapropuesta ya usada: no hay nada pendiente.
    expect(applyCommand(w, { type: "acceptRenewalCounter", player: p.id }).ok).toBe(false);
  });

  it("la postura se ve en palabras y coincide con la respuesta; ofrecer de sobra firma a la primera", () => {
    const w = clone(game).world;
    const p = starter(w);
    const low = offerOf(w, p);
    expect(["thinking", "rejects"]).toContain(contractStanceView(w, mgrId(w), p.id, low));
    const counter = (applyCommand(w, { type: "renewContract", player: p.id, wage: low.wage, years: low.years }) as { renewal: { counter: ContractOffer } }).renewal.counter;
    expect(contractStanceView(w, mgrId(w), p.id, counter)).toBe("signs");
    const v = contractView(w, mgrId(w), p.id)!;
    expect(v.draft).toEqual(counter);
    expect(JSON.stringify(v)).not.toMatch(/score|greed|loyalty|ambition/);
  });

  it("ofertas ridículas: el representante se levanta, el jugador lo recuerda y no se vuelve a sentar en un tiempo", () => {
    const g = clone(game);
    const w = g.world;
    const p = starter(w);
    const morale = p.state.morale;
    let broken = false;
    for (let i = 0; i < 6 && !broken; i++) {
      const r = applyCommand(w, { type: "renewContract", player: p.id, wage: Math.round(p.contract!.wage * 0.5), years: 3 });
      expect(r.ok).toBe(true);
      if (r.ok) broken = r.renewal!.broken;
    }
    expect(broken).toBe(true);
    expect(p.state.morale).toBeLessThan(morale);
    expect(Object.values(w.memories).some((m) => m.owner === p.id && m.kind === "lowballed")).toBe(true);
    expect(Object.values(w.memories).some((m) => m.owner === p.id && m.kind === "salaryInsult")).toBe(true);
    expect(w.events.some((e) => e.type === "manager.renewalBroken")).toBe(true);
    const again = applyCommand(w, { type: "renewContract", player: p.id, wage: p.contract!.wage * 3, years: 3 });
    expect(again.ok ? "" : again.error).toBe("error.talksBroken");
  });

  it("valida el borrador: bonus duplicados, umbrales o años fuera de rango", () => {
    const w = clone(game).world;
    const p = starter(w);
    const bad = (extra: object) => applyCommand(w, { type: "renewContract", player: p.id, wage: p.contract!.wage, years: 3, ...extra });
    expect(bad({ years: 7 }).ok).toBe(false);
    expect(bad({ bonuses: [{ kind: "goals", threshold: 0, amount: 1000 }] }).ok).toBe(false);
    expect(bad({ bonuses: [{ kind: "perGoal", threshold: 0, amount: 10 }, { kind: "perGoal", threshold: 0, amount: 20 }] }).ok).toBe(false);
    expect(bad({ signingBonus: -1 }).ok).toBe(false);
  });

  it("es determinista: el mismo borrador el mismo día da la misma respuesta", () => {
    const a = clone(game).world;
    const b = clone(game).world;
    const pa = starter(a);
    const pb = starter(b);
    const ra = applyCommand(a, { type: "renewContract", player: pa.id, wage: pa.contract!.wage + 500, years: 2 });
    const rb = applyCommand(b, { type: "renewContract", player: pb.id, wage: pb.contract!.wage + 500, years: 2 });
    expect({ ...ra, command: undefined, resolution: undefined }).toEqual({ ...rb, command: undefined, resolution: undefined });
  });
});

describe("bonus deportivos", () => {
  it("se liquidan por gol, asistencia, partido y umbral al cerrar la temporada", () => {
    const w = clone(game).world;
    const p = starter(w);
    const comp = Object.keys(w.competitions).sort().find((c) => w.competitions[c]!.kind === "league")!;
    (w.stats[comp] ??= {})[p.id] = { ...(w.stats[comp]![p.id] ?? {}), team: club, apps: 30, goals: 7, assists: 4 } as never;
    p.contract!.clauses = { bonuses: [
      { kind: "perGoal", threshold: 0, amount: 1000 }, { kind: "perAssist", threshold: 0, amount: 500 },
      { kind: "perApp", threshold: 0, amount: 100 }, { kind: "apps", threshold: 25, amount: 10000 }, { kind: "goals", threshold: 10, amount: 99999 },
    ] };
    const before = w.clubs[club]!.finances.balance;
    payBonuses(w, w.meta.season, w.meta.today);
    const stats = Object.keys(w.stats).filter((c) => w.stats[c]![p.id]?.team === club).map((c) => w.stats[c]![p.id]!);
    const goals = stats.reduce((s, x) => s + x.goals, 0);
    const assists = stats.reduce((s, x) => s + x.assists, 0);
    const apps = stats.reduce((s, x) => s + x.apps, 0);
    const expected = 1000 * goals + 500 * assists + 100 * apps + (apps >= 25 ? 10000 : 0) + (goals >= 10 ? 99999 : 0);
    expect(before - w.clubs[club]!.finances.balance).toBe(expected);
  });
});

describe("moneda de cada liga", () => {
  it("cada nación tiene moneda con cambio de referencia; Inglaterra en libras, España en euros", () => {
    for (const n of NATIONS) {
      const code = NATION_CURRENCY[n.code];
      expect(code, n.code).toBeDefined();
      expect(CURRENCY_PER_EUR[code!], code).toBeGreaterThan(0);
    }
    const w = game.world;
    const eng = Object.values(w.clubs).find((c) => c.nation === "GB-ENG" && c.leagueId)!;
    expect(currencyOf(w, eng.id).code).toBe("GBP");
    expect(currencyOf(w, club).code).toBe("EUR");
    expect(NATION_CURRENCY.GT).toBe("GTQ");
    expect(NATION_CURRENCY.MX).toBe("MXN");
    expect(NATION_CURRENCY.US).toBe("USD");
  });
});

describe("migración", () => {
  it("v10 → v11: llega el registro de renovaciones vacío", () => {
    const raw = JSON.parse(JSON.stringify(game.world)) as Record<string, unknown> & { meta: { saveVersion: number }; economy: Record<string, unknown> };
    raw.meta.saveVersion = 10;
    delete raw.economy.renewals;
    const w = migrateWorld(raw);
    expect(w.meta.saveVersion).toBe(SAVE_VERSION);
    expect(w.economy.renewals).toEqual({});
  });
});
