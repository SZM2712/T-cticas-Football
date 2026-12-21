// Centro de decisiones, delegación en el asistente y reproducción de escenarios (Fase 6A).

import { beforeAll, describe, expect, it } from "vitest";
import {
  AI_OFFER_REPLY_DAYS, advanceDay, ageOn, applyCommand, currentAbility, decisionKey, decisionsView, interruptingDecisions, marketValue, newGame, runScenario, ScenarioRecorder, hashValue,
  type ClubId, type Game, type Negotiation, type World,
} from "../src";
import { delegationOf } from "../src/economy/delegation";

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

/** Oferta de un club del juego por un suplente del club humano (como las que hace el mercado). */
function incomingOffer(w: World, multiple: number): Negotiation {
  const squad = [...w.clubs[club]!.squad].sort();
  const p = w.players[squad[squad.length - 1]!]!;
  const buyer = Object.values(w.clubs).find((c) => c.leagueId && c.id !== club)!.id;
  // Llegó al simular el día anterior (el mercado ofrece durante la simulación).
  const day = w.meta.today - 1;
  const n: Negotiation = {
    id: "ng_test", player: p.id, buyer, seller: club, status: "offered", created: day as never, deadline: (day + 3) as never,
    terms: { fee: Math.round(marketValue(p, w.meta.today) * multiple), installments: 1, sellOnPct: 0 }, humanBuyer: false, humanSeller: true,
  };
  w.economy.negotiations[n.id] = n;
  return n;
}

describe("centro de decisiones", () => {
  it("ordena por urgencia y plazo y dice qué pasa si no se hace nada", () => {
    const g = clone(game);
    const w = g.world;
    incomingOffer(w, 1.1);
    w.economy.boards[club]!.stage = "warning";
    const items = decisionsView(w, mgrId(w));
    const offer = items.find((i) => i.kind === "offerReceived")!;
    expect(offer.fallback).toBe("decision.default.offerRejected");
    expect(offer.player?.name).toBeTruthy();
    expect(items.some((i) => i.kind === "boardWarning")).toBe(true);
    for (let i = 1; i < items.length; i++) expect(items[i]!.priority).toBeGreaterThanOrEqual(items[i - 1]!.priority);
  });
});

describe("avisos que paran el avance", () => {
  it("una oferta recibida interrumpe; delegada ya no; la clave la identifica", () => {
    const g = clone(game);
    const w = g.world;
    const before = interruptingDecisions(w, mgrId(w)).map(decisionKey);
    const n = incomingOffer(w, 1.1);
    const after = interruptingDecisions(w, mgrId(w));
    const fresh = after.filter((d) => !before.includes(decisionKey(d)));
    expect(fresh.map((d) => d.kind)).toEqual(["offerReceived"]);
    expect(decisionKey(fresh[0]!)).toBe(`offerReceived:${n.id}`);
    expect(applyCommand(w, { type: "setDelegation", offers: true }).ok).toBe(true);
    expect(interruptingDecisions(w, mgrId(w)).some((d) => d.kind === "offerReceived")).toBe(false);
  });
});

describe("ofertas de la IA al club humano", () => {
  it(`dan AI_OFFER_REPLY_DAYS días para contestar`, () => {
    const g = clone(game);
    const w = g.world;
    const isOffer = () => Object.values(w.economy.negotiations).find((n) => n.humanSeller && !n.humanBuyer);
    for (let i = 0; i < 400 && !isOffer(); i++) advanceDay(g);
    const n = isOffer();
    expect(n, "ninguna oferta en 400 días").toBeDefined();
    expect(n!.deadline - n!.created).toBe(AI_OFFER_REPLY_DAYS);
  });
});

describe("delegación", () => {
  it("el asistente vende una buena oferta por un suplente y rechaza una mala; deja constancia", () => {
    for (const [multiple, expected] of [[2, "sold"], [0.8, "rejected"]] as const) {
      const g = clone(game);
      const w = g.world;
      expect(applyCommand(w, { type: "setDelegation", offers: true }).ok).toBe(true);
      expect(delegationOf(w, mgrId(w)).offers).toBe(true);
      const n = incomingOffer(w, multiple);
      expect(decisionsView(w, mgrId(w)).find((i) => i.kind === "offerReceived")!.delegated).toBe(true);
      // Mientras queda margen, decide el técnico.
      advanceDay(g);
      expect(n.status).toBe("offered");
      advanceDay(g);
      const mail = w.inbox.filter((i) => i.kind === "assistantActed");
      expect(mail.at(-1)?.dynamic).toBe(expected);
      if (expected === "rejected") expect(n.status).toBe("rejected");
      else expect(["completed", "collapsed"]).toContain(n.status);
    }
  });

  it("el asistente renueva a un titular a 120 días del final de su contrato", () => {
    const g = clone(game);
    const w = g.world;
    applyCommand(w, { type: "setDelegation", renewals: true });
    const best = [...w.clubs[club]!.squad].map((id) => w.players[id]!).filter((p) => p.contract?.clubId === club && !p.contract.loan)
      .filter((p) => ageOn(p.birthDay, w.meta.today) <= 29).sort((a, b) => currentAbility(b) - currentAbility(a) || a.id.localeCompare(b.id))[0]!;
    // Al simular el día abierto le quedan 120 días.
    best.contract!.expires = (w.meta.today + 120) as never;
    const wage = best.contract!.wage;
    advanceDay(g);
    expect(best.contract!.expires - w.meta.today).toBeGreaterThan(365);
    expect(best.contract!.wage).toBeGreaterThanOrEqual(wage);
    expect(w.events.some((e) => e.type === "assistant.renewed" && (e.payload as { player: string }).player === best.id)).toBe(true);
  });
});

describe("escenarios", () => {
  it("grabar y reproducir da el mismo mundo", () => {
    const g = newGame({ seed: 5 }, "quick");
    const rec = new ScenarioRecorder(g);
    const c = Object.values(g.world.clubs).filter((x) => x.leagueId).sort((a, b) => a.id.localeCompare(b.id))[3]!.id;
    expect(rec.apply({ type: "takeCharge", club: c, name: "Rec" }).ok).toBe(true);
    for (let i = 0; i < 20; i++) advanceDay(g);
    rec.apply({ type: "setDelegation", press: true });
    for (let i = 0; i < 25; i++) advanceDay(g);
    const s = rec.scenario({ seed: 5 });
    expect(s.until).toBe(45);
    const run = runScenario(s);
    expect(run.results.every((r) => r.result.ok)).toBe(true);
    expect(run.hash).toBe(hashValue(g.world));
    expect(runScenario(JSON.parse(JSON.stringify(s))).hash).toBe(run.hash);
  }, 300_000);
});
